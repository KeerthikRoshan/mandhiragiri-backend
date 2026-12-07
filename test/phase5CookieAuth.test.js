const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');

// Seed required JWT env vars before requiring app/token utilities
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_phase5_unit_suite_only';
process.env.JWT_EXPIRY = process.env.JWT_EXPIRY || '15m';
process.env.JWT_REFRESH_EXPIRY_DAYS = process.env.JWT_REFRESH_EXPIRY_DAYS || '7';
process.env.CORS_ORIGIN = 'https://app.mandhragiri.pixelplot.in';

const authModel = require('../src/models/authModel');
const app = require('../src/app');

const ALLOWED_ORIGIN = 'https://app.mandhragiri.pixelplot.in';

// Stateful in-memory session & user store mocking authModel DB queries
const state = {
  users: [],
  staffProfiles: [],
  sessions: [],
  nextSessionId: 1,
};

const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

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

function extractCookieMap(res) {
  const rawList = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [];
  const cookies = {};
  for (const raw of rawList) {
    const [pair, ...attrs] = raw.split(';').map(s => s.trim());
    const eqIdx = pair.indexOf('=');
    const name = pair.slice(0, eqIdx);
    const value = decodeURIComponent(pair.slice(eqIdx + 1));
    cookies[name] = { raw, value, attrs };
  }
  return cookies;
}

function buildCookieHeader(cookieMap) {
  return Object.entries(cookieMap)
    .filter(([, entry]) => entry && entry.value)
    .map(([name, entry]) => `${name}=${encodeURIComponent(entry.value)}`)
    .join('; ');
}

test.before(async () => {
  const passwordHash = await bcrypt.hash('Secret@123', 4);
  state.users = [
    {
      id: 1,
      role: 'admin',
      name_english: 'Temple Admin',
      name_tamil: 'கோவில் நிர்வாகி',
      mobile_number: '9876543210',
      password_hash: passwordHash,
      status: 'active',
      must_change_password: 0,
    },
    {
      id: 2,
      role: 'staff',
      name_english: 'Sri Murugan',
      name_tamil: 'ஸ்ரீ முருகன்',
      mobile_number: '9876543211',
      password_hash: passwordHash,
      status: 'active',
      must_change_password: 0,
    },
    {
      id: 3,
      role: 'staff',
      name_english: 'Inactive Priest',
      name_tamil: 'செயலற்ற அர்ச்சகர்',
      mobile_number: '9876543212',
      password_hash: passwordHash,
      status: 'inactive',
      must_change_password: 0,
    },
  ];
  state.staffProfiles = [
    {
      id: 102,
      user_id: 2,
      staff_code: 'STF002',
      role: 'priest',
      full_name: 'Sri Murugan',
      name_english: 'Sri Murugan',
      name_tamil: 'ஸ்ரீ முருகன்',
      phone: '9876543211',
      status: 'active',
    },
  ];

  authModel.findUserByMobileAndRole = async (mobile, requestedRole) => {
    const clean = String(mobile).replace(/\D/g, '').slice(-10);
    return state.users.find(u => {
      if (u.mobile_number !== clean) return false;
      if (!requestedRole) return true;
      if (requestedRole === 'staff') {
        return ['staff', 'priest', 'assistant'].includes(u.role.toLowerCase());
      }
      return u.role.toLowerCase() === requestedRole.toLowerCase();
    }) || null;
  };

  authModel.getStaffProfile = async userId => {
    return state.staffProfiles.find(p => Number(p.user_id) === Number(userId)) || null;
  };

  authModel.findUserById = async userId => {
    return state.users.find(u => Number(u.id) === Number(userId)) || null;
  };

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

  authModel.findSessionByTokenHash = async tokenHash => {
    return state.sessions.find(s => s.token_hash === tokenHash) || null;
  };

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

  authModel.rotateRefreshSession = async ({
    tokenHash,
    newTokenHash,
    ipAddress,
    userAgent,
    newExpiresAt,
    recoveryWindowSeconds = 15,
    maxRecoveryCount = 2,
  }) => {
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
      rotatedMs !== null && nowMs - rotatedMs >= 0 && (nowMs - rotatedMs) / 1000 <= recoveryWindowSeconds;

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
    return { status: 'ROTATED', user, recoveryUsed: true, recoveryCount: nextRecoveryCount, familyId: child.family_id, sessionId: newId };
  };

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
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
});

test.beforeEach(() => {
  state.sessions = [];
  state.nextSessionId = 1;
});

