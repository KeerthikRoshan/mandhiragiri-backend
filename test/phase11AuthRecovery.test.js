const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');

process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'phase11_test_access_secret_only';
process.env.JWT_SECRET = process.env.JWT_SECRET || process.env.JWT_ACCESS_SECRET;
process.env.JWT_ACCESS_EXPIRY = process.env.JWT_ACCESS_EXPIRY || '15m';
process.env.JWT_REFRESH_EXPIRY_DAYS = process.env.JWT_REFRESH_EXPIRY_DAYS || '7';
process.env.REFRESH_RECOVERY_WINDOW_SECONDS = '15';
process.env.REFRESH_MAX_RECOVERY_COUNT = '2';
process.env.CORS_ORIGIN = 'https://app.mandhragiri.pixelplot.in';

const authModel = require('../src/models/authModel');
const authService = require('../src/services/authService');
const app = require('../src/app');

const ALLOWED_ORIGIN = 'https://app.mandhragiri.pixelplot.in';
const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

const state = {
  users: [],
  staffProfiles: [],
  sessions: [],
  nextSessionId: 1,
  txChain: Promise.resolve(),
};

function runSerialized(fn) {
  const next = state.txChain.then(fn, fn);
  state.txChain = next.catch(() => {});
  return next;
}

const origMethods = {
  findUserByMobileAndRole: authModel.findUserByMobileAndRole,
  getStaffProfile: authModel.getStaffProfile,
  findUserById: authModel.findUserById,
  createSession: authModel.createSession,
  findSessionByTokenHash: authModel.findSessionByTokenHash,
  revokeSessionById: authModel.revokeSessionById,
  revokeFamilySessions: authModel.revokeFamilySessions,
  revokeSessionByTokenHash: authModel.revokeSessionByTokenHash,
  revokeAllUserSessions: authModel.revokeAllUserSessions,
  rotateRefreshSession: authModel.rotateRefreshSession,
};

let server;
let baseUrl;

function extractCookies(res) {
  const rawList = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const map = {};
  for (const raw of rawList) {
    const [pair] = raw.split(';').map(s => s.trim());
    const idx = pair.indexOf('=');
    const name = pair.slice(0, idx);
    const value = decodeURIComponent(pair.slice(idx + 1));
    map[name] = { raw, value };
  }
  return map;
}

function cookieHeader(map) {
  return Object.entries(map)
    .filter(([, entry]) => entry && entry.value)
    .map(([name, entry]) => `${name}=${encodeURIComponent(entry.value)}`)
    .join('; ');
}

