const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcrypt');

require('dotenv').config();
const app = require('../src/app');
const { pool, closePool } = require('../src/config/database');
const bookingService = require('../src/services/bookingService');
const bookingReminderService = require('../src/services/bookingReminderService');

describe('Phase 15C Production Compatibility Corrections Suite', () => {
  let server;
  let baseUrl;
  let adminUserId;
  let staffUserId;
  let staffId;
  let adminToken;
  const createdBookingIds = [];
  const createdJobIds = [];

  const getFutureDateStr = (daysAhead = 4) => {
    const d = new Date(Date.now() + daysAhead * 86400000);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  };

  before(async () => {
    const [roles] = await pool.query('SELECT id, name FROM roles');
    const adminRole = roles.find((r) => r.name.toUpperCase() === 'ADMIN');
    const priestRole = roles.find((r) => r.name.toUpperCase() === 'PRIEST');
    const hash = await bcrypt.hash('Phase15c@2026', 4);
    const suffix = crypto.randomInt(1000, 9999);
    const adminMobile = `678811${suffix}`;
    const staffMobile = `678822${suffix}`;

    const [aRes] = await pool.query(
      `INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password)
       VALUES (?, ?, ?, 'Phase15c Admin', 'ACTIVE', 0)`,
      [adminRole.id, adminMobile, hash]
    );
    adminUserId = aRes.insertId;

    const [sUserRes] = await pool.query(
      `INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password)
       VALUES (?, ?, ?, 'Phase15c Priest', 'ACTIVE', 0)`,
      [priestRole.id, staffMobile, hash]
    );
    staffUserId = sUserRes.insertId;

    const [sRes] = await pool.query(
      `INSERT INTO staff (user_id, staff_id, name_english, name_tamil, staff_role, designation, phone, status)
       VALUES (?, ?, 'Phase15c Priest', 'சோதனை அர்ச்சகர்', 'PRIEST', 'Priest', ?, 'active')`,
      [staffUserId, `STF15_${suffix}`, staffMobile]
    );
    staffId = sRes.insertId;

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.10'
      },
      body: JSON.stringify({ mobileNumber: adminMobile, password: 'Phase15c@2026', role: 'admin' })
    }).then((r) => r.json());
    adminToken = loginRes.data.token;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    await new Promise((r) => setTimeout(r, 150));

    if (createdJobIds.length > 0) {
      const jPh = createdJobIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM notification_device_deliveries WHERE job_id IN (${jPh})`, createdJobIds);
      await pool.query(`DELETE FROM notification_web_push_deliveries WHERE job_id IN (${jPh})`, createdJobIds);
      await pool.query(`DELETE FROM notification_jobs WHERE id IN (${jPh})`, createdJobIds);
    }
    if (createdBookingIds.length > 0) {
      const ph = createdBookingIds.map(() => '?').join(',');
      const bStr = createdBookingIds.map(String);
      await pool.query(`DELETE FROM notification_device_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE entity_type = 'booking' AND entity_id IN (${ph}))`, bStr);
      await pool.query(`DELETE FROM notification_web_push_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE entity_type = 'booking' AND entity_id IN (${ph}))`, bStr);
      await pool.query(`DELETE FROM notification_jobs WHERE entity_type = 'booking' AND entity_id IN (${ph})`, bStr);
      await pool.query(`DELETE FROM notification_outbox WHERE entity_type = 'booking' AND entity_id IN (${ph})`, bStr);
      await pool.query(`DELETE FROM notification_recipients WHERE notification_id IN (SELECT id FROM notifications WHERE entity_type = 'booking' AND entity_id IN (${ph}))`, bStr);
      await pool.query(`DELETE FROM notifications WHERE entity_type = 'booking' AND entity_id IN (${ph})`, bStr);
      await pool.query(`DELETE FROM booking_transactions WHERE booking_id IN (${ph})`, createdBookingIds);
      await pool.query(`DELETE FROM booking_priests WHERE booking_id IN (${ph})`, createdBookingIds);
      await pool.query(`DELETE FROM bookings WHERE id IN (${ph})`, createdBookingIds);
    }
    if (staffId) await pool.query('DELETE FROM staff WHERE id = ?', [staffId]);
    const uIds = [adminUserId, staffUserId].filter(Boolean);
    if (uIds.length > 0) {
      const uPh = uIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM notification_recipients WHERE user_id IN (${uPh})`, uIds);
      await pool.query(`DELETE FROM user_sessions WHERE user_id IN (${uPh})`, uIds);
      await pool.query(`DELETE FROM users WHERE id IN (${uPh})`, uIds);
    }
    await closePool();
  });

  it('1. Migration 019 removes ON UPDATE from notification_jobs.scheduled_at cleanly and stays idempotent', async () => {
    const migSql = fs.readFileSync(
      path.resolve(__dirname, '../database/migrations/019_fix_notification_jobs_scheduled_at.sql'),
      'utf8'
    );
    assert.match(migSql, /LOWER\(EXTRA\) LIKE '%on update%'/);
    assert.match(migSql, /MODIFY COLUMN `scheduled_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP/);

    const [cols] = await pool.query(
      `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
       FROM information_schema.columns
       WHERE table_schema = DATABASE()
         AND table_name = 'notification_jobs'
         AND column_name = 'scheduled_at'`
    );
    assert.equal(cols.length, 1);
    assert.equal(cols[0].IS_NULLABLE, 'NO');
    assert.equal(/on update/i.test(cols[0].EXTRA || ''), false, 'scheduled_at must not auto-update on row changes');
  });

  it('2. Claiming/completing/cancelling notification_jobs preserves original scheduled_at and computes accurate UTC delay', async () => {
    const [bRes] = await pool.query(
      `INSERT INTO bookings (
        booking_number, date_key, title, client_name, client_phone, location,
        category, category_label_tamil, time_slot, start_time, end_time, duration_minutes,
        schedule_version, priest_id, priest_name, status, is_deleted, created_by
      ) VALUES (
        ?, ?, 'Delay Telemetry Pooja', 'Devotee', '9876500099', 'Temple',
        'temple', 'கோவில் பூஜை', '10:00 AM - 11:00 AM', '10:00:00', '11:00:00', 60,
        1, ?, 'Phase15c Priest', 'confirmed', 0, ?
      )`,
      [`BK-15C-${Date.now()}`, getFutureDateStr(3), String(staffId), adminUserId]
    );
    const bookingId = bRes.insertId;
    createdBookingIds.push(bookingId);

    const targetScheduled = '2026-12-01 06:30:00';
    const [jRes] = await pool.query(
      `INSERT INTO notification_jobs (
        job_type, notification_id, recipient_user_id, entity_type, entity_id,
        schedule_version, scheduled_at, status, attempts, idempotency_key, created_at
      ) VALUES (
        'BOOKING_1H_REMINDER', NULL, ?, 'booking', ?, 1, ?, 'PENDING', 0, ?, UTC_TIMESTAMP()
      )`,
      [adminUserId, String(bookingId), targetScheduled, `booking_${bookingId}_v1_1H_test`]
    );
    const jobId = jRes.insertId;
    createdJobIds.push(jobId);

    const leaseToken = crypto.randomUUID();
    await pool.query(
      `UPDATE notification_jobs
       SET status = 'PROCESSING', lease_token = ?, lease_expires_at = UTC_TIMESTAMP() + INTERVAL 5 MINUTE,
           attempts = attempts + 1, updated_at = UTC_TIMESTAMP()
       WHERE id = ?`,
      [leaseToken, jobId]
    );

    await new Promise((r) => setTimeout(r, 1100));

    await pool.query(
      `UPDATE notification_jobs
       SET status = 'CANCELLED', lease_token = NULL, lease_expires_at = NULL, updated_at = UTC_TIMESTAMP()
       WHERE id = ?`,
      [jobId]
    );

    const [[afterRow]] = await pool.query(
      `SELECT CAST(scheduled_at AS CHAR) AS scheduled_at_str, status
       FROM notification_jobs WHERE id = ?`,
      [jobId]
    );
    assert.equal(afterRow.status, 'CANCELLED');
    assert.equal(afterRow.scheduled_at_str, targetScheduled, 'Status updates must NEVER mutate scheduled_at');

    const processedAtMs = Date.parse('2026-12-01T06:32:15.000Z');
    const delaySeconds = bookingReminderService.calculateReminderDelaySeconds(
      afterRow.scheduled_at_str,
      processedAtMs
    );
    assert.equal(delaySeconds, 135, 'Delay seconds must equal exact UTC delta from original scheduled_at');
  });

  it('3. Express trust proxy = 1 respects single-hop X-Forwarded-For per client IP on login rate limiter', async () => {
    assert.equal(app.get('trust proxy'), 1);

    const bucketA = `203.0.113.${crypto.randomInt(10, 100)}`;
    const bucketB = `203.0.113.${crypto.randomInt(101, 200)}`;
    let resA;
    for (let i = 0; i < 21; i += 1) {
      resA = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': bucketA
        },
        body: JSON.stringify({ mobileNumber: '9000000001', password: 'WrongPassword!1', role: 'admin' })
      });
    }
    assert.equal(resA.status, 429, 'Single-hop client IP must be rate limited cleanly at threshold 21');

    // Separate client IP behind proxy must remain unaffected (no proxy-IP collapse)
    const resB = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': bucketB
      },
      body: JSON.stringify({ mobileNumber: '9000000001', password: 'WrongPassword!1', role: 'admin' })
    });
    assert.equal(resB.status, 401, 'Distinct client IP behind reverse proxy must have isolated rate limit bucket');
  });

  it('4. Booking reminder_settings fallback uses { days5, hours1, minutes10 }, handles malformed JSON, and preserves disabled flags', async () => {
    assert.deepEqual(bookingReminderService.normalizeReminderSettings(null), {
      days5: true,
      hours1: true,
      minutes10: true
    });
    assert.deepEqual(bookingReminderService.normalizeReminderSettings('{not_valid_json'), {
      days5: true,
      hours1: true,
      minutes10: true
    });
    assert.deepEqual(
      bookingReminderService.normalizeReminderSettings('{"days5":false,"hours1":true,"minutes10":false}'),
      { days5: false, hours1: true, minutes10: false }
    );

    const createRes = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Reminder Fallback Check',
        eventTypeId: 1,
        dateKey: getFutureDateStr(5),
        startTime: '09:00 AM',
        durationMinutes: 60,
        clientName: 'Muruganandam',
        phone: '9876543288',
        venueType: 'temple',
        location: 'Sanctum',
        priestId: String(staffId),
        totalEventCharge: 3000,
        clientAdvanceAmount: 1000,
        priestTotalPay: 1000,
        priestAdvancePaid: 500,
        reminders: { days5: false, hours1: true, minutes10: false }
      })
    });
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    const bId = Number(createdJson.data.id);
    createdBookingIds.push(bId);
    assert.deepEqual(createdJson.data.reminderSettings, {
      days5: false,
      hours1: true,
      minutes10: false
    });

    // Update reminder settings via PUT and verify persisted across GET detail and list endpoints
    const putRes = await fetch(`${baseUrl}/api/v1/bookings/${bId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        reminders: { days5: false, hours1: false, minutes10: true }
      })
    });
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.deepEqual(putJson.data.reminderSettings, {
      days5: false,
      hours1: false,
      minutes10: true
    });

    // NULL reminder_settings falls back to { days5: true, hours1: true, minutes10: true } (no legacy hours24)
    await pool.query('UPDATE bookings SET reminder_settings = NULL WHERE id = ?', [bId]);
    const nullRow = await bookingService.getBookingDetails(bId, 'SUPER_ADMIN');
    assert.deepEqual(nullRow.reminderSettings, { days5: true, hours1: true, minutes10: true });
    assert.equal('hours24' in nullRow.reminderSettings, false);

    // Malformed reminder_settings falls back gracefully to { days5: true, hours1: true, minutes10: true }
    await pool.query("UPDATE bookings SET reminder_settings = '{corrupt' WHERE id = ?", [bId]);
    const corruptRow = await bookingService.getBookingDetails(bId, 'SUPER_ADMIN');
    assert.deepEqual(corruptRow.reminderSettings, { days5: true, hours1: true, minutes10: true });

    // Re-save disabled flags and verify preserved identically on read
    await pool.query(
      "UPDATE bookings SET reminder_settings = '{\"days5\":false,\"hours1\":false,\"minutes10\":true}' WHERE id = ?",
      [bId]
    );
    const disabledRow = await bookingService.getBookingDetails(bId, 'SUPER_ADMIN');
    assert.deepEqual(disabledRow.reminderSettings, { days5: false, hours1: false, minutes10: true });
    const listRows = await bookingService.listBookings({ dateKey: getFutureDateStr(5) }, 'SUPER_ADMIN');
    const matchedListed = listRows.find((r) => Number(r.id) === bId);
    assert.ok(matchedListed);
    assert.deepEqual(matchedListed.reminderSettings, { days5: false, hours1: false, minutes10: true });
  });
});
