const ApiError = require('../utils/ApiError');
const {
  getAllowedBrowserOrigins,
  normalizeOrigin,
  isCookieAuthMode,
  getRefreshTokenCookie,
  getCsrfCookie,
  safeEqual
} = require('../utils/authCookie');

/**
 * Extract normalized origin from Origin header or fallback Referer header.
 * @param {import('express').Request} req
 * @returns {string}
 */
const extractRequestOrigin = (req) => {
  const originHeader = normalizeOrigin(req.get?.('Origin') ?? req.headers?.origin);
  if (originHeader) return originHeader;

  const refererHeader = req.get?.('Referer') ?? req.headers?.referer;
  if (refererHeader && typeof refererHeader === 'string') {
    try {
      return normalizeOrigin(new URL(refererHeader).origin);
    } catch {
      return '';
    }
  }

  return '';
};

/**
 * Validate Origin (and Sec-Fetch-Site when present) for cookie-mode browser requests.
 * Android requests (no cookie mode header and no refresh cookie) bypass this check.
 * @param {import('express').Request} req
 * @returns {boolean}
 */
const isBrowserCookieRequest = (req) => {
  return isCookieAuthMode(req) || Boolean(getRefreshTokenCookie(req));
};

/**
 * Enforce strict Origin / Sec-Fetch-Site allowlisting on browser cookie auth requests.
 */
const validateCookieOrigin = (req, res, next) => {
  if (!isBrowserCookieRequest(req)) {
    return next();
  }

  const secFetchSite = String(req.get?.('Sec-Fetch-Site') || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return next(
      new ApiError(
        403,
        'Cross-site browser authentication requests are forbidden.',
        true,
        { csrf: 'Cross-site request blocked.' }
      )
    );
  }

  const requestOrigin = extractRequestOrigin(req);
  const allowedOrigins = getAllowedBrowserOrigins();

  // Same-origin GET requests from older browsers may omit Origin/Referer while browsers send Sec-Fetch-Site: same-origin
  if (!requestOrigin && req.method === 'GET' && secFetchSite === 'same-origin') {
    return next();
  }

  if (!requestOrigin || !allowedOrigins.includes(requestOrigin)) {
    return next(
      new ApiError(
        403,
        'Request origin is not permitted for browser cookie authentication.',
        true,
        { origin: 'Untrusted or missing request origin.' }
      )
    );
  }

  return next();
};

/**
 * Enforce multi-layer CSRF defense for cookie-authenticated state-changing auth requests
 * (/refresh and /logout when cookie mode or refresh cookie is active):
 * 1. Validated allowed Origin (or Referer origin) + non-cross-site Sec-Fetch-Site
 * 2. Non-simple CORS-preflighted headers (X-Auth-Mode: cookie + X-CSRF-Token)
 * 3. Constant-time match between X-CSRF-Token header and HttpOnly mj_csrf_token cookie
 */
const validateCookieCsrf = (req, res, next) => {
  if (!isBrowserCookieRequest(req)) {
    return next();
  }

  return validateCookieOrigin(req, res, (originErr) => {
    if (originErr) return next(originErr);

    if (!isCookieAuthMode(req)) {
      return next(
        new ApiError(
          403,
          'Missing required browser auth mode header for cookie operation.',
          true,
          { csrf: 'X-Auth-Mode header is required.' }
        )
      );
    }

    const csrfHeader = String(
      req.get?.('X-CSRF-Token') ?? req.headers?.['x-csrf-token'] ?? ''
    ).trim();
    const csrfCookie = getCsrfCookie(req);

    if (!csrfHeader || !csrfCookie || !safeEqual(csrfHeader, csrfCookie)) {
      return next(
        new ApiError(
          403,
          'Invalid or missing CSRF token.',
          true,
          { csrf: 'CSRF token validation failed.' }
        )
      );
    }

    return next();
  });
};

module.exports = {
  extractRequestOrigin,
  isBrowserCookieRequest,
  validateCookieOrigin,
  validateCookieCsrf
};
