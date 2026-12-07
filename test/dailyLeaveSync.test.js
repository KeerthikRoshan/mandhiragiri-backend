const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const dotenv = require('dotenv');
const bcrypt = require('bcrypt');

dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

const { pool } = require('../src/config/database');
const app = require('../src/app');
const projectService = require('../src/services/projectService');
const projectModel = require('../src/models/projectModel');

const APPROVED_REMARK = 'அங்கீகரிக்கப்பட்ட விடுப்பு (Approved Leave)';

function kolkataDateOffset(days) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [y, m, d] = fmt.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

test('Stage 1 Unit: projectService.getDailyAttendance merges approved leave only when no manual attendance exists', async () => {
  const origGetDaily = projectModel.getDailyAttendance;
  projectModel.getDailyAttendance = async () => [
    {
      staff_id: 1,
      staff_code: 'STF01',
      name_english: 'Approved No Manual',
      name_tamil: 'அங்கீகரிக்கப்பட்ட விடுப்பு',
      designation: 'Priest',
      staff_role: 'Priest',
      phone: '9000000001',
      avatar_url: null,
      status: null,
      submission_time: null,
      remarks: null,
      updated_at: null,
      updated_by: null,
      has_approved_leave: 1,
    },
    {
      staff_id: 2,
      staff_code: 'STF02',
      name_english: 'Approved With Manual Present Override',
      name_tamil: 'நேரடி வருகை',
      designation: 'Priest',
      staff_role: 'Priest',
      phone: '9000000002',
      avatar_url: null,
      status: 'PRESENT',
      submission_time: '08:30:00',
      remarks: 'Came in for special pooja',
      updated_at: new Date(),
      updated_by: 'Admin',
      has_approved_leave: 1,
    },
    {
      staff_id: 3,
      staff_code: 'STF03',
      name_english: 'Plain Unmarked',
      name_tamil: 'பதிவாகாதவர்',
      designation: 'Assistant',
      staff_role: 'Assistant',
      phone: '9000000003',
      avatar_url: null,
      status: null,
      submission_time: null,
      remarks: null,
      updated_at: null,
      updated_by: null,
      has_approved_leave: 0,
    },
  ];

  try {
    const res = await projectService.getDailyAttendance({ date: '2026-12-10' });
    assert.deepEqual(res.summary, {
      totalStaff: 3,
      presentCount: 1,
      absentCount: 0,
      leaveCount: 1,
      notMarkedCount: 1,
    });

    const s1 = res.records.find(r => r.staffId === '1');
    assert.equal(s1.status, 'leave');
    assert.equal(s1.isLeave, true);
    assert.equal(s1.remarks, APPROVED_REMARK);

    const s2 = res.records.find(r => r.staffId === '2');
    assert.equal(s2.status, 'present');
    assert.equal(s2.isLeave, false);
    assert.equal(s2.remarks, 'Came in for special pooja');

    const s3 = res.records.find(r => r.staffId === '3');
    assert.equal(s3.status, 'not_marked');
    assert.equal(s3.isLeave, false);
  } finally {
    projectModel.getDailyAttendance = origGetDaily;
  }
});

