const authService = require('../services/authService');
const { sendSuccess } = require('../utils/response');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const {
  isCookieAuthMode,
  getRefreshTokenCookie,
  setAuthCookies,
  setRefreshAuthCookies,
  ensureCsrfCookie,
  clearAuthCookies
} = require('../utils/authCookie');

/**
 * Shape auth payload for browser cookie mode without leaking refreshToken in JSON.
 * Android / default JSON mode returns result.data verbatim.
 */
const formatCookieAuthPayload = (req, res, payload, { isRefresh = false } = {}) => {
  if (!isCookieAuthMode(req)) {
    return payload;
  }

  const csrfToken = isRefresh
    ? setRefreshAuthCookies(req, res, payload.refreshToken)
    : setAuthCookies(req, res, payload.refreshToken);
  const { refreshToken: _omitted, ...safePayload } = payload;
  return {
    ...safePayload,
    csrfToken
  };
};

/**
 * Issue CSRF token for browser cookie bootstrap
 */
const getCsrfToken = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const csrfToken = ensureCsrfCookie(req, res);
  return sendSuccess(res, 'CSRF token issued.', { csrfToken }, 200);
});

/**
 * Handle user login (Admin / Multi-role)
 */
const login = asyncHandler(async (req, res) => {
  const { mobileNumber, mobile, phone, password, role } = req.body;
  const targetMobile = mobileNumber || mobile || phone;
  const ipAddress = req.ip || req.socket.remoteAddress;
  const userAgent = req.headers['user-agent'];

  const result = await authService.loginUser({
    mobileNumber: targetMobile,
    password,
    role: role || null,
    ipAddress,
    userAgent
  });

  const maskedMobile = targetMobile
    ? `${targetMobile.slice(0, 3)}****${targetMobile.slice(-2)}`
    : 'N/A';
  console.log('\n========================================');
  console.log(`[AUTH LOGIN SUCCESS]`);
  console.log(`User: ${result.data.user?.nameEnglish || result.data.user?.id} (Role: ${result.data.user?.role})`);
  console.log(`Mobile: ${maskedMobile}`);
  console.log(`JWT Token: ${result.data.token ? result.data.token.substring(0, 15) + '...' : 'NONE'}`);
  console.log(`Expires At: ${result.data.expiresAt}`);
  console.log('========================================\n');

  return sendSuccess(
    res,
    result.message,
    formatCookieAuthPayload(req, res, result.data),
    200
  );
});

/**
 * Handle staff login specifically (POST /api/v1/auth/staff-login)
 */
const staffLogin = asyncHandler(async (req, res) => {
  const { mobileNumber, mobile, phone, password } = req.body;
  const targetMobile = mobileNumber || mobile || phone;
  const ipAddress = req.ip || req.socket.remoteAddress;
  const userAgent = req.headers['user-agent'];

  const result = await authService.loginUser({
    mobileNumber: targetMobile,
    password,
    role: 'staff',
    ipAddress,
    userAgent
  });

  const maskedMobile = targetMobile
    ? `${targetMobile.slice(0, 3)}****${targetMobile.slice(-2)}`
    : 'N/A';
  console.log('\n========================================');
  console.log(`[STAFF LOGIN SUCCESS]`);
  console.log(`Staff: ${result.data.user?.nameEnglish} (ID: ${result.data.user?.staffId || result.data.user?.id})`);
  console.log(`Mobile: ${maskedMobile}`);
  console.log(`JWT Token: ${result.data.token ? result.data.token.substring(0, 15) + '...' : 'NONE'}`);
  console.log(`Expires At: ${result.data.expiresAt}`);
  console.log('========================================\n');

  return sendSuccess(
    res,
    result.message,
    formatCookieAuthPayload(req, res, result.data),
    200
  );
});

/**
 * Handle refresh token rotation
 */
const refresh = asyncHandler(async (req, res) => {
  const cookieMode = isCookieAuthMode(req);
  const refreshToken = cookieMode
    ? getRefreshTokenCookie(req) || req.body?.refreshToken
    : req.body?.refreshToken || getRefreshTokenCookie(req);

  if (!refreshToken) {
    throw new ApiError(
      401,
      'Refresh token is missing or expired. Please sign in again.',
      true,
      { refreshToken: 'Refresh token required.' }
    );
  }

  const ipAddress = req.ip || req.socket.remoteAddress;
  const userAgent = req.headers['user-agent'];

  let result;
  try {
    result = await authService.refreshTokens({
      refreshToken,
      ipAddress,
      userAgent
    });
  } catch (err) {
    const status = err?.statusCode;
    if ((cookieMode || getRefreshTokenCookie(req)) && (status === 401 || status === 403)) {
      clearAuthCookies(req, res);
    }
    throw err;
  }

  console.log(`[AUTH REFRESH SUCCESS] Mode: ${cookieMode ? 'cookie' : 'json'}${result.recoveredFromRotation ? ' (recovered)' : ''}`);

  const { recoveredFromRotation: _internalRecoveryFlag, ...clientResult } = result;
  return sendSuccess(
    res,
    'Session token refreshed successfully.',
    formatCookieAuthPayload(req, res, clientResult, { isRefresh: true }),
    200
  );
});

/**
 * Handle user logout
 */
const logout = asyncHandler(async (req, res) => {
  const cookieMode = isCookieAuthMode(req);
  const refreshToken = cookieMode
    ? getRefreshTokenCookie(req) || req.body?.refreshToken
    : req.body?.refreshToken || getRefreshTokenCookie(req);
  const userId = req.user ? req.user.id : null;

  await authService.logoutUser({
    refreshToken,
    userId
  });

  if (cookieMode || getRefreshTokenCookie(req)) {
    clearAuthCookies(req, res);
  }

  return sendSuccess(res, 'Logged out successfully.', null, 200);
});

/**
 * Fetch authenticated user profile
 */
const getMe = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const result = await authService.getCurrentUser(userId);

  return sendSuccess(res, 'User profile fetched successfully.', result, 200);
});

/**
 * Handle user password change
 */
const changePassword = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const { currentPassword, newPassword } = req.body;

  await authService.changePassword({
    userId,
    currentPassword,
    newPassword
  });

  return sendSuccess(
    res,
    'கடவுச்சொல் வெற்றிகரமாக மாற்றப்பட்டது (Password changed successfully).',
    null,
    200
  );
});

module.exports = {
  getCsrfToken,
  login,
  staffLogin,
  refresh,
  logout,
  getMe,
  changePassword
};
