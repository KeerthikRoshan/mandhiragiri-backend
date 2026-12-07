const { body, validationResult } = require('express-validator');
const { sendError } = require('../utils/response');

const validate = (rules) => async (req, res, next) => {
  for (const rule of rules) {
    await rule.run(req);
  }
  const result = validationResult(req);
  if (result.isEmpty()) return next();

  const errors = {};
  for (const err of result.array()) {
    if (!errors[err.path]) errors[err.path] = err.msg;
  }
  return sendError(res, 'Validation failed for Web Push request.', 400, errors);
};

const isAllowedPushEndpointUrl = (val) => {
  try {
    const parsed = new URL(String(val || '').trim());
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      process.env.NODE_ENV !== 'production'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
};

const normalizeSubscribeBody = (req, res, next) => {
  const b = req.body || {};
  const sub = b.subscription && typeof b.subscription === 'object' ? b.subscription : b;
  const keys = sub.keys && typeof sub.keys === 'object' ? sub.keys : {};

  req.body.endpoint = sub.endpoint ? String(sub.endpoint).trim() : '';
  req.body.p256dh = keys.p256dh ? String(keys.p256dh).trim() : (sub.p256dh ? String(sub.p256dh).trim() : '');
  req.body.auth = keys.auth ? String(keys.auth).trim() : (sub.auth ? String(sub.auth).trim() : '');
  req.body.contentEncoding = b.contentEncoding || sub.contentEncoding || 'aes128gcm';
  next();
};

const validateSubscribe = [
  normalizeSubscribeBody,
  validate([
    body('endpoint')
      .notEmpty()
      .withMessage('Push subscription endpoint is required.')
      .isLength({ max: 1024 })
      .withMessage('Push subscription endpoint exceeds maximum length.')
      .custom((val) => {
        if (!isAllowedPushEndpointUrl(val)) {
          throw new Error('Push subscription endpoint must be a valid HTTPS URL.');
        }
        return true;
      }),
    body('p256dh')
      .notEmpty()
      .withMessage('Push subscription key p256dh is required.')
      .isLength({ max: 255 })
      .withMessage('Invalid p256dh key length.'),
    body('auth')
      .notEmpty()
      .withMessage('Push subscription key auth is required.')
      .isLength({ max: 255 })
      .withMessage('Invalid auth key length.')
  ])
];

const validateUnsubscribe = validate([
  body().custom((val, { req }) => {
    const b = req.body || {};
    if (!b.endpoint && !b.subscriptionId && b.all !== true) {
      throw new Error('Provide endpoint, subscriptionId, or all=true to unsubscribe.');
    }
    return true;
  })
]);

module.exports = {
  validateSubscribe,
  validateUnsubscribe
};
