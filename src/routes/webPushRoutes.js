const express = require('express');
const webPushController = require('../controllers/webPushController');
const { validateSubscribe, validateUnsubscribe } = require('../validators/webPushValidator');
const { authenticate } = require('../middleware/authMiddleware');
const { validateCookieOrigin } = require('../middleware/csrfMiddleware');

const router = express.Router();

router.get(
  '/vapid-public-key',
  authenticate,
  webPushController.getVapidPublicKey
);

router.get(
  '/status',
  authenticate,
  webPushController.getSubscriptionStatus
);

router.post(
  '/subscribe',
  validateCookieOrigin,
  authenticate,
  validateSubscribe,
  webPushController.subscribe
);

router.post(
  '/unsubscribe',
  validateCookieOrigin,
  authenticate,
  validateUnsubscribe,
  webPushController.unsubscribe
);

module.exports = router;