test('1. Android JSON login/refresh/logout contract stays 100% intact', async () => {
  // Login without X-Auth-Mode
  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobileNumber: '9876543210', password: 'Secret@123', role: 'admin' }),
  });
  assert.equal(loginRes.status, 200);
  const loginCookies = extractCookieMap(loginRes);
  assert.equal(Object.keys(loginCookies).length, 0, 'Android mode must not set browser cookies');

  const loginBody = await loginRes.json();
  assert.equal(loginBody.success, true);
  assert.ok(loginBody.data.token);
  assert.ok(loginBody.data.refreshToken);
  assert.equal(loginBody.data.csrfToken, undefined);

  // Android missing refreshToken validation still returns 400
  const invalidRefresh = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(invalidRefresh.status, 400);

  // Android JSON refresh rotates token and returns refreshToken in JSON
  const refreshRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: loginBody.data.refreshToken }),
  });
  assert.equal(refreshRes.status, 200);
  const refreshBody = await refreshRes.json();
  assert.ok(refreshBody.data.token);
  assert.ok(refreshBody.data.refreshToken);
  assert.notEqual(refreshBody.data.refreshToken, loginBody.data.refreshToken);

  // Android JSON logout revokes session
  const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: refreshBody.data.refreshToken }),
  });
  assert.equal(logoutRes.status, 200);
  const revokedSession = state.sessions.find(
    s => s.token_hash === hashToken(refreshBody.data.refreshToken)
  );
  assert.equal(revokedSession.is_revoked, 1);
});

test('2. Browser cookie admin & staff login sets HttpOnly, Secure (HTTPS), SameSite=Lax host-only cookies and omits refreshToken in JSON', async () => {
  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-Forwarded-Proto': 'https',
    },
    body: JSON.stringify({ mobileNumber: '9876543210', password: 'Secret@123', role: 'admin' }),
  });
  assert.equal(loginRes.status, 200);

  const cookies = extractCookieMap(loginRes);
  assert.ok(cookies.mj_refresh_token, 'mj_refresh_token cookie must be set');
  assert.ok(cookies.mj_csrf_token, 'mj_csrf_token cookie must be set');

  const rawRefreshAttrs = cookies.mj_refresh_token.raw;
  assert.match(rawRefreshAttrs, /HttpOnly/i);
  assert.match(rawRefreshAttrs, /Secure/i);
  assert.match(rawRefreshAttrs, /SameSite=Lax/i);
  assert.match(rawRefreshAttrs, /Path=\/api\/v1\/auth/i);
  assert.doesNotMatch(rawRefreshAttrs, /Domain=/i, 'Cookie must be host-only');

  const body = await loginRes.json();
  assert.equal(body.success, true);
  assert.ok(body.data.token, 'Access JWT must still be in JSON response');
  assert.ok(body.data.csrfToken, 'CSRF token must be returned for memory storage');
  assert.equal(body.data.refreshToken, undefined, 'Refresh token must NOT be exposed in cookie-mode JSON');

  // Staff login endpoint in cookie mode
  const staffRes = await fetch(`${baseUrl}/api/v1/auth/staff-login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
    },
    body: JSON.stringify({ mobileNumber: '9876543211', password: 'Secret@123' }),
  });
  assert.equal(staffRes.status, 200);
  const staffBody = await staffRes.json();
  assert.equal(staffBody.data.refreshToken, undefined);
  assert.equal(staffBody.data.user.role, 'staff');
  assert.ok(extractCookieMap(staffRes).mj_refresh_token);
});

test('3. Browser refresh rotates HttpOnly cookie, verifies /auth/me, detects token replay reuse, and revokes all sessions', async () => {
  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
    },
    body: JSON.stringify({ mobileNumber: '9876543210', password: 'Secret@123', role: 'admin' }),
  });
  const loginCookies = extractCookieMap(loginRes);
  const loginBody = await loginRes.json();

  // Refresh in cookie mode
  const refreshRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': loginBody.data.csrfToken,
      Cookie: buildCookieHeader(loginCookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(refreshRes.status, 200);
  const refreshCookies = extractCookieMap(refreshRes);
  const refreshBody = await refreshRes.json();

  assert.ok(refreshBody.data.token);
  assert.ok(refreshBody.data.csrfToken);
  assert.equal(refreshBody.data.refreshToken, undefined);
  assert.ok(refreshCookies.mj_refresh_token);
  assert.notEqual(
    refreshCookies.mj_refresh_token.value,
    loginCookies.mj_refresh_token.value,
    'Refresh token cookie must rotate on refresh'
  );

  // Verify /auth/me accepts rotated Bearer access token
  const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${refreshBody.data.token}`,
    },
  });
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  assert.equal(meBody.data.role, 'admin');

  // Age rotated session past recovery window before genuine replay detection test
  const initialSessionRow = state.sessions.find(
    s => s.token_hash === hashToken(loginCookies.mj_refresh_token.value)
  );
  initialSessionRow.rotated_at = new Date(Date.now() - 60 * 1000);

  // Replay attempt using old refresh token + updated/matching CSRF cookie & header triggers reuse detection
  const replayCookies = {
    mj_refresh_token: loginCookies.mj_refresh_token,
    mj_csrf_token: refreshCookies.mj_csrf_token,
  };
  const replayRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': refreshBody.data.csrfToken,
      Cookie: buildCookieHeader(replayCookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(replayRes.status, 401);
  assert.ok(
    state.sessions.every(s => s.is_revoked === 1),
    'All user sessions must be revoked upon refresh token reuse detection'
  );
  const clearedCookies = extractCookieMap(replayRes);
  assert.equal(clearedCookies.mj_refresh_token.value, '');
});