async function loginCookie(mobileNumber = '9876543210') {
  const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
    },
    body: JSON.stringify({ mobileNumber, password: 'Secret@123', role: 'admin' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  const cookies = extractCookies(res);
  return { cookies, body };
}

test.before(async () => {
  const pwHash = await bcrypt.hash('Secret@123', 4);
  state.users = [
    {
      id: 1,
      role: 'admin',
      name_english: 'Temple Admin',
      name_tamil: 'கோவில் நிர்வாகி',
      mobile_number: '9876543210',
      password_hash: pwHash,
      status: 'active',
    },
  ];

  authModel.findUserByMobileAndRole = async mobile => {
    const clean = String(mobile).replace(/\D/g, '').slice(-10);
    return state.users.find(u => u.mobile_number === clean) || null;
  };
  authModel.getStaffProfile = async () => null;
  authModel.findUserById = async id => state.users.find(u => Number(u.id) === Number(id)) || null;

  authModel.createSession = async ({ userId, tokenHash, familyId, ipAddress, userAgent, expiresAt }) => {
    const row = {
      id: state.nextSessionId++,
      user_id: Number(userId),
      token_hash: tokenHash,
      family_id: familyId || crypto.randomBytes(16).toString('hex'),
      replaced_by_session_id: null,
      ip_address: ipAddress,
      user_agent: userAgent,
      expires_at: expiresAt,
      rotated_at: null,
      is_revoked: 0,
      recovery_count: 0,
    };
    state.sessions.push(row);
    return row.id;
  };

  authModel.findSessionByTokenHash = async tokenHash =>
    state.sessions.find(s => s.token_hash === tokenHash) || null;

  authModel.revokeSessionById = async id => {
    const row = state.sessions.find(s => s.id === Number(id));
    if (row) {
      row.is_revoked = 1;
      row.rotated_at = null;
    }
  };

  authModel.revokeFamilySessions = async familyId => {
    for (const row of state.sessions) {
      if (row.family_id === familyId) {
        row.is_revoked = 1;
        row.rotated_at = null;
      }
    }
  };

  authModel.revokeSessionByTokenHash = async tokenHash => {
    const row = state.sessions.find(s => s.token_hash === tokenHash);
    if (row) {
      if (row.family_id) {
        await authModel.revokeFamilySessions(row.family_id);
      } else {
        row.is_revoked = 1;
        row.rotated_at = null;
      }
    }
  };

  authModel.revokeAllUserSessions = async userId => {
    for (const row of state.sessions) {
      if (Number(row.user_id) === Number(userId)) {
        row.is_revoked = 1;
        row.rotated_at = null;
      }
    }
  };

  // Serialize like InnoDB SELECT ... FOR UPDATE row locks
  authModel.rotateRefreshSession = async params =>
    runSerialized(async () => {
      // Simulate brief async DB I/O window to stress concurrency locking
      await new Promise(r => setTimeout(r, 10));

      const {
        tokenHash,
        newTokenHash,
        ipAddress,
        userAgent,
        newExpiresAt,
        recoveryWindowSeconds = 15,
        maxRecoveryCount = 2,
      } = params;

      const presented = state.sessions.find(s => s.token_hash === tokenHash);
      if (!presented) return { status: 'NOT_FOUND' };

      const user = state.users.find(u => Number(u.id) === Number(presented.user_id)) || null;
      if (!user || String(user.status || '').toLowerCase() !== 'active') {
        await authModel.revokeFamilySessions(presented.family_id);
        return { status: 'INACTIVE_USER' };
      }

      const nowMs = Date.now();
      if (new Date(presented.expires_at).getTime() <= nowMs) {
        await authModel.revokeFamilySessions(presented.family_id);
        return { status: 'EXPIRED' };
      }

      if (Number(presented.is_revoked) === 0) {
        const familyId = presented.family_id || crypto.randomBytes(16).toString('hex');
        const newId = await authModel.createSession({
          userId: user.id,
          tokenHash: newTokenHash,
          familyId,
          ipAddress,
          userAgent,
          expiresAt: newExpiresAt,
        });
        presented.is_revoked = 1;
        presented.family_id = familyId;
        presented.replaced_by_session_id = newId;
        presented.rotated_at = new Date(nowMs);
        return { status: 'ROTATED', user, recoveryUsed: false, familyId, sessionId: newId };
      }

      const rotatedMs = presented.rotated_at ? new Date(presented.rotated_at).getTime() : null;
      const withinWindow =
        rotatedMs !== null &&
        nowMs - rotatedMs >= 0 &&
        (nowMs - rotatedMs) / 1000 <= recoveryWindowSeconds;

      if (!withinWindow || !presented.replaced_by_session_id) {
        await authModel.revokeFamilySessions(presented.family_id);
        return { status: 'REUSED' };
      }

      const child = state.sessions.find(s => s.id === Number(presented.replaced_by_session_id));
      if (
        !child ||
        Number(child.user_id) !== Number(presented.user_id) ||
        Number(child.is_revoked) !== 0 ||
        new Date(child.expires_at).getTime() <= nowMs ||
        Number(child.recovery_count || 0) >= maxRecoveryCount
      ) {
        await authModel.revokeFamilySessions(presented.family_id);
        return { status: 'REUSED' };
      }

      const nextRecoveryCount = Number(child.recovery_count || 0) + 1;
      const newId = state.nextSessionId++;
      state.sessions.push({
        id: newId,
        user_id: Number(user.id),
        token_hash: newTokenHash,
        family_id: child.family_id,
        replaced_by_session_id: null,
        ip_address: ipAddress,
        user_agent: userAgent,
        expires_at: newExpiresAt,
        rotated_at: null,
        is_revoked: 0,
        recovery_count: nextRecoveryCount,
      });
      child.is_revoked = 1;
      child.replaced_by_session_id = newId;
      child.rotated_at = new Date(nowMs);
      return {
        status: 'ROTATED',
        user,
        recoveryUsed: true,
        recoveryCount: nextRecoveryCount,
        familyId: child.family_id,
        sessionId: newId,
      };
    });

  await new Promise(resolve => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  Object.assign(authModel, origMethods);
  if (server) await new Promise(resolve => server.close(resolve));
});

test.beforeEach(() => {
  state.sessions = [];
  state.nextSessionId = 1;
  state.users[0].status = 'active';
});

test('1 & 2. Normal cookie refresh rotates token, preserves sibling CSRF cookie consistency, and records family lineage', async () => {
  const { cookies, body } = await loginCookie();
  const t1 = cookies.mj_refresh_token.value;

  const res = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': body.data.csrfToken,
      Cookie: cookieHeader(cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200);
  const resCookies = extractCookies(res);
  const resBody = await res.json();

  assert.notEqual(resCookies.mj_refresh_token.value, t1);
  assert.equal(resCookies.mj_csrf_token.value, cookies.mj_csrf_token.value);
  assert.equal(resBody.data.csrfToken, body.data.csrfToken);

  const oldRow = state.sessions.find(s => s.token_hash === hashToken(t1));
  const newRow = state.sessions.find(s => s.token_hash === hashToken(resCookies.mj_refresh_token.value));
  assert.equal(oldRow.is_revoked, 1);
  assert.ok(oldRow.rotated_at);
  assert.equal(oldRow.replaced_by_session_id, newRow.id);
  assert.equal(oldRow.family_id, newRow.family_id);
  assert.equal(newRow.is_revoked, 0);
});

test('3 & 4. Concurrent refresh requests and lost-response retry within recovery window succeed cleanly without revoking family', async () => {
  const { cookies, body } = await loginCookie();

  const makeRefresh = () =>
    fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: ALLOWED_ORIGIN,
        'X-Auth-Mode': 'cookie',
        'X-CSRF-Token': body.data.csrfToken,
        Cookie: cookieHeader(cookies),
      },
      body: JSON.stringify({}),
    });

  // Case B: two tabs send T1 concurrently
  const [r1, r2] = await Promise.all([makeRefresh(), makeRefresh()]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);

  const c1 = extractCookies(r1);
  const c2 = extractCookies(r2);
  assert.notEqual(c1.mj_refresh_token.value, c2.mj_refresh_token.value);

  const c1Hash = hashToken(c1.mj_refresh_token.value);
  const c2Hash = hashToken(c2.mj_refresh_token.value);

  // Only one active session remains (the latest rotated head, whichever request completed second)
  const activeRows = state.sessions.filter(s => s.is_revoked === 0);
  assert.equal(activeRows.length, 1);
  assert.ok(activeRows[0].token_hash === c1Hash || activeRows[0].token_hash === c2Hash);
  assert.equal(activeRows[0].recovery_count, 1);

  const latestCookies = activeRows[0].token_hash === c1Hash ? c1 : c2;

  // Case C: subsequent forward refresh with latest cookie T3 resets recovery_count cleanly to 0
  const r3 = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': body.data.csrfToken,
      Cookie: cookieHeader(latestCookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(r3.status, 200);
  const c3 = extractCookies(r3);
  const activeAfterNormal = state.sessions.find(s => s.token_hash === hashToken(c3.mj_refresh_token.value));
  assert.equal(activeAfterNormal.recovery_count, 0);
});

