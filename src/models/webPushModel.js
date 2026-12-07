const { pool } = require('../config/database');
const { hashEndpoint, maskEndpoint } = require('../utils/webPushConfig');

/**
 * Upsert an authenticated user's browser Web Push subscription.
 * Re-associates the endpoint strictly to the current authenticated user if previously used by another account on this browser.
 */
const upsertSubscription = async ({
  userId,
  endpoint,
  p256dh,
  auth,
  contentEncoding = 'aes128gcm',
  userAgent = null
}) => {
  const cleanEndpoint = String(endpoint).trim();
  const endpointHash = hashEndpoint(cleanEndpoint);
  const safeUa = userAgent ? String(userAgent).slice(0, 250) : null;
  const safeEncoding = ['aes128gcm', 'aesgcm'].includes(String(contentEncoding || '').toLowerCase())
    ? String(contentEncoding).toLowerCase()
    : 'aes128gcm';

  await pool.execute(
    `INSERT INTO web_push_subscriptions (
      user_id, endpoint, endpoint_hash, p256dh, auth, content_encoding, user_agent,
      is_active, failure_count, last_error, last_used_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP())
    ON DUPLICATE KEY UPDATE
      user_id = VALUES(user_id),
      endpoint = VALUES(endpoint),
      p256dh = VALUES(p256dh),
      auth = VALUES(auth),
      content_encoding = VALUES(content_encoding),
      user_agent = COALESCE(VALUES(user_agent), user_agent),
      is_active = 1,
      failure_count = 0,
      last_error = NULL,
      last_used_at = UTC_TIMESTAMP(),
      updated_at = UTC_TIMESTAMP();`,
    [userId, cleanEndpoint, endpointHash, String(p256dh).trim(), String(auth).trim(), safeEncoding, safeUa]
  );

  const [rows] = await pool.execute(
    `SELECT id, user_id, endpoint, endpoint_hash, content_encoding, user_agent, is_active, last_used_at, created_at
     FROM web_push_subscriptions
     WHERE endpoint_hash = ? AND user_id = ?
     LIMIT 1;`,
    [endpointHash, userId]
  );

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    userId: row.user_id,
    endpointHash: row.endpoint_hash,
    endpointMasked: maskEndpoint(row.endpoint),
    contentEncoding: row.content_encoding,
    userAgent: row.user_agent,
    isActive: Boolean(row.is_active),
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at
  };
};

/**
 * Deactivate browser push subscription(s) owned by `userId`.
 * Never modifies rows belonging to any other user.
 */
const deactivateSubscription = async ({ userId, endpoint = null, subscriptionId = null, all = false }) => {
  if (all) {
    const [res] = await pool.execute(
      `UPDATE web_push_subscriptions
       SET is_active = 0, updated_at = UTC_TIMESTAMP()
       WHERE user_id = ? AND is_active = 1;`,
      [userId]
    );
    return res.affectedRows;
  }

  if (subscriptionId !== null && subscriptionId !== undefined) {
    const [res] = await pool.execute(
      `UPDATE web_push_subscriptions
       SET is_active = 0, updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND user_id = ? AND is_active = 1;`,
      [Number(subscriptionId), userId]
    );
    return res.affectedRows;
  }

  if (endpoint) {
    const endpointHash = hashEndpoint(endpoint);
    const [res] = await pool.execute(
      `UPDATE web_push_subscriptions
       SET is_active = 0, updated_at = UTC_TIMESTAMP()
       WHERE endpoint_hash = ? AND user_id = ? AND is_active = 1;`,
      [endpointHash, userId]
    );
    return res.affectedRows;
  }

  return 0;
};

/**
 * Find safe metadata for a user's subscriptions (zero p256dh/auth secrets returned).
 */
const getSubscriptionsForUserSafe = async (userId) => {
  const [rows] = await pool.execute(
    `SELECT id, endpoint, endpoint_hash, content_encoding, user_agent, is_active, last_used_at, created_at
     FROM web_push_subscriptions
     WHERE user_id = ? AND is_active = 1
     ORDER BY updated_at DESC;`,
    [userId]
  );

  return rows.map((row) => ({
    id: row.id,
    endpointHash: row.endpoint_hash,
    endpointMasked: maskEndpoint(row.endpoint),
    contentEncoding: row.content_encoding,
    userAgent: row.user_agent,
    isActive: Boolean(row.is_active),
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at
  }));
};

const isEndpointSubscribedForUser = async (userId, endpoint) => {
  if (!endpoint) return false;
  const endpointHash = hashEndpoint(endpoint);
  const [rows] = await pool.execute(
    `SELECT id
     FROM web_push_subscriptions
     WHERE user_id = ? AND endpoint_hash = ? AND is_active = 1
     LIMIT 1;`,
    [userId, endpointHash]
  );
  return rows.length > 0;
};

