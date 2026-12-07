const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');

require('dotenv').config();
const app = require('../src/app');
const { pool, closePool } = require('../src/config/database');
const { getAllowedBrowserOrigins } = require('../src/utils/authCookie');
const pushWorkerService = require('../src/services/pushWorkerService');
const outboxModel = require('../src/models/outboxModel');
const outboxProcessorService = require('../src/services/outboxProcessorService');

describe('Web Push (VAPID), Role-Safe Delivery & Production CORS Suite', () => {
  let server;
  let baseUrl;
  let adminUserId;
  let staffUserId;
  let staffRecordId;
  let adminToken;
  let staffToken;
  let adminSubId;
  const createdUserIds = [];
  const createdNotificationIds = [];

  before(async () => {
    const [roles] = await pool.query('SELECT id, name FROM roles');
    const adminRole = roles.find((r) => r.name.toUpperCase() === 'ADMIN');
    const priestRole = roles.find((r) => r.name.toUpperCase() === 'PRIEST');
    const hash = await bcrypt.hash('TestPush@2026', 4);
    const suffix = crypto.randomInt(1000, 9999);
    const admMob = `677711${suffix}`;
    const stfMob = `677722${suffix}`;

    const [aRes] = await pool.query(
      `INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password)
       VALUES (?, ?, ?, 'Push Test Admin', 'ACTIVE', 0)`,
      [adminRole.id, admMob, hash]
    );
    adminUserId = aRes.insertId;
    createdUserIds.push(adminUserId);

    const [sRes] = await pool.query(
      `INSERT INTO users (role_id, mobile, password_hash, name, status, must_change_password)
       VALUES (?, ?, ?, 'Push Test Staff', 'ACTIVE', 0)`,
      [priestRole.id, stfMob, hash]
    );
    staffUserId = sRes.insertId;
    createdUserIds.push(staffUserId);

    const [stfProfile] = await pool.query(
      `INSERT INTO staff (user_id, staff_id, name_english, name_tamil, staff_role, designation, phone, status)
       VALUES (?, ?, 'Push Test Staff', 'புஷ் அர்ச்சகர்', 'PRIEST', 'Priest', ?, 'active')`,
      [staffUserId, `STFWP_${suffix}`, stfMob]
    );
    staffRecordId = stfProfile.insertId;

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const aLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobileNumber: admMob, password: 'TestPush@2026', role: 'admin' })
    }).then((r) => r.json());
    adminToken = aLogin.data.token;

    const sLogin = await fetch(`${baseUrl}/api/v1/auth/staff-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobileNumber: stfMob, password: 'TestPush@2026' })
    }).then((r) => r.json());
    staffToken = sLogin.data.token;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    if (createdNotificationIds.length > 0) {
      const nPh = createdNotificationIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM notification_jobs WHERE notification_id IN (${nPh})`, createdNotificationIds);
      await pool.query(`DELETE FROM notification_recipients WHERE notification_id IN (${nPh})`, createdNotificationIds);
      await pool.query(`DELETE FROM notifications WHERE id IN (${nPh})`, createdNotificationIds);
    }
    if (createdUserIds.length > 0) {
      const uPh = createdUserIds.map(() => '?').join(',');
      await pool.query(
        `DELETE FROM notification_outbox WHERE event_key LIKE 'test_wp_%'`
      );
      await pool.query(`DELETE FROM notification_jobs WHERE recipient_user_id IN (${uPh})`, createdUserIds);
      await pool.query(`DELETE FROM notification_recipients WHERE user_id IN (${uPh})`, createdUserIds);
      await pool.query(`DELETE FROM web_push_subscriptions WHERE user_id IN (${uPh})`, createdUserIds);
      await pool.query(`DELETE FROM user_sessions WHERE user_id IN (${uPh})`, createdUserIds);
      if (staffRecordId) await pool.query('DELETE FROM staff WHERE id = ?', [staffRecordId]);
      await pool.query(`DELETE FROM users WHERE id IN (${uPh})`, createdUserIds);
    }
    await closePool();
  });

  it('1. Production CORS allowlist includes confirmed API/PWA origins without wildcard or legacy typo hostname', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCors = process.env.CORS_ORIGIN;
    try {
      process.env.NODE_ENV = 'production';
      process.env.CORS_ORIGIN = 'https://mandhragiri.pixelplot.in,https://app.mandhragiri.pixelplot.in';
      const origins = getAllowedBrowserOrigins();
      assert.ok(origins.includes('https://app.mandhragiri.pixelplot.in'));
      assert.ok(origins.includes('https://mandhragiri.pixelplot.in'));
      assert.equal(origins.includes('https://mandhiragiri.pixelplot.in'), false);
      assert.ok(!origins.includes('*'));

      delete process.env.CORS_ORIGIN;
      const defaultOrigins = getAllowedBrowserOrigins();
      assert.ok(defaultOrigins.includes('https://app.mandhragiri.pixelplot.in'));
      assert.ok(defaultOrigins.includes('https://mandhragiri.pixelplot.in'));
      assert.equal(defaultOrigins.includes('https://mandhiragiri.pixelplot.in'), false);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      process.env.CORS_ORIGIN = prevCors;
    }
  });

  it('2. HTTP CORS & CSRF enforce allowed PWA/API origins, reject untrusted/typo origins, and preserve Android origin-less calls', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCors = process.env.CORS_ORIGIN;
    try {
      process.env.NODE_ENV = 'production';
      process.env.CORS_ORIGIN = 'https://mandhragiri.pixelplot.in,https://app.mandhragiri.pixelplot.in';

      const pwaRes = await fetch(`${baseUrl}/api/v1/auth/csrf`, {
        headers: { Origin: 'https://app.mandhragiri.pixelplot.in' }
      });
      assert.equal(pwaRes.status, 200);
      assert.equal(pwaRes.headers.get('access-control-allow-origin'), 'https://app.mandhragiri.pixelplot.in');
      assert.equal(pwaRes.headers.get('access-control-allow-credentials'), 'true');

      const apiOriginRes = await fetch(`${baseUrl}/api/v1/auth/csrf`, {
        headers: { Origin: 'https://mandhragiri.pixelplot.in' }
      });
      assert.equal(apiOriginRes.status, 200);
      assert.equal(apiOriginRes.headers.get('access-control-allow-origin'), 'https://mandhragiri.pixelplot.in');
      assert.equal(apiOriginRes.headers.get('access-control-allow-credentials'), 'true');

      const wrongApiOriginRes = await fetch(`${baseUrl}/api/v1/auth/csrf`, {
        headers: { Origin: 'https://mandhiragiri.pixelplot.in' }
      });
      assert.equal(wrongApiOriginRes.headers.get('access-control-allow-origin'), null);

      const evilRes = await fetch(`${baseUrl}/api/v1/auth/csrf`, {
        headers: { Origin: 'https://evil.attacker.example' }
      });
      assert.equal(evilRes.headers.get('access-control-allow-origin'), null);

      const androidRes = await fetch(`${baseUrl}/api/v1/health`);
      assert.equal(androidRes.status, 200);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      process.env.CORS_ORIGIN = prevCors;
    }
  });

  it('3. VAPID public key endpoint never leaks private key and enforces auth', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/web-push/vapid-public-key`);
    assert.equal(unauth.status, 401);

    const res = await fetch(`${baseUrl}/api/v1/web-push/vapid-public-key`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.configured, true);
    assert.ok(typeof body.data.publicKey === 'string' && body.data.publicKey.length > 20);
    assert.equal(JSON.stringify(body).includes(process.env.VAPID_PRIVATE_KEY), false);
  });

  it('4. Subscription registration, masked status, and strict cross-user ownership isolation', async () => {
    const admEndpoint = `https://fcm.googleapis.com/fcm/send/admin_sub_${Date.now()}_secret123`;
    const subRes = await fetch(`${baseUrl}/api/v1/web-push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        subscription: {
          endpoint: admEndpoint,
          keys: { p256dh: 'BAdminTestKey1234567890', auth: 'AuthSecretAdmin123' }
        }
      })
    });
    assert.equal(subRes.status, 200);
    const subJson = await subRes.json();
    adminSubId = subJson.data.subscription.id;
    assert.ok(adminSubId);
    assert.equal(JSON.stringify(subJson).includes('BAdminTestKey1234567890'), false);
    assert.equal(JSON.stringify(subJson).includes('AuthSecretAdmin123'), false);
    assert.equal(JSON.stringify(subJson).includes('secret123') && !JSON.stringify(subJson).includes('...'), false);

    // Staff checks status for Admin's endpoint -> must see false & 0 subscriptions (no cross-user leak!)
    const staffStatus = await fetch(
      `${baseUrl}/api/v1/web-push/status?endpoint=${encodeURIComponent(admEndpoint)}`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    ).then((r) => r.json());
    assert.equal(staffStatus.data.currentSubscribed, false);
    assert.equal(staffStatus.data.activeCount, 0);

    // Staff cannot unsubscribe Admin's subscriptionId
    const crossUnsub = await fetch(`${baseUrl}/api/v1/web-push/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify({ subscriptionId: adminSubId })
    });
    assert.equal(crossUnsub.status, 404);

    // Staff registers its own subscription
    const stfEndpoint = `https://updates.push.services.mozilla.com/wpush/v2/staff_sub_${Date.now()}`;
    const stfSubRes = await fetch(`${baseUrl}/api/v1/web-push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staffToken}` },
      body: JSON.stringify({
        endpoint: stfEndpoint,
        keys: { p256dh: 'BStaffTestKey1234567890', auth: 'AuthSecretStaff123' }
      })
    });
    assert.equal(stfSubRes.status, 200);
  });

  it('5. Outbox -> single PUSH_DELIVERY job sends role-safe Web Push (strips Staff financials) and deactivates expired 410 endpoints', async () => {
    const conn = await pool.getConnection();
    const evKey = `test_wp_booking_10m_${Date.now()}`;
    try {
      await conn.beginTransaction();
      await outboxModel.insertEventTx(conn, {
        eventType: 'BOOKING_10M_REMINDER',
        entityType: 'booking',
        entityId: '777',
        eventKey: evKey,
        payload: {
          bookingId: '777',
          title: 'Pradosham Pooja',
          dateKey: '2026-12-20',
          timeSlot: '04:30 PM - 06:00 PM',
          totalEventCharge: 9900,
          recipientUserIds: [adminUserId, staffUserId]
        }
      });
      await conn.commit();
    } finally {
      conn.release();
    }

    // Repeated outbox processing must stay idempotent
    await outboxProcessorService.processOutboxQueue({ batchSize: 20 });
    await outboxProcessorService.processOutboxQueue({ batchSize: 20 });

    const [notifs] = await pool.query('SELECT id FROM notifications WHERE idempotency_key = ?', [evKey]);
    assert.equal(notifs.length, 1);
    const notifId = notifs[0].id;
    createdNotificationIds.push(notifId);

    const [jobs] = await pool.query(
      `SELECT id, recipient_user_id FROM notification_jobs WHERE notification_id = ? AND job_type = 'PUSH_DELIVERY'`,
      [notifId]
    );
    assert.equal(jobs.length, 2, 'Exactly 1 PUSH_DELIVERY job per recipient (zero duplicate jobs)');

    const delivered = [];
    const mockWebPushClient = {
      sendWebPushNotification: async (subRow, payloadObj) => {
        delivered.push({ userId: subRow.user_id, endpoint: subRow.endpoint, payloadObj });
        // Simulate expired browser subscription (HTTP 410 Gone) for Admin only
        if (Number(subRow.user_id) === Number(adminUserId)) {
          const err = new Error('Push subscription has unsubscribed or expired');
          err.statusCode = 410;
          throw err;
        }
        return { statusCode: 201 };
      }
    };

    const claimToken = crypto.randomUUID();
    // Claim and run push jobs specifically created for our test notification
    const [testJobRows] = await pool.execute(
      `SELECT j.id, j.job_type, j.notification_id, j.recipient_user_id, j.entity_type, j.entity_id,
              j.attempts, j.status, n.event_type, n.title_en, n.body_en, n.title_ta, n.body_ta, n.priority,
              r.name AS recipient_role
       FROM notification_jobs j
       LEFT JOIN notifications n ON n.id = j.notification_id
       LEFT JOIN users u ON u.id = j.recipient_user_id
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE j.notification_id = ?`,
      [notifId]
    );

    for (const j of testJobRows) {
      await pool.execute(
        `UPDATE notification_jobs
         SET status = 'PROCESSING', lease_token = ?, lease_expires_at = UTC_TIMESTAMP() + INTERVAL 5 MINUTE, attempts = 1
         WHERE id = ?`,
        [claimToken, j.id]
      );
      j.lease_token = claimToken;
      j.attempts = 1;
      j.status = 'PROCESSING';

      const outcome = await pushWorkerService.processSinglePushJob(j, {
        workerLeaseToken: claimToken,
        webPushClient: mockWebPushClient
      });

      if (Number(j.recipient_user_id) === Number(staffUserId)) {
        assert.equal(outcome.status, 'COMPLETED');
      } else {
        assert.equal(outcome.status, 'FAILED');
      }
    }

    const staffDelivery = delivered.find((d) => Number(d.userId) === Number(staffUserId));
    assert.ok(staffDelivery);
    assert.equal(staffDelivery.payloadObj.data.targetUrl, '/staff/events');
    assert.equal(staffDelivery.payloadObj.data.eventType, 'BOOKING_10M_REMINDER');
    assert.equal(staffDelivery.payloadObj.data.totalEventCharge, undefined, 'Financial data must never leak in Staff push');

    // Confirm expired 410 admin subscription was automatically deactivated (`is_active = 0`)
    const [[admSubRow]] = await pool.query('SELECT is_active FROM web_push_subscriptions WHERE id = ?', [adminSubId]);
    assert.equal(Number(admSubRow.is_active), 0);
  });
});