test('5 & 6. Recovery window expiry, unbounded replay blocking, and genuine old-token replay revoke family', async () => {
  const { cookies, body } = await loginCookie();
  const t1 = cookies.mj_refresh_token.value;

  // Normal refresh T1 -> T2
  const r1 = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': body.data.csrfToken,
      Cookie: cookieHeader(cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(r1.status, 200);
  const c2 = extractCookies(r1);

  // Advance T1's rotated_at beyond the 15s window -> Case D replay outside recovery window
  const row1 = state.sessions.find(s => s.token_hash === hashToken(t1));
  row1.rotated_at = new Date(Date.now() - 20 * 1000);

  const replayExpiredWindow = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': body.data.csrfToken,
      Cookie: cookieHeader(cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(replayExpiredWindow.status, 401);
  assert.ok(state.sessions.every(s => s.is_revoked === 1));

  // Also verify: T1 replayed AFTER T2 was legitimately forwarded (even inside 1s!) immediately triggers family revocation
  state.sessions = [];
  const login2 = await loginCookie();
  const cA = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': login2.body.data.csrfToken,
      Cookie: cookieHeader(login2.cookies),
    },
    body: JSON.stringify({}),
  }).then(extractCookies);

  // Legitimate client advances T2 -> T3
  await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': login2.body.data.csrfToken,
      Cookie: cookieHeader(cA),
    },
    body: JSON.stringify({}),
  });

  // Thief replays T1 within <1s -> T2 is already revoked -> revokes entire family immediately
  const thiefReplay = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': login2.body.data.csrfToken,
      Cookie: cookieHeader(login2.cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(thiefReplay.status, 401);
  assert.ok(state.sessions.every(s => s.is_revoked === 1));
});