test('4. Origin, Sec-Fetch-Site, and CSRF protections block cross-site and forged requests; logout clears cookies', async () => {
  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
    },
    body: JSON.stringify({ mobileNumber: '9876543210', password: 'Secret@123', role: 'admin' }),
  });
  const loginCookies = extractCookieMap(loginRes);
  const loginBody = await loginRes.json();

  // Untrusted origin blocked
  const badOriginRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://evil.attacker.com',
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': loginBody.data.csrfToken,
      Cookie: buildCookieHeader(loginCookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(badOriginRes.status, 403);

  // Sec-Fetch-Site: cross-site blocked
  const crossSiteRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'Sec-Fetch-Site': 'cross-site',
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': loginBody.data.csrfToken,
      Cookie: buildCookieHeader(loginCookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(crossSiteRes.status, 403);

  // Missing X-CSRF-Token blocked
  const missingCsrfRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      Cookie: buildCookieHeader(loginCookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(missingCsrfRes.status, 403);

  // Logout without CSRF blocked
  const logoutNoCsrf = await fetch(`${baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      Cookie: buildCookieHeader(loginCookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(logoutNoCsrf.status, 403);

  // Valid CSRF logout revokes DB session and clears cookies with matching path/SameSite
  const logoutOk = await fetch(`${baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
      'X-CSRF-Token': loginBody.data.csrfToken,
      Cookie: buildCookieHeader(loginCookies),
    },
    body: JSON.stringify({}),
  });
  assert.equal(logoutOk.status, 200);
  const cleared = extractCookieMap(logoutOk);
  assert.equal(cleared.mj_refresh_token.value, '');
  assert.match(cleared.mj_refresh_token.raw, /Path=\/api\/v1\/auth/i);
  assert.match(cleared.mj_refresh_token.raw, /SameSite=Lax/i);
  assert.equal(cleared.mj_csrf_token.value, '');
  assert.equal(state.sessions[0].is_revoked, 1);
});

test('5. GET /csrf issues no-store CSRF token and CORS allows exact PWA origin with required headers while rejecting unknown origin', async () => {
  const csrfRes = await fetch(`${baseUrl}/api/v1/auth/csrf`, {
    method: 'GET',
    headers: {
      Origin: ALLOWED_ORIGIN,
      'X-Auth-Mode': 'cookie',
    },
  });
  assert.equal(csrfRes.status, 200);
  assert.equal(csrfRes.headers.get('cache-control'), 'no-store');
  const csrfBody = await csrfRes.json();
  assert.ok(csrfBody.data.csrfToken);
  const csrfCookies = extractCookieMap(csrfRes);
  assert.equal(csrfCookies.mj_csrf_token.value, csrfBody.data.csrfToken);

  // CORS preflight allowed origin
  const preflightAllowed = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'OPTIONS',
    headers: {
      Origin: ALLOWED_ORIGIN,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Accept-Language, Authorization, Content-Type, X-Auth-Mode, X-CSRF-Token',
    },
  });
  assert.equal(preflightAllowed.status, 204);
  assert.equal(preflightAllowed.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
  assert.equal(preflightAllowed.headers.get('access-control-allow-credentials'), 'true');
  const allowHeaders = (preflightAllowed.headers.get('access-control-allow-headers') || '').toLowerCase();
  assert.ok(allowHeaders.includes('x-auth-mode'));
  assert.ok(allowHeaders.includes('accept-language'));
  assert.ok(allowHeaders.includes('x-csrf-token'));

  // CORS preflight unknown origin denied (no ACAO header)
  const preflightDenied = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://unknown-site.example.com',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(preflightDenied.headers.get('access-control-allow-origin'), null);
});
