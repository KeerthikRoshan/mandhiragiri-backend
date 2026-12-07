const crypto = require('crypto');

const DEFAULT_VAPID_SUBJECT = 'mailto:admin@mandhragiri.pixelplot.in';

const getWebPushVapidConfig = () => {
  const publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(process.env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT).trim();

  return {
    configured: Boolean(publicKey && privateKey && subject),
    publicKey: publicKey || null,
    privateKey: privateKey || null,
    subject
  };
};

const getPublicVapidKey = () => {
  const { configured, publicKey } = getWebPushVapidConfig();
  return configured ? publicKey : null;
};

const hashEndpoint = (endpoint) => {
  return crypto
    .createHash('sha256')
    .update(String(endpoint || '').trim())
    .digest('hex');
};

/**
 * Redacts private push subscription tokens/URL segments before logging or returning metadata.
 */
const maskEndpoint = (endpoint) => {
  if (!endpoint || typeof endpoint !== 'string') return '[empty]';
  try {
    const parsed = new URL(endpoint);
    const tail = parsed.pathname.slice(-6);
    return `${parsed.origin}/...${tail}`;
  } catch {
    const h = hashEndpoint(endpoint);
    return `hash:${h.slice(0, 10)}`;
  }
};

module.exports = {
  DEFAULT_VAPID_SUBJECT,
  getWebPushVapidConfig,
  getPublicVapidKey,
  hashEndpoint,
  maskEndpoint
};
