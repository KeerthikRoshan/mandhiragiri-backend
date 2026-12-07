const webPushModel = require('../models/webPushModel');
const webPushService = require('../services/webPushService');
const { maskEndpoint } = require('../utils/webPushConfig');
const { sendSuccess } = require('../utils/response');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');

/**
 * GET /api/v1/web-push/vapid-public-key
 * Returns ONLY the VAPID public key (never the private key).
 */
const getVapidPublicKey = asyncHandler(async (req, res) => {
  const publicKey = webPushService.getPublicVapidKey();
  return sendSuccess(
    res,
    publicKey ? 'VAPID public key retrieved.' : 'Web Push is not configured on this server.',
    {
      configured: Boolean(publicKey),
      publicKey: publicKey || null
    },
    200
  );
});

/**
 * GET /api/v1/web-push/status
 * Returns masked active subscription metadata strictly for the authenticated user.
 */
const getSubscriptionStatus = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const endpointParam = req.query?.endpoint ? String(req.query.endpoint).trim() : null;

  const subscriptions = await webPushModel.getSubscriptionsForUserSafe(userId);
  const currentSubscribed = endpointParam
    ? await webPushModel.isEndpointSubscribedForUser(userId, endpointParam)
    : subscriptions.length > 0;

  return sendSuccess(
    res,
    'Web Push subscription status retrieved.',
    {
      configured: webPushService.isConfigured(),
      currentSubscribed,
      activeCount: subscriptions.length,
      subscriptions
    },
    200
  );
});

/**
 * POST /api/v1/web-push/subscribe
 * Registers or reactivates a browser PushSubscription for the authenticated user.
 */
const subscribe = asyncHandler(async (req, res) => {
  if (!webPushService.isConfigured()) {
    throw ApiError.serviceUnavailable(
      'Browser Web Push is not configured on this server (missing VAPID keys).'
    );
  }

  const userId = req.user.id;
  const { endpoint, p256dh, auth, contentEncoding } = req.body;
  const userAgent = req.headers['user-agent'] || null;

  const saved = await webPushModel.upsertSubscription({
    userId,
    endpoint,
    p256dh,
    auth,
    contentEncoding,
    userAgent
  });

  console.log(
    `[WEB PUSH SUBSCRIBE] User ${userId} (${req.user.role || 'user'}) subscribed ${maskEndpoint(endpoint)}`
  );

  return sendSuccess(
    res,
    'Browser Web Push subscription registered successfully.',
    {
      subscription: saved
    },
    200
  );
});

/**
 * POST /api/v1/web-push/unsubscribe
 * Deactivates browser PushSubscription(s) strictly owned by req.user.id.
 */
const unsubscribe = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const { endpoint, subscriptionId, all } = req.body || {};

  const deactivatedCount = await webPushModel.deactivateSubscription({
    userId,
    endpoint: endpoint || null,
    subscriptionId: subscriptionId !== undefined ? subscriptionId : null,
    all: all === true
  });

  if (subscriptionId !== undefined && deactivatedCount === 0) {
    throw ApiError.notFound('Subscription not found for the current account.');
  }

  console.log(`[WEB PUSH UNSUBSCRIBE] User ${userId} deactivated ${deactivatedCount} subscription(s)`);

  return sendSuccess(
    res,
    'Browser Web Push subscription removed successfully.',
    {
      unsubscribed: true,
      deactivatedCount
    },
    200
  );
});

module.exports = {
  getVapidPublicKey,
  getSubscriptionStatus,
  subscribe,
  unsubscribe
};
