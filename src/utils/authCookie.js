const crypto = require('crypto');

const REFRESH_COOKIE_NAME = 'mj_refresh_token';
const CSRF_COOKIE_NAME = 'mj_csrf_token';
const AUTH_COOKIE_PATH = '/api/v1/auth';
const PRODUCTION_PWA_ORIGIN = 'https://app.mandhragiri.pixelplot.in';
const PRODUCTION_API_ORIGIN = 'https://mandhragiri.pixelplot.in';
const DEFAULT_DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
];

/**
 * Normalize an origin string (scheme + host + optional port, no trailing slash).
 * @param {string | undefined | null} value
 * @returns {string}
 */
const normalizeOrigin = (value) => {
  if (!value || typeof value !== 'string') return '';
  return value.trim().replace(/\/+$/, '');
};

/**
 * Resolve explicit allowed CORS/browser origins without allowing wildcard + credentials.
 * Ensures both production origins (PWA subdomain + API domain) are always permitted.
 * @returns {string[]}
 */
const getAllowedBrowserOrigins = () => {
  const rawCorsOrigin = String(process.env.CORS_ORIGIN || '').trim();
  const configured = rawCorsOrigin && rawCorsOrigin !== '*'
    ? rawCorsOrigin.split(',').map(normalizeOrigin).filter(Boolean)
    : [];

  const origins = new Set(configured);
  origins.add(PRODUCTION_PWA_ORIGIN);
  origins.add(PRODUCTION_API_ORIGIN);

  if (process.env.NODE_ENV !== 'production') {
    for (const devOrigin of DEFAULT_DEV_ORIGINS) {
      origins.add(devOrigin);
    }
  }

  return Array.from(origins);
};

/**
 * Check whether the request explicitly opted into browser cookie authentication mode.
 * Android clients never send X-Auth-Mode and keep the default JSON flow.
 * @param {import('express').Request} req
 * @returns {boolean}
 */
const isCookieAuthMode = (req) => {
  const headerVal = req.get?.('X-Auth-Mode') ?? req.headers?.['x-auth-mode'];
  return String(headerVal || '').trim().toLowerCase() === 'cookie';
};

/**
 * Parse raw Cookie header into a key/value map without external dependencies.
 * @param {import('express').Request} req
 * @returns {Record<string, string>}
 */
const parseCookies = (req) => {
  const header = req.headers?.cookie;
  if (!header || typeof header !== 'string') {
    return {};
  }

  const cookies = {};
  const pairs = header.split(';');
  for (const pair of pairs) {
    const separatorIdx = pair.indexOf('=');
    if (separatorIdx <= 0) continue;
    const name = pair.slice(0, separatorIdx).trim();
    const rawValue = pair.slice(separatorIdx + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }

  return cookies;
};

/**
 * Extract the browser refresh token cookie if present.
 * @param {import('express').Request} req
 * @returns {string | null}
 */
const getRefreshTokenCookie = (req) => {
  const cookies = parseCookies(req);
  const value = cookies[REFRESH_COOKIE_NAME];
  return value && typeof value === 'string' && value.trim() ? value.trim() : null;
};

/**
 * Extract the browser CSRF cookie if present.
 * @param {import('express').Request} req
 * @returns {string | null}
 */
const getCsrfCookie = (req) => {
  const cookies = parseCookies(req);
  const value = cookies[CSRF_COOKIE_NAME];
  return value && typeof value === 'string' && value.trim() ? value.trim() : null;
};

/**
 * Determine whether cookies should carry the Secure attribute.
 * Production and HTTPS connections always set Secure=true; local HTTP dev/test can opt out unless COOKIE_SECURE=true.
 * @param {import('express').Request} req
 * @returns {boolean}
 */
const shouldUseSecureCookie = (req) => {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;

  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(req?.secure) ||
    forwardedProto === 'https'
  );
};

/**
 * Build host-only cookie options scoped strictly to /api/v1/auth.
 * Domain is intentionally omitted so browsers keep the cookie host-only.
 * @param {import('express').Request} req
 * @param {number | undefined} maxAgeMs
 * @returns {import('express').CookieOptions}
 */