test('Stage 1 Live DB/API: Single-day, Multi-day inclusive, Pending/Rejected exclusion, Manual precedence & Summary parity', async () => {
  let server;
  const createdUserIds = [];
  const createdStaffIds = [];
  const createdLeaveIds = [];

  try {
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}/api/v1`;

    const [roles] = await pool.query('SELECT id, name FROM roles');
    const roleMap = new Map(roles.map(r => [String(r.name).toUpperCase(), r.id]));
    const adminRoleId = roleMap.get('ADMIN');
    const staffRoleId = roleMap.get('STAFF') || roleMap.get('PRIEST');
    const pass = 'Stage1Sync@2026';
    const hash = await bcrypt.hash(pass, 4);

    const [uAdmin] = await pool.query(
      "INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password) VALUES (?, '6000000081', ?, 'Stage1 Admin', 'ACTIVE', 0)",
      [adminRoleId, hash]
    );
    createdUserIds.push(uAdmin.insertId);

    const createStaffUser = async (mobile, code, nameEn, nameTa) => {
      const [u] = await pool.query(
        'INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password) VALUES (?, ?, ?, ?, \'ACTIVE\', 0)',
        [staffRoleId, mobile, hash, nameEn]
      );
      createdUserIds.push(u.insertId);
      const [s] = await pool.query(
        'INSERT INTO staff (user_id, staff_id, name_english, name_tamil, staff_role, designation, phone, status) VALUES (?, ?, ?, ?, \'Priest\', \'குருக்கள்\', ?, \'Active\')',
        [u.insertId, code, nameEn, nameTa, mobile]
      );
      createdStaffIds.push(s.insertId);
      return { userId: u.insertId, staffId: s.insertId };
    };

    const s1 = await createStaffUser('6000000082', 'MJSTF99801', 'Single Leave Staff', 'ஒற்றை நாள்');
    const s2 = await createStaffUser('6000000083', 'MJSTF99802', 'Multi Leave Staff', 'பல நாட்கள்');
    const s3 = await createStaffUser('6000000084', 'MJSTF99803', 'Pending Rejected Staff', 'நிலுவை நிராகரிப்பு');

    const loginBearer = async (endpoint, mobile) => {
      const r = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mobile, password: pass }),
      });
      const json = await r.json();
      assert.equal(r.status, 200, JSON.stringify(json));
      return json.data.token || json.data.accessToken;
    };

    const adminToken = await loginBearer('/auth/login', '6000000081');
    const s1Token = await loginBearer('/auth/staff-login', '6000000082');
    const s2Token = await loginBearer('/auth/staff-login', '6000000083');
    const s3Token = await loginBearer('/auth/staff-login', '6000000084');

    const applyLeave = async (token, startDate, endDate, reason) => {
      const r = await fetch(`${baseUrl}/staff/me/leaves`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `s1_${Date.now()}_${Math.random()}`,
        },
        body: JSON.stringify({ startDate, endDate, leaveType: 'Personal Leave', reason }),
      });
      const j = await r.json();
      assert.equal(r.status, 201, JSON.stringify(j));
      createdLeaveIds.push(Number(j.data.id));
      return Number(j.data.id);
    };

    const decideLeave = async (leaveId, decision, adminRemarks) => {
      const r = await fetch(`${baseUrl}/leaves/admin/${leaveId}/decision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'Idempotency-Key': `s1_dec_${leaveId}_${Date.now()}`,
        },
        body: JSON.stringify({ decision, adminRemarks }),
      });
      const j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j));
      return j;
    };

    const todayKey = kolkataDateOffset(0);
    const plus1 = kolkataDateOffset(1);
    const plus2 = kolkataDateOffset(2);
    const plus3 = kolkataDateOffset(3);
    const plus4 = kolkataDateOffset(4);
    const plus5 = kolkataDateOffset(5);

    // 1) Single-day approved leave (Today) on Staff 1 + Manual PRESENT override test
    const singleLeaveId = await applyLeave(s1Token, todayKey, todayKey, 'Single day ceremony leave');
    await decideLeave(singleLeaveId, 'approved', 'Approved single day');

    // 2) Multi-day approved leave (plus2 .. plus4 inclusive) on Staff 2
    const multiLeaveId = await applyLeave(s2Token, plus2, plus4, 'Multi-day native temple duty');
    await decideLeave(multiLeaveId, 'approved', 'Approved multi day');

    // 3) Pending leave (plus2) and Rejected leave (plus5) on Staff 3
    await applyLeave(s3Token, plus2, plus2, 'Still pending leave request');
    const rejLeaveId = await applyLeave(s3Token, plus5, plus5, 'Rejected festival request');
    await decideLeave(rejLeaveId, 'rejected', 'Busy festival day');

    // Ensure ZERO attendance_records were created automatically by leave approval
    const [autoAttRows] = await pool.query(
      'SELECT * FROM attendance_records WHERE staff_id IN (?, ?, ?)',
      [s1.staffId, s2.staffId, s3.staffId]
    );
    assert.equal(autoAttRows.length, 0, 'Leave approval must NOT insert duplicate rows into attendance_records');

    const getDaily = async dateKey => {
      const r = await fetch(`${baseUrl}/attendance/daily?date=${dateKey}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j));
      return j.data;
    };

    const getMonthly = async (staffId, dateKey) => {
      const [y, m] = dateKey.split('-').map(Number);
      const r = await fetch(`${baseUrl}/attendance/${staffId}/monthly?year=${y}&month=${m}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j));
      return j.data;
    };

    // Check Single-day leave on todayKey before manual override
    const dToday = await getDaily(todayKey);
    const dTodayS1 = dToday.records.find(r => Number(r.staffId) === s1.staffId);
    assert.equal(dTodayS1.status, 'leave');
    assert.equal(dTodayS1.isLeave, true);
    assert.equal(dTodayS1.remarks, APPROVED_REMARK);
    assert.equal(
      dToday.summary.totalStaff,
      dToday.summary.presentCount +
        dToday.summary.absentCount +
        dToday.summary.leaveCount +
        dToday.summary.notMarkedCount
    );
    assert(dToday.summary.leaveCount >= 1);

    // Check Monthly matches Daily on todayKey
    const mS1 = await getMonthly(s1.staffId, todayKey);
    const mS1Today = mS1.records.find(r => r.dateKey === todayKey);
    assert.equal(mS1Today.status, 'leave');
    assert.equal(mS1Today.isLeave, true);

    // Check Manual attendance precedence on todayKey: Admin marks Staff 1 PRESENT
    const overrideRes = await fetch(`${baseUrl}/attendance/record`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        'Idempotency-Key': `s1_override_${Date.now()}`,
      },
      body: JSON.stringify({
        staffId: String(s1.staffId),
        dateKey: todayKey,
        status: 'present',
        remarks: 'Reported for duty despite leave',
      }),
    });
    assert.equal(overrideRes.status, 200);

    const dTodayAfterOverride = await getDaily(todayKey);
    const dS1Over = dTodayAfterOverride.records.find(r => Number(r.staffId) === s1.staffId);
    assert.equal(dS1Over.status, 'present', 'Existing manual attendance MUST take precedence over approved leave');
    assert.equal(dS1Over.isLeave, false);
    assert.equal(dS1Over.remarks, 'Reported for duty despite leave');

    // Check Multi-day boundaries & Pending/Rejected exclusion:
    // plus1 (day before range): Staff 2 must be not_marked
    const dPlus1 = await getDaily(plus1);
    assert.equal(dPlus1.records.find(r => Number(r.staffId) === s2.staffId).status, 'not_marked');

    // plus2 (first date): Staff 2 = leave, Staff 3 (PENDING) = not_marked!
    const dPlus2 = await getDaily(plus2);
    const dPlus2S2 = dPlus2.records.find(r => Number(r.staffId) === s2.staffId);
    const dPlus2S3 = dPlus2.records.find(r => Number(r.staffId) === s3.staffId);
    assert.equal(dPlus2S2.status, 'leave');
    assert.equal(dPlus2S2.isLeave, true);
    assert.equal(dPlus2S3.status, 'not_marked', 'PENDING leave must NOT count as leave');
    assert.equal(dPlus2S3.isLeave, false);

    // plus3 (middle date): Staff 2 = leave
    const dPlus3 = await getDaily(plus3);
    assert.equal(dPlus3.records.find(r => Number(r.staffId) === s2.staffId).status, 'leave');

    // plus4 (last date): Staff 2 = leave
    const dPlus4 = await getDaily(plus4);
    assert.equal(dPlus4.records.find(r => Number(r.staffId) === s2.staffId).status, 'leave');

    // plus5 (rejected date + after range): Staff 2 = not_marked, Staff 3 (REJECTED) = not_marked!
    const dPlus5 = await getDaily(plus5);
    assert.equal(dPlus5.records.find(r => Number(r.staffId) === s2.staffId).status, 'not_marked');
    assert.equal(
      dPlus5.records.find(r => Number(r.staffId) === s3.staffId).status,
      'not_marked',
      'REJECTED leave must NOT count as leave'
    );

    // No duplicate staff rows returned
    const uniquePlus2Ids = new Set(dPlus2.records.map(r => r.staffId));
    assert.equal(uniquePlus2Ids.size, dPlus2.records.length);
  } finally {
    await new Promise(resolve => setTimeout(resolve, 150));
    if (createdLeaveIds.length > 0) {
      const lStr = createdLeaveIds.map(String);
      const lPh = lStr.map(() => '?').join(',');
      const [nRows] = await pool.query(`SELECT id FROM notifications WHERE entity_type = 'leave' AND entity_id IN (${lPh})`, lStr).catch(() => [[]]);
      const nIds = (nRows || []).map(r => r.id);
      if (nIds.length > 0) {
        const nPh = nIds.map(() => '?').join(',');
        await pool.query(`DELETE FROM notification_device_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE notification_id IN (${nPh}))`, nIds).catch(() => {});
        await pool.query(`DELETE FROM notification_web_push_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE notification_id IN (${nPh}))`, nIds).catch(() => {});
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
      await new Promise(resolve => server.close(resolve));
    }
  }
});
