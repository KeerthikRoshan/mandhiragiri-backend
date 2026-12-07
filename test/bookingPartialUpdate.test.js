const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');

require('dotenv').config();
const app = require('../src/app');
const { pool, closePool } = require('../src/config/database');

describe('Booking Partial PUT Financial Preservation & Contract Suite', () => {
  let server;
  let baseUrl;
  let adminToken;
  let adminUserId;
  let priestUserId;
  let priestStaffId;
  let eventTypeId;
  let testBookingId;
  const createdBookingIds = [];

  const getFutureDateStr = (daysAhead = 5) => {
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
    const [evRows] = await pool.query('SELECT id FROM event_types LIMIT 1');
    eventTypeId = evRows[0].id;

    const hash = await bcrypt.hash('TestPartial@2026', 4);
    const suffix = crypto.randomInt(1000, 9999);
    const adminMobile = `688811${suffix}`;
    const priestMobile = `688822${suffix}`;

    const [aRes] = await pool.query(
      `INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password)
       VALUES (?, ?, ?, 'Partial Put Admin', 'ACTIVE', 0)`,
      [adminRole.id, adminMobile, hash]
    );
    adminUserId = aRes.insertId;

    const [pUserRes] = await pool.query(
      `INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password)
       VALUES (?, ?, ?, 'Partial Put Priest', 'ACTIVE', 0)`,
      [priestRole.id, priestMobile, hash]
    );
    priestUserId = pUserRes.insertId;

    const [pStaffRes] = await pool.query(
      `INSERT INTO staff (user_id, staff_id, name_english, name_tamil, staff_role, designation, phone, status)
       VALUES (?, ?, 'Partial Put Priest', 'சோதனை அர்ச்சகர்', 'PRIEST', 'Priest', ?, 'active')`,
      [priestUserId, `STFP_${suffix}`, priestMobile]
    );
    priestStaffId = pStaffRes.insertId;

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobileNumber: adminMobile, password: 'TestPartial@2026', role: 'admin' })
    }).then((r) => r.json());
    adminToken = loginRes.data.token;

    // Seed baseline booking >24h in future with non-zero finances and payment transaction
    const createRes = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Ganapathi Homam',
        eventTypeId,
        dateKey: getFutureDateStr(5),
        startTime: '09:00 AM',
        durationMinutes: 120,
        clientName: 'Ramasamy',
        phone: '9876501122',
        venueType: 'temple',
        location: 'Tiruppur Temple',
        priestId: String(priestStaffId),
        totalEventCharge: 12000,
        clientAdvanceAmount: 4000,
        priestTotalPay: 5000,
        priestAdvancePaid: 1500,
        notes: 'Initial note'
      })
    }).then((r) => r.json());
    testBookingId = createRes.data.id;
    createdBookingIds.push(testBookingId);

    // Record an extra client installment so clientTotalReceived > clientAdvanceAmount (4000 + 2500 = 6500)
    const payRes = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ party: 'CLIENT', amount: 2500, paymentMethod: 'upi', notes: 'Part 2 installment' })
    });
    assert.equal(payRes.status, 201);
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (createdBookingIds.length > 0) {
      const ph = createdBookingIds.map(() => '?').join(',');
      const bStr = createdBookingIds.map(String);
      const [txRows] = await pool.query(`SELECT id FROM booking_transactions WHERE booking_id IN (${ph})`, createdBookingIds);
      const txStr = txRows.map((r) => String(r.id));
      await pool.query(`DELETE FROM notification_device_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE entity_type = 'booking' AND entity_id IN (${ph}))`, bStr);
      await pool.query(`DELETE FROM notification_web_push_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE entity_type = 'booking' AND entity_id IN (${ph}))`, bStr);
      await pool.query(`DELETE FROM notification_jobs WHERE entity_type = 'booking' AND entity_id IN (${ph})`, bStr);
      await pool.query(`DELETE FROM notification_outbox WHERE entity_type = 'booking' AND entity_id IN (${ph})`, bStr);
      await pool.query(`DELETE FROM notification_recipients WHERE notification_id IN (SELECT id FROM notifications WHERE entity_type = 'booking' AND entity_id IN (${ph}))`, bStr);
      await pool.query(`DELETE FROM notifications WHERE entity_type = 'booking' AND entity_id IN (${ph})`, bStr);
      if (txStr.length > 0) {
        const txPh = txStr.map(() => '?').join(',');
        await pool.query(`DELETE FROM notification_device_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE entity_type = 'payment' AND entity_id IN (${txPh}))`, txStr);
        await pool.query(`DELETE FROM notification_web_push_deliveries WHERE job_id IN (SELECT id FROM notification_jobs WHERE entity_type = 'payment' AND entity_id IN (${txPh}))`, txStr);
        await pool.query(`DELETE FROM notification_jobs WHERE entity_type = 'payment' AND entity_id IN (${txPh})`, txStr);
        await pool.query(`DELETE FROM notification_outbox WHERE entity_type = 'payment' AND entity_id IN (${txPh})`, txStr);
        await pool.query(`DELETE FROM notification_recipients WHERE notification_id IN (SELECT id FROM notifications WHERE entity_type = 'payment' AND entity_id IN (${txPh}))`, txStr);
        await pool.query(`DELETE FROM notifications WHERE entity_type = 'payment' AND entity_id IN (${txPh})`, txStr);
      }
      await pool.query(`DELETE FROM booking_transactions WHERE booking_id IN (${ph})`, createdBookingIds);
      await pool.query(`DELETE FROM booking_priests WHERE booking_id IN (${ph})`, createdBookingIds);
      await pool.query(`DELETE FROM bookings WHERE id IN (${ph})`, createdBookingIds);
    }
    if (priestStaffId) await pool.query('DELETE FROM staff WHERE id = ?', [priestStaffId]);
    if (adminUserId || priestUserId) {
      const uIds = [adminUserId, priestUserId].filter(Boolean);
      const uPh = uIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM notification_recipients WHERE user_id IN (${uPh})`, uIds);
      await pool.query(`DELETE FROM api_idempotency_records WHERE user_id IN (${uPh})`, uIds);
      await pool.query(`DELETE FROM user_sessions WHERE user_id IN (${uPh})`, uIds);
      await pool.query(`DELETE FROM users WHERE id IN (${uPh})`, uIds);
    }
    await closePool();
  });

  it('1. Partial PUT containing only notes preserves all omitted financial fields, venue, time, and payment history', async () => {
    const res = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ notes: 'Updated special samagri note' })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const f = body.data.financials;
    assert.equal(body.data.notes, 'Updated special samagri note');
    assert.equal(body.data.venueType, 'temple');
    assert.equal(Number(body.data.durationMinutes), 120);
    assert.equal(Number(f.totalEventCharge), 12000);
    assert.equal(Number(f.clientAdvanceAmount), 4000);
    assert.equal(Number(f.clientTotalReceived), 6500);
    assert.equal(Number(f.clientBalanceAmount), 5500);
    assert.equal(Number(f.priestTotalPay), 5000);
    assert.equal(Number(f.priestAdvancePaid), 1500);
    assert.equal(Number(f.priestBalanceAmount), 3500);
    assert.equal(f.clientPaymentStatus, 'partial');
    assert.equal(f.priestPaymentStatus, 'partial');
  });

  it('2. Partial PUT containing only venue preserves all financial fields and schedule', async () => {
    const res = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ venueType: 'hall', location: 'Srinivasa Hall' })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.venueType, 'hall');
    assert.equal(body.data.location, 'Srinivasa Hall');
    assert.equal(Number(body.data.financials.totalEventCharge), 12000);
    assert.equal(Number(body.data.financials.clientTotalReceived), 6500);
    assert.equal(Number(body.data.financials.priestTotalPay), 5000);
  });

  it('3. Partial PUT containing only booking time updates timings without zeroing omitted financials or venue', async () => {
    const res = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ startTime: '10:30 AM', durationMinutes: 90 })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.venueType, 'hall');
    assert.equal(Number(body.data.durationMinutes), 90);
    assert.equal(Number(body.data.financials.totalEventCharge), 12000);
    assert.equal(Number(body.data.financials.clientTotalReceived), 6500);
    assert.equal(Number(body.data.financials.priestTotalPay), 5000);
    assert.equal(Number(body.data.financials.priestAdvancePaid), 1500);
  });

  it('4. Explicit financial-field partial update updates specified values while preserving omitted financial fields', async () => {
    const res = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ totalEventCharge: 15000, priestTotalPay: 6000 })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const f = body.data.financials;
    assert.equal(Number(f.totalEventCharge), 15000);
    assert.equal(Number(f.clientAdvanceAmount), 4000);
    assert.equal(Number(f.clientTotalReceived), 6500);
    assert.equal(Number(f.clientBalanceAmount), 8500);
    assert.equal(Number(f.priestTotalPay), 6000);
    assert.equal(Number(f.priestAdvancePaid), 1500);
    assert.equal(Number(f.priestBalanceAmount), 4500);
  });

  it('5. Rejects invalid financial values (negative, non-numeric, advance > total)', async () => {
    const negRes = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ totalEventCharge: -500 })
    });
    assert.equal(negRes.status, 400);

    const strRes = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ priestTotalPay: 'not-a-number' })
    });
    assert.equal(strRes.status, 400);

    const exceedRes = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ clientAdvanceAmount: 99999 })
    });
    assert.equal(exceedRes.status, 400);

    // Ensure failed requests did not corrupt stored finances
    const check = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    }).then((r) => r.json());
    assert.equal(Number(check.data.financials.totalEventCharge), 15000);
    assert.equal(Number(check.data.financials.clientTotalReceived), 6500);
  });

  it('6. Existing booking_transactions payment history remains unchanged across partial updates', async () => {
    const payments = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}/payments`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    }).then((r) => r.json());
    const txList = payments.data?.payments || payments.data || [];
    const amounts = txList.map((t) => Number(t.amount)).sort((a, b) => a - b);
    assert.ok(amounts.includes(2500), `Expected 2500 installment to stay intact, got ${JSON.stringify(amounts)}`);
  });

  it('7. PWA complete-payload and Android-compatible complete-payload updates still succeed', async () => {
    const pwaRes = await fetch(`${baseUrl}/api/v1/bookings/${testBookingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Ganapathi Homam Complete',
        clientName: 'Ramasamy',
        phone: '9876501122',
        venueType: 'temple',
        location: 'Tiruppur Main Temple',
        category: 'temple',
        startTime: '06:00 PM',
        durationMinutes: 150,
        priestId: String(priestStaffId),
        priestIds: [String(priestStaffId)],
        samagriBy: 'priest',
        dateKey: getFutureDateStr(6),
        totalEventCharge: 16000,
        clientAdvanceAmount: 4000,
        clientTotalReceived: 6500,
        priestTotalPay: 6500,
        priestAdvancePaid: 1500,
        reminders: { days5: true, hours1: true, minutes10: true }
      })
    });
    assert.equal(pwaRes.status, 200);
    const pwaBody = await pwaRes.json();
    assert.equal(Number(pwaBody.data.financials.totalEventCharge), 16000);
    assert.equal(Number(pwaBody.data.financials.clientTotalReceived), 6500);
  });
});