const buildAuthCookieOptions = (req, maxAgeMs) => {
  const options = {
    httpOnly: true,
    secure: shouldUseSecureCookie(req),
    sameSite: 'lax',
    path: AUTH_COOKIE_PATH
  };

  if (typeof maxAgeMs === 'number' && Number.isFinite(maxAgeMs) && maxAgeMs > 0) {
    options.maxAge = maxAgeMs;
  }

  return options;
};

/**
 * Compute refresh cookie TTL in milliseconds matching JWT_REFRESH_EXPIRY_DAYS.
 * @returns {number}
 */
const getRefreshCookieMaxAgeMs = () => {
  const days = parseInt(process.env.JWT_REFRESH_EXPIRY_DAYS, 10) || 7;
  return days * 24 * 60 * 60 * 1000;
};

/**
 * Generate a cryptographically random CSRF token value.
 * @returns {string}
 */
const generateCsrfToken = () => crypto.randomBytes(32).toString('hex');

/**
 * Constant-time string comparison for CSRF token validation.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
const safeEqual = (a, b) => {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

/**
 * Set both the rotating HttpOnly refresh token cookie and HttpOnly CSRF cookie.
 * Returns the CSRF token string to include in memory-only JSON payload for X-CSRF-Token headers.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {string} refreshToken
 * @returns {string}
 */
const setAuthCookies = (req, res, refreshToken) => {
  const maxAgeMs = getRefreshCookieMaxAgeMs();
  const csrfToken = generateCsrfToken();

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, buildAuthCookieOptions(req, maxAgeMs));
  res.cookie(CSRF_COOKIE_NAME, csrfToken, buildAuthCookieOptions(req, maxAgeMs));

  return csrfToken;
};

/**
 * Rotate the HttpOnly refresh cookie while preserving an existing valid 64-hex CSRF token
 * across sibling browser tabs (preventing spurious 403 CSRF mismatch across open tabs).
 * Emits both Set-Cookie headers with refreshed Max-Age.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {string} refreshToken
 * @returns {string}
 */
const setRefreshAuthCookies = (req, res, refreshToken) => {
  const maxAgeMs = getRefreshCookieMaxAgeMs();
  const existingCsrf = getCsrfCookie(req);
  const csrfToken =
    existingCsrf && /^[a-f0-9]{64}$/i.test(existingCsrf)
      ? existingCsrf
      : generateCsrfToken();

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, buildAuthCookieOptions(req, maxAgeMs));
  res.cookie(CSRF_COOKIE_NAME, csrfToken, buildAuthCookieOptions(req, maxAgeMs));

  return csrfToken;
};

/**
 * Issue or reuse a CSRF cookie and return its token for browser bootstrap calls.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {string}
 */
const ensureCsrfCookie = (req, res) => {
  const existing = getCsrfCookie(req);
  if (existing && /^[a-f0-9]{64}$/i.test(existing)) {
    return existing;
  }

  const csrfToken = generateCsrfToken();
  res.cookie(
    CSRF_COOKIE_NAME,
    csrfToken,
    buildAuthCookieOptions(req, getRefreshCookieMaxAgeMs())
  );
  return csrfToken;
};

/**
 * Clear both auth cookies using matching path, SameSite, Secure, and host-only attributes.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
const clearAuthCookies = (req, res) => {
  const clearOptions = buildAuthCookieOptions(req);
  res.clearCookie(REFRESH_COOKIE_NAME, clearOptions);
  res.clearCookie(CSRF_COOKIE_NAME, clearOptions);
};

module.exports = {
  REFRESH_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  AUTH_COOKIE_PATH,
  PRODUCTION_PWA_ORIGIN,
  normalizeOrigin,
  getAllowedBrowserOrigins,
  isCookieAuthMode,
  parseCookies,
  getRefreshTokenCookie,
  getCsrfCookie,
  shouldUseSecureCookie,
  buildAuthCookieOptions,
  getRefreshCookieMaxAgeMs,
  generateCsrfToken,
  safeEqual,
  setAuthCookies,
  setRefreshAuthCookies,
  ensureCsrfCookie,
  clearAuthCookies
};