/**
 * Worker-internal query returning active delivery credentials for a user.
 */
const getActiveSubscriptionsForUser = async (userId) => {
  const [rows] = await pool.execute(
    `SELECT id, user_id, endpoint, endpoint_hash, p256dh, auth, content_encoding
     FROM web_push_subscriptions
     WHERE user_id = ? AND is_active = 1
     ORDER BY id ASC;`,
    [userId]
  );
  return rows;
};

const initWebPushDeliveries = async (client, { jobId, subscriptions }) => {
  if (!subscriptions || subscriptions.length === 0) return 0;

  const placeholders = subscriptions.map(() => "(?, ?, 'PENDING', 0, NOW())").join(',');
  const params = [];
  for (const sub of subscriptions) {
    params.push(jobId, sub.id);
  }

  const [result] = await client.execute(
    `INSERT IGNORE INTO notification_web_push_deliveries (
      job_id, subscription_id, status, attempts, created_at
    ) VALUES ${placeholders};`,
    params
  );
  return result.affectedRows;
};

const getPendingWebPushDeliveries = async (client, jobId) => {
  const [rows] = await client.execute(
    `SELECT d.id, d.job_id, d.subscription_id, d.status, d.attempts,
            s.user_id, s.endpoint, s.endpoint_hash, s.p256dh, s.auth, s.content_encoding
     FROM notification_web_push_deliveries d
     INNER JOIN web_push_subscriptions s ON s.id = d.subscription_id
     WHERE d.job_id = ? AND d.status = 'PENDING' AND s.is_active = 1
     ORDER BY d.id ASC;`,
    [jobId]
  );
  return rows;
};

const getWebPushDeliveriesSummary = async (client, jobId) => {
  const [rows] = await client.execute(
    `SELECT
       COUNT(*) AS total,
       SUM(IF(status = 'SENT', 1, 0)) AS sent,
       SUM(IF(status = 'FAILED', 1, 0)) AS failed,
       SUM(IF(status = 'PENDING', 1, 0)) AS pending
     FROM notification_web_push_deliveries
     WHERE job_id = ?;`,
    [jobId]
  );

  const row = rows[0] || {};
  return {
    total: Number(row.total || 0),
    sent: Number(row.sent || 0),
    failed: Number(row.failed || 0),
    pending: Number(row.pending || 0)
  };
};

const updateWebPushDeliveryOutcomeFenced = async ({
  deliveryId,
  jobId,
  workerLeaseToken,
  status,
  error = null
}) => {
  const isSent = status === 'SENT';
  const [result] = await pool.execute(
    `UPDATE notification_web_push_deliveries d
     JOIN notification_jobs j ON j.id = d.job_id
     SET d.status = ?,
         d.sent_at = ${isSent ? 'UTC_TIMESTAMP()' : 'd.sent_at'},
         d.attempts = d.attempts + 1,
         d.last_error = ?
     WHERE d.id = ?
       AND j.id = ?
       AND j.lease_token = ?
       AND j.status = 'PROCESSING'
       AND j.lease_expires_at >= UTC_TIMESTAMP();`,
    [status, error ? String(error).slice(0, 1000) : null, deliveryId, jobId, workerLeaseToken]
  );
  return result.affectedRows === 1;
};

const deactivateSubscriptionFenced = async ({ subscriptionId, jobId, workerLeaseToken, error = null }) => {
  const [result] = await pool.execute(
    `UPDATE web_push_subscriptions s
     JOIN notification_web_push_deliveries d ON d.subscription_id = s.id
     JOIN notification_jobs j ON j.id = d.job_id
     SET s.is_active = 0,
         s.failure_count = s.failure_count + 1,
         s.last_error = ?,
         s.updated_at = UTC_TIMESTAMP()
     WHERE s.id = ?
       AND j.id = ?
       AND j.lease_token = ?
       AND j.status = 'PROCESSING'
       AND j.lease_expires_at >= UTC_TIMESTAMP();`,
    [error ? String(error).slice(0, 500) : 'Expired subscription', subscriptionId, jobId, workerLeaseToken]
  );
  return result.affectedRows >= 1;
};

module.exports = {
  upsertSubscription,
  deactivateSubscription,
  getSubscriptionsForUserSafe,
  isEndpointSubscribedForUser,
  getActiveSubscriptionsForUser,
  initWebPushDeliveries,
  getPendingWebPushDeliveries,
  getWebPushDeliveriesSummary,
  updateWebPushDeliveryOutcomeFenced,
  deactivateSubscriptionFenced
};
