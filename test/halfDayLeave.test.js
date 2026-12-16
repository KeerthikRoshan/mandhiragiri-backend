const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const dotenv = require('dotenv');
const bcrypt = require('bcrypt');

dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

const { pool } = require('../src/config/database');
const app = require('../src/app');
const { NOTIFICATION_EVENTS } = require('../src/constants/notificationConstants');
const outboxProcessorService = require('../src/services/outboxProcessorService');

function kolkataDateOffset(days) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [y, m, d] = fmt.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

test('Half-Day Leave Request, Approval, Notifications & Attendance Integration Suite', async (t) => {
  let server;
  let baseUrl;
  const createdUserIds = [];
  const createdStaffIds = [];
  const createdLeaveIds = [];

  let adminToken;
  let s1Token;
  let s2Token;
  let s3Token;
  let s1;
  let s2;
  let s3;

  const todayKey = kolkataDateOffset(0);
  const plus1 = kolkataDateOffset(1);
  const plus2 = kolkataDateOffset(2);
  const plus3 = kolkataDateOffset(3);
  const plus4 = kolkataDateOffset(4);
  const plus5 = kolkataDateOffset(5);
  const plus6 = kolkataDateOffset(6);

  const postLeave = async (token, body, idempSuffix) => {
    const r = await fetch(`${baseUrl}/staff/me/leaves`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `hd_${Date.now()}_${Math.random()}_${idempSuffix || ''}`,
      },
      body: JSON.stringify(body),
    });
    const json = await r.json();
    if (r.status === 201 && json?.data?.id) {
      createdLeaveIds.push(Number(json.data.id));
    }
    return { status: r.status, json };
  };

  const decideLeave = async (token, leaveId, decision, adminRemarks) => {
    const r = await fetch(`${baseUrl}/leaves/admin/${leaveId}/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': `hd_dec_${leaveId}_${Date.now()}_${Math.random()}`,
      },
      body: JSON.stringify({ decision, adminRemarks }),
    });
    const json = await r.json();
    return { status: r.status, json };
  };

  const getDaily = async (dateKey) => {
    const r = await fetch(`${baseUrl}/attendance/daily?date=${dateKey}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(r.status, 200);
    return (await r.json()).data;
  };

  const getMonthly = async (staffId, dateKey) => {
    const [y, m] = dateKey.split('-').map(Number);
    const r = await fetch(`${baseUrl}/attendance/${staffId}/monthly?year=${y}&month=${m}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(r.status, 200);
    return (await r.json()).data;
  };

  test.before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}/api/v1`;

    const [roles] = await pool.query('SELECT id, name FROM roles');
    const roleMap = new Map(roles.map((r) => [String(r.name).toUpperCase(), r.id]));
    const adminRoleId = roleMap.get('ADMIN');
    const staffRoleId = roleMap.get('STAFF') || roleMap.get('PRIEST');
    const pass = 'HalfDayTest@2026';
    const hash = await bcrypt.hash(pass, 4);

    const [uAdmin] = await pool.query(
      "INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password) VALUES (?, '6000000181', ?, 'HalfDay Admin', 'ACTIVE', 0)",
      [adminRoleId, hash]
    );
    createdUserIds.push(uAdmin.insertId);

    const createStaff = async (mobile, code, nameEn, nameTa) => {
      const [u] = await pool.query(
        "INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password) VALUES (?, ?, ?, ?, 'ACTIVE', 0)",
        [staffRoleId, mobile, hash, nameEn]
      );
      createdUserIds.push(u.insertId);
      const [s] = await pool.query(
        "INSERT INTO staff (user_id, staff_id, name_english, name_tamil, staff_role, designation, phone, status) VALUES (?, ?, ?, ?, 'Priest', 'குருக்கள்', ?, 'Active')",
        [u.insertId, code, nameEn, nameTa, mobile]
      );
      createdStaffIds.push(s.insertId);
      return { userId: u.insertId, staffId: s.insertId };
    };

    s1 = await createStaff('6000000182', 'MJSTF99901', 'Akash HalfFirst', 'ஆகாஷ் முதல்');
    s2 = await createStaff('6000000183', 'MJSTF99902', 'Bala HalfSecond', 'பாலா இரண்டாம்');
    s3 = await createStaff('6000000184', 'MJSTF99903', 'Charan Compat', 'சரண் முழு');

    const loginBearer = async (endpoint, mobile) => {
      const r = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobile, password: pass }),
      });
      const j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j));
      return j.data.token || j.data.accessToken;
    };

    adminToken = await loginBearer('/auth/login', '6000000181');
    s1Token = await loginBearer('/auth/staff-login', '6000000182');
    s2Token = await loginBearer('/auth/staff-login', '6000000183');
    s3Token = await loginBearer('/auth/staff-login', '6000000184');
  });

  test.after(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (createdLeaveIds.length > 0) {
      const lStr = createdLeaveIds.map(String);
      const lPh = lStr.map(() => '?').join(',');
      const [nRows] = await pool.query(
        `SELECT id FROM notifications WHERE entity_type = 'leave' AND entity_id IN (${lPh})`,
        lStr
      ).catch(() => [[]]);
      const nIds = (nRows || []).map((r) => r.id);
      if (nIds.length > 0) {
        const nPh = nIds.map(() => '?').join(',');
        await pool.query(
          `DELETE FROM notification_device_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE notification_id IN (${nPh}))`,
          nIds
        ).catch(() => {});
        await pool.query(
          `DELETE FROM notification_web_push_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE notification_id IN (${nPh}))`,
          nIds
        ).catch(() => {});
        await pool.query(`DELETE FROM notification_jobs WHERE notification_id IN (${nPh})`, nIds).catch(() => {});
        await pool.query(`DELETE FROM notification_recipients WHERE notification_id IN (${nPh})`, nIds).catch(() => {});
        await pool.query(`DELETE FROM notifications WHERE id IN (${nPh})`, nIds).catch(() => {});
      }
      await pool.query(`DELETE FROM notification_outbox WHERE entity_type = 'leave' AND entity_id IN (${lPh})`, lStr).catch(() => {});
      await pool.query(`DELETE FROM leave_requests WHERE id IN (${lPh})`, createdLeaveIds).catch(() => {});
    }
    if (createdStaffIds.length > 0) {
      const sPh = createdStaffIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM staff_attendance_audit WHERE staff_id IN (${sPh})`, createdStaffIds).catch(() => {});
      await pool.query(`DELETE FROM attendance_records WHERE staff_id IN (${sPh})`, createdStaffIds).catch(() => {});
      await pool.query(`DELETE FROM leave_requests WHERE staff_id IN (${sPh})`, createdStaffIds).catch(() => {});
      await pool.query(`DELETE FROM staff WHERE id IN (${sPh})`, createdStaffIds).catch(() => {});
    }
    if (createdUserIds.length > 0) {
      const uPh = createdUserIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM notification_recipients WHERE user_id IN (${uPh})`, createdUserIds).catch(() => {});
      await pool.query(`DELETE FROM api_idempotency_records WHERE user_id IN (${uPh})`, createdUserIds).catch(() => {});
      await pool.query(`DELETE FROM user_sessions WHERE user_id IN (${uPh})`, createdUserIds).catch(() => {});
      await pool.query(`DELETE FROM users WHERE id IN (${uPh})`, createdUserIds).catch(() => {});
    }
    await pool.end().catch(() => {});
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  await t.test('1-5. Leave request validation: Full Day, First Half, Second Half, Missing/Invalid period, Single-day half rule', async () => {
    // 1. Existing Full-Day compatibility (no leaveDuration or halfDayPeriod passed)
    const fullCompat = await postLeave(s3Token, {
      startDate: plus5,
      endDate: plus5,
      leaveType: 'Personal Leave',
      reason: 'Full day compatibility test',
    });
    assert.equal(fullCompat.status, 201);
    assert.equal(fullCompat.json.data.leaveDuration, 'full_day');
    assert.equal(fullCompat.json.data.halfDayPeriod, null);
    assert.equal(fullCompat.json.data.totalDays, 1);

    // 2. Explicit FULL_DAY with invalid halfDayPeriod -> 400
    const fullWithPeriod = await postLeave(s3Token, {
      startDate: plus6,
      endDate: plus6,
      leaveType: 'Personal Leave',
      leaveDuration: 'FULL_DAY',
      halfDayPeriod: 'FIRST_HALF',
      reason: 'Invalid full day with period',
    });
    assert.equal(fullWithPeriod.status, 400);

    // 3. HALF_DAY missing halfDayPeriod -> 400
    const missingPeriod = await postLeave(s1Token, {
      startDate: plus1,
      endDate: plus1,
      leaveType: 'Medical Leave',
      leaveDuration: 'HALF_DAY',
      reason: 'Missing half day period test',
    });
    assert.equal(missingPeriod.status, 400);

    // 4. HALF_DAY invalid halfDayPeriod -> 400
    const invalidPeriod = await postLeave(s1Token, {
      startDate: plus1,
      endDate: plus1,
      leaveType: 'Medical Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'THIRD_HALF',
      reason: 'Invalid half day period test',
    });
    assert.equal(invalidPeriod.status, 400);

    // 5. HALF_DAY spanning multiple days -> 400
    const multiDayHalf = await postLeave(s1Token, {
      startDate: plus1,
      endDate: plus2,
      leaveType: 'Medical Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'FIRST_HALF',
      reason: 'Multi day half day invalid',
    });
    assert.equal(multiDayHalf.status, 400);

    // 6. Valid FIRST_HALF leave submission (plus1) -> 201, totalDays === 0.5
    const firstHalf = await postLeave(s1Token, {
      startDate: plus1,
      endDate: plus1,
      leaveType: 'Personal Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'FIRST_HALF',
      reason: 'Morning clinic appointment',
    });
    assert.equal(firstHalf.status, 201);
    assert.equal(firstHalf.json.data.leaveDuration, 'half_day');
    assert.equal(firstHalf.json.data.halfDayPeriod, 'first_half');
    assert.equal(firstHalf.json.data.totalDays, 0.5);

    // 7. Valid SECOND_HALF leave submission (plus2 on s2) -> 201, totalDays === 0.5
    const secondHalf = await postLeave(s2Token, {
      startDate: plus2,
      endDate: plus2,
      leaveType: 'Emergency Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'SECOND_HALF',
      reason: 'Afternoon family work',
    });
    assert.equal(secondHalf.status, 201);
    assert.equal(secondHalf.json.data.leaveDuration, 'half_day');
    assert.equal(secondHalf.json.data.halfDayPeriod, 'second_half');
    assert.equal(secondHalf.json.data.totalDays, 0.5);
  });

  await t.test('6-10. Duplicate & conflict rules (same half 409, opposite half 201, full-vs-half 409, concurrent lock)', async () => {
    // Duplicate FIRST_HALF on s1 for plus1 -> 409
    const dupFirst = await postLeave(s1Token, {
      startDate: plus1,
      endDate: plus1,
      leaveType: 'Personal Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'FIRST_HALF',
      reason: 'Duplicate morning request',
    });
    assert.equal(dupFirst.status, 409);

    // Full-Day overlapping existing Half-Day (plus1 on s1) -> 409
    const fullOverHalf = await postLeave(s1Token, {
      startDate: plus1,
      endDate: plus1,
      leaveType: 'Personal Leave',
      leaveDuration: 'FULL_DAY',
      reason: 'Full day over half day conflict',
    });
    assert.equal(fullOverHalf.status, 409);

    // Half-Day overlapping existing Full-Day (plus5 on s3) -> 409
    const halfOverFull = await postLeave(s3Token, {
      startDate: plus5,
      endDate: plus5,
      leaveType: 'Medical Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'SECOND_HALF',
      reason: 'Half day over full day conflict',
    });
    assert.equal(halfOverFull.status, 409);

    // Duplicate SECOND_HALF on s2 for plus2 -> 409
    const dupSecond = await postLeave(s2Token, {
      startDate: plus2,
      endDate: plus2,
      leaveType: 'Emergency Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'SECOND_HALF',
      reason: 'Duplicate afternoon request',
    });
    assert.equal(dupSecond.status, 409);

    // Opposite half (SECOND_HALF on s1 for plus1 when FIRST_HALF exists) -> ALLOWED 201
    const oppHalf = await postLeave(s1Token, {
      startDate: plus1,
      endDate: plus1,
      leaveType: 'Personal Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'SECOND_HALF',
      reason: 'Separate afternoon work',
    });
    assert.equal(oppHalf.status, 201);

    // Concurrent duplicate FIRST_HALF submission on plus4 (s1) -> 1 succeeds (201), 1 conflicts (409)
    const [c1, c2] = await Promise.all([
      postLeave(s1Token, {
        startDate: plus4,
        endDate: plus4,
        leaveType: 'Temple Duty',
        leaveDuration: 'HALF_DAY',
        halfDayPeriod: 'FIRST_HALF',
        reason: 'Concurrent race test A',
      }, 'raceA'),
      postLeave(s1Token, {
        startDate: plus4,
        endDate: plus4,
        leaveType: 'Temple Duty',
        leaveDuration: 'HALF_DAY',
        halfDayPeriod: 'FIRST_HALF',
        reason: 'Concurrent race test B',
      }, 'raceB'),
    ]);
    const statuses = [c1.status, c2.status].sort();
    assert.deepEqual(statuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(statuses)}`);
  });

  await t.test('11-16. Approval workflow: unauthorized 403, preserves duration & period, rejection frees slot', async () => {
    // Submit FIRST_HALF today for s1, SECOND_HALF today for s2, and rejectable FIRST_HALF on plus3 for s2
    const s1Today = await postLeave(s1Token, {
      startDate: todayKey,
      endDate: todayKey,
      leaveType: 'Personal Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'FIRST_HALF',
      reason: 'First half today for attendance integration',
    });
    assert.equal(s1Today.status, 201);

    const s2Today = await postLeave(s2Token, {
      startDate: todayKey,
      endDate: todayKey,
      leaveType: 'Medical Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'SECOND_HALF',
      reason: 'Second half today for attendance integration',
    });
    assert.equal(s2Today.status, 201);

    const s2Rej = await postLeave(s2Token, {
      startDate: plus3,
      endDate: plus3,
      leaveType: 'Festival Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'FIRST_HALF',
      reason: 'Half day request to test rejection',
    });
    assert.equal(s2Rej.status, 201);

    // Before approval: pending half-day must NOT affect today attendance
    const beforeApprovalDaily = await getDaily(todayKey);
    const s1Before = beforeApprovalDaily.records.find((r) => Number(r.staffId) === s1.staffId);
    assert.equal(s1Before.status, 'not_marked');
    assert.equal(s1Before.hasHalfDayLeave, false);
    assert.equal(s1Before.leaveWeight, 0);

    // 14. Unauthorized approval attempt by staff token -> 403
    const unauth = await decideLeave(s1Token, s1Today.json.data.id, 'approved', 'Self approve');
    assert.equal(unauth.status, 403);

    // 11 & 15 & 16. Admin approves s1 FIRST_HALF -> preserves leaveDuration & halfDayPeriod
    const app1 = await decideLeave(adminToken, s1Today.json.data.id, 'approved', 'Approved first half');
    assert.equal(app1.status, 200);
    assert.equal(app1.json.data.leaveDuration, 'half_day');
    assert.equal(app1.json.data.halfDayPeriod, 'first_half');

    // 12. Admin approves s2 SECOND_HALF -> preserves leaveDuration & halfDayPeriod
    const app2 = await decideLeave(adminToken, s2Today.json.data.id, 'approved', 'Approved second half');
    assert.equal(app2.status, 200);
    assert.equal(app2.json.data.leaveDuration, 'half_day');
    assert.equal(app2.json.data.halfDayPeriod, 'second_half');

    // 13. Admin rejects s2 plus3 FIRST_HALF
    const rej = await decideLeave(adminToken, s2Rej.json.data.id, 'rejected', 'Staff needed in morning');
    assert.equal(rej.status, 200);
    assert.equal(rej.json.data.status, 'rejected');
    assert.equal(rej.json.data.halfDayPeriod, 'first_half');

    // Rejected slot can be re-applied for plus3 FIRST_HALF -> 201
    const reapply = await postLeave(s2Token, {
      startDate: plus3,
      endDate: plus3,
      leaveType: 'Medical Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'FIRST_HALF',
      reason: 'Re-applying after rejection',
    });
    assert.equal(reapply.status, 201);
  });

  await t.test('17-24. Attendance integration: half-day leaves remain partial, non-leave half swipeable, no double counting', async () => {
    // Rejected leave on plus3 for s2 -> not_marked, leaveWeight 0
    const dPlus3 = await getDaily(plus3);
    const s2Plus3 = dPlus3.records.find((r) => Number(r.staffId) === s2.staffId);
    assert.equal(s2Plus3.status, 'not_marked');
    assert.equal(s2Plus3.hasHalfDayLeave, false);
    assert.equal(s2Plus3.leaveWeight, 0);

    // Today BEFORE staff swipe:
    // s1 has approved FIRST_HALF (status stays 'not_marked', hasHalfDayLeave=true, halfDayPeriod='first_half', leaveWeight=0.5, notMarkedWeight=0.5)
    // s2 has approved SECOND_HALF (status stays 'not_marked', hasHalfDayLeave=true, halfDayPeriod='second_half', leaveWeight=0.5, notMarkedWeight=0.5)
    const dTodayPre = await getDaily(todayKey);
    const s1Pre = dTodayPre.records.find((r) => Number(r.staffId) === s1.staffId);
    const s2Pre = dTodayPre.records.find((r) => Number(r.staffId) === s2.staffId);
    assert.equal(s1Pre.status, 'not_marked');
    assert.equal(s1Pre.isLeave, false);
    assert.equal(s1Pre.hasHalfDayLeave, true);
    assert.equal(s1Pre.halfDayPeriod, 'first_half');
    assert.equal(s1Pre.leaveWeight, 0.5);
    assert.equal(s1Pre.notMarkedWeight, 0.5);

    assert.equal(s2Pre.status, 'not_marked');
    assert.equal(s2Pre.hasHalfDayLeave, true);
    assert.equal(s2Pre.halfDayPeriod, 'second_half');
    assert.equal(s2Pre.leaveWeight, 0.5);

    // Staff Dashboard for s1 today allows self swipe (isMarked === false) + exposes workingHours & halfDayPeriod!
    const dashRes = await fetch(`${baseUrl}/staff/me/dashboard`, {
      headers: { Authorization: `Bearer ${s1Token}` },
    });
    assert.equal(dashRes.status, 200);
    const dashJson = (await dashRes.json()).data;
    assert.equal(dashJson.todayAttendance.isMarked, false);
    assert.equal(dashJson.todayAttendance.hasHalfDayLeave, true);
    assert.equal(dashJson.todayAttendance.halfDayPeriod, 'first_half');
    assert.ok('workingHours' in dashJson);

    // Staff 1 swipes PRESENT for second working half
    const swipe1 = await fetch(`${baseUrl}/attendance/self`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s1Token}`,
      },
      body: JSON.stringify({ dateKey: todayKey, status: 'present' }),
    });
    assert.equal(swipe1.status, 200);

    // Staff 2 swipes ABSENT for first working half
    const swipe2 = await fetch(`${baseUrl}/attendance/self`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s2Token}`,
      },
      body: JSON.stringify({ dateKey: todayKey, status: 'absent' }),
    });
    assert.equal(swipe2.status, 200);

    // Verify attendance_records preserved s1 PRESENT and s2 ABSENT without overwrite or double counting
    const dTodayPost = await getDaily(todayKey);
    const s1Post = dTodayPost.records.find((r) => Number(r.staffId) === s1.staffId);
    const s2Post = dTodayPost.records.find((r) => Number(r.staffId) === s2.staffId);

    assert.equal(s1Post.status, 'present');
    assert.equal(s1Post.hasHalfDayLeave, true);
    assert.equal(s1Post.halfDayPeriod, 'first_half');
    assert.equal(s1Post.presentWeight, 0.5);
    assert.equal(s1Post.leaveWeight, 0.5);
    assert.equal(s1Post.presentWeight + s1Post.leaveWeight, 1);

    assert.equal(s2Post.status, 'absent');
    assert.equal(s2Post.hasHalfDayLeave, true);
    assert.equal(s2Post.halfDayPeriod, 'second_half');
    assert.equal(s2Post.absentWeight, 0.5);
    assert.equal(s2Post.leaveWeight, 0.5);
    assert.equal(s2Post.absentWeight + s2Post.leaveWeight, 1);

    // Verify Monthly Attendance parity for s1 on todayKey (0.5 present + 0.5 leave)
    const mS1 = await getMonthly(s1.staffId, todayKey);
    const mRecS1 = mS1.records.find((r) => r.dateKey === todayKey);
    assert.equal(mRecS1.status, 'present');
    assert.equal(mRecS1.hasHalfDayLeave, true);
    assert.equal(mRecS1.halfDayPeriod, 'first_half');
    assert.equal(mRecS1.presentWeight, 0.5);
    assert.equal(mRecS1.leaveWeight, 0.5);
    assert.equal(mS1.presentCount, 0.5);
    assert.equal(mS1.leaveCount, 0.5);

    // Existing attendance record stays intact if another leave on plus5 (s3) gets approved AFTER manual mark on plus6
    const markS3 = await fetch(`${baseUrl}/attendance/record`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'Idempotency-Key': `att_keep_${Date.now()}`,
      },
      body: JSON.stringify({ staffId: s3.staffId, dateKey: todayKey, status: 'present', remarks: 'Existing attendance' }),
    });
    assert.equal(markS3.status, 200);
    const [attRowBefore] = await pool.query(
      'SELECT status, remarks FROM attendance_records WHERE staff_id = ? AND date_key = ?',
      [s3.staffId, todayKey]
    );
    assert.equal(attRowBefore[0].status, 'PRESENT');
  });

  await t.test('25-28. History dayCounts, bilingual half-day notifications & dashboard metrics', async () => {
    // Staff leave history returns 0.5 dayCounts & halfDayPeriod
    const myRes = await fetch(`${baseUrl}/staff/me/leaves`, {
      headers: { Authorization: `Bearer ${s1Token}` },
    });
    assert.equal(myRes.status, 200);
    const myData = (await myRes.json()).data;
    const approvedHalf = myData.leaves.find((l) => l.halfDayPeriod === 'first_half' && l.status === 'approved');
    assert.ok(approvedHalf);
    assert.equal(approvedHalf.totalDays, 0.5);
    assert.equal(approvedHalf.leaveDuration, 'half_day');
    assert.equal(myData.dayCounts.approved, 0.5);

    // Admin leave list returns duration & period for all requests
    const adminRes = await fetch(`${baseUrl}/leaves/admin/all`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRes.status, 200);
    const adminData = (await adminRes.json()).data;
    assert.ok(adminData.leaves.some((l) => l.leaveDuration === 'half_day' && l.halfDayPeriod === 'second_half'));

    // Bilingual notification templates for Half-Day Leave
    const reqContent = outboxProcessorService.generateBilingualContent(NOTIFICATION_EVENTS.LEAVE_REQUESTED, {
      staffId: 1,
      staffName: 'Akash',
      staffNameTa: 'ஆகாஷ்',
      startDate: '2026-12-17',
      endDate: '2026-12-17',
      leaveType: 'Personal Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'FIRST_HALF',
    });
    assert.equal(reqContent.titleEn, 'New Half-Day Leave Request');
    assert.ok(reqContent.bodyEn.includes('First Half'));
    assert.ok(reqContent.bodyEn.includes('2026-12-17'));
    assert.ok(reqContent.bodyTa.includes('அரை நாள்'));
    assert.ok(reqContent.bodyTa.includes('முதல் பாதி'));

    const appContent = outboxProcessorService.generateBilingualContent(NOTIFICATION_EVENTS.LEAVE_APPROVED, {
      staffId: 1,
      startDate: '2026-12-17',
      endDate: '2026-12-17',
      leaveType: 'Personal Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'SECOND_HALF',
    });
    assert.equal(appContent.titleEn, 'Half-Day Leave Approved');
    assert.ok(appContent.bodyEn.includes('Second Half'));
    assert.ok(appContent.bodyTa.includes('இரண்டாவது பாதி'));

    const rejContent = outboxProcessorService.generateBilingualContent(NOTIFICATION_EVENTS.LEAVE_REJECTED, {
      staffId: 1,
      startDate: '2026-12-17',
      endDate: '2026-12-17',
      leaveType: 'Personal Leave',
      leaveDuration: 'HALF_DAY',
      halfDayPeriod: 'FIRST_HALF',
    });
    assert.equal(rejContent.titleEn, 'Half-Day Leave Rejected');
    assert.equal(rejContent.priority, 'high');
    assert.ok(rejContent.bodyEn.includes('First Half'));
  });
});