test('7, 8 & 9. Revoked session, expired refresh token, and logout-followed-by-refresh all return 401 without recovery', async () => {
  // 7. Inactive/revoked user
  const loginA = await loginCookie();
  state.users[0].status = 'inactive';
  const inactiveRefresh = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': loginA.body.data.csrfToken,
      Cookie: cookieHeader(loginA.cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(inactiveRefresh.status, 401);
  state.users[0].status = 'active';

  // 8. Expired refresh token
  const loginB = await loginCookie();
  const sB = state.sessions.find(s => s.token_hash === hashToken(loginB.cookies.mj_refresh_token.value));
  sB.expires_at = new Date(Date.now() - 5000);
  const expiredRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': loginB.body.data.csrfToken,
      Cookie: cookieHeader(loginB.cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(expiredRes.status, 401);

  // 9. Logout then replay (even immediately after prior rotation)
  const loginC = await loginCookie();
  const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': loginC.body.data.csrfToken,
      Cookie: cookieHeader(loginC.cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(logoutRes.status, 200);

  const afterLogoutRefresh = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': loginC.body.data.csrfToken,
      Cookie: cookieHeader(loginC.cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(afterLogoutRefresh.status, 401);
});

test('10 & 11. CSRF mismatch and untrusted origin are blocked with 403', async () => {
  const { cookies, body } = await loginCookie();

  const csrfFail = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': '0'.repeat(64),
      Cookie: cookieHeader(cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(csrfFail.status, 403);

  const originFail = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://untrusted.example.com',
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': body.data.csrfToken,
      Cookie: cookieHeader(cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(originFail.status, 403);
});

test('12, 13 & 14. Android Bearer login/refresh regression + family isolation protects unrelated active sessions', async () => {
  // Session A: Android JSON Bearer flow
  const androidLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobileNumber: '9876543210', password: 'Secret@123', role: 'admin' }),
  });
  assert.equal(androidLogin.status, 200);
  const androidBody = await androidLogin.json();
  assert.ok(androidBody.data.token);
  assert.ok(androidBody.data.refreshToken);
  assert.equal(Object.keys(extractCookies(androidLogin)).length, 0);

  // Session B: Browser cookie flow for same user
  const pwaLogin = await loginCookie();
  const pwaRefresh1 = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': pwaLogin.body.data.csrfToken,
      Cookie: cookieHeader(pwaLogin.cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(pwaRefresh1.status, 200);

  // Compromise/replay Session B outside window
  const pwaRow = state.sessions.find(
    s => s.token_hash === hashToken(pwaLogin.cookies.mj_refresh_token.value)
  );
  pwaRow.rotated_at = new Date(Date.now() - 60 * 1000);

  const pwaReplay = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': pwaLogin.body.data.csrfToken,
      Cookie: cookieHeader(pwaLogin.cookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(pwaReplay.status, 401);

  // Session B family must be completely revoked
  const familyBSessions = state.sessions.filter(s => s.family_id === pwaRow.family_id);
  assert.ok(familyBSessions.length >= 2);
  assert.ok(familyBSessions.every(s => s.is_revoked === 1));

  // Unrelated Session A (Android) MUST stay untouched and continue refreshing cleanly!
  const androidRefresh = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: androidBody.data.refreshToken }),
  });
  assert.equal(androidRefresh.status, 200);
  const androidRefreshedBody = await androidRefresh.json();
  assert.ok(androidRefreshedBody.data.token);
  assert.ok(androidRefreshedBody.data.refreshToken);
});
