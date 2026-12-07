const crypto = require('crypto');
const { pool } = require('../config/database');

/**
 * Find user by mobile number and optional role
 * @param {string} mobileNumber - 10-digit or full mobile number
 * @param {string|null} role - Optional role filter ('admin' or 'staff')
 * @returns {Promise<Object|null>}
 */
const findUserByMobileAndRole = async (mobileNumber, role = null) => {
  const cleanMobile = String(mobileNumber).replace(/\D/g, '').slice(-10);
  const pattern = `%${cleanMobile}`;
  const normalizedRole = role ? role.toUpperCase() : null;
  const allowedRoles = normalizedRole === 'STAFF'
    ? ['STAFF', 'PRIEST', 'ASSISTANT']
    : normalizedRole === 'ADMIN'
      ? ['SUPER_ADMIN', 'ADMIN']
      : normalizedRole
        ? [normalizedRole]
        : [];
  const roleFilter = allowedRoles.length
    ? `AND r.name IN (${allowedRoles.map(() => '?').join(', ')})`
    : '';
  const fallbackQuery = `
    SELECT 
      u.id,
      r.name AS role,
      CASE WHEN u.mobile LIKE '+%' THEN '' ELSE '+91' END AS country_code,
      u.mobile AS mobile_number,
      u.password_hash,
      u.name AS name_english,
      p.name_tamil AS name_tamil,
      p.title_tamil AS title,
      u.email,
      COALESCE(p.avatar_url, s.avatar_url) AS avatar_url,
      p.address_tamil AS address_tamil,
      LOWER(u.status) AS status
    FROM users u
    INNER JOIN roles r ON r.id = u.role_id
    LEFT JOIN admin_profiles p ON p.user_id = u.id
    LEFT JOIN staff s ON s.user_id = u.id
    WHERE u.mobile LIKE CAST(? AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci ${roleFilter} AND UPPER(u.status) != 'DELETED'
    ORDER BY FIELD(r.name, 'SUPER_ADMIN', 'ADMIN', 'STAFF', 'PRIEST', 'ASSISTANT')
    LIMIT 1;
  `;
  const [rows] = await pool.execute(fallbackQuery, [pattern, ...allowedRoles]);
  return rows.length > 0 ? rows[0] : null;
};

/**
 * Find staff details for a user or phone
 * @param {string} userId
 * @param {string} phone
 * @returns {Promise<Object|null>}
 */
const getStaffProfile = async (userId, phone = null) => {
  const cleanMobile = phone ? String(phone).replace(/\D/g, '').slice(-10) : '';

  if (cleanMobile) {
    const pattern = `%${cleanMobile}`;
    const query = `
      SELECT 
        id,
        user_id,
        staff_id,
        name_english,
        name_tamil,
        staff_role,
        designation,
        phone,
        tradition,
        expertise,
        certification,
        languages_spoken,
        avatar_url,
        status
      FROM staff
      WHERE user_id = ? OR phone LIKE CAST(? AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci
      LIMIT 1;
    `;
    const [rows] = await pool.execute(query, [userId, pattern]);
    return rows.length > 0 ? rows[0] : null;
  }

  const query = `
    SELECT 
      id,
      user_id,
      staff_id,
      name_english,
      name_tamil,
      staff_role,
      designation,
      phone,
      tradition,
      expertise,
      certification,
      languages_spoken,
      avatar_url,
      status
    FROM staff
    WHERE user_id = ?
    LIMIT 1;
  `;
  const [rows] = await pool.execute(query, [userId]);
  return rows.length > 0 ? rows[0] : null;
};

/**
 * Find user by ID
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
const findUserById = async (id) => {
  const query = `
    SELECT 
      u.id,
      r.name AS role,
      CASE WHEN u.mobile LIKE '+%' THEN '' ELSE '+91' END AS country_code,
      u.mobile AS mobile_number,
      u.password_hash,
      u.name AS name_english,
      p.name_tamil AS name_tamil,
      p.title_tamil AS title,
      u.email,
      COALESCE(p.avatar_url, s.avatar_url) AS avatar_url,
      p.address_tamil AS address_tamil,
      LOWER(u.status) AS status
    FROM users u
    INNER JOIN roles r ON r.id = u.role_id
    LEFT JOIN admin_profiles p ON p.user_id = u.id
    LEFT JOIN staff s ON s.user_id = u.id
    WHERE u.id = ? AND UPPER(u.status) != 'DELETED'
    LIMIT 1;
  `;
  const [rows] = await pool.execute(query, [id]);
  return rows.length > 0 ? rows[0] : null;
};

/**
 * Create a new user session with refresh token hash and token family ID
 * @param {Object} sessionData
 * @returns {Promise<number>} Inserted session ID
 */
const createSession = async ({ userId, tokenHash, familyId, ipAddress, userAgent, expiresAt }) => {
  const effectiveFamilyId = familyId || crypto.randomBytes(16).toString('hex');
  const query = `
    INSERT INTO user_sessions (user_id, token_hash, family_id, ip_address, user_agent, expires_at, is_revoked, recovery_count)
    VALUES (?, ?, ?, ?, ?, ?, 0, 0);
  `;
  const [result] = await pool.execute(query, [
    userId,
    tokenHash,
    effectiveFamilyId,
    ipAddress || null,
    userAgent || null,
    expiresAt
  ]);
  return result.insertId;
};

/**
 * Find session by token hash
 * @param {string} tokenHash
 * @returns {Promise<Object|null>}
 */
const findSessionByTokenHash = async (tokenHash) => {
  const query = `
    SELECT 
      id,
      user_id,
      token_hash,
      family_id,
      replaced_by_session_id,
      ip_address,
      user_agent,
      is_revoked,
      recovery_count,
      expires_at,
      rotated_at
    FROM user_sessions
    WHERE token_hash = ?
    LIMIT 1;
  `;
  const [rows] = await pool.execute(query, [tokenHash]);
  return rows.length > 0 ? rows[0] : null;
};

/**
 * Revoke session by ID
 * @param {number|string} sessionId
 * @returns {Promise<void>}
 */
const revokeSessionById = async (sessionId) => {
  const query = `
    UPDATE user_sessions
    SET is_revoked = 1, rotated_at = NULL
    WHERE id = ?;
  `;
  await pool.execute(query, [sessionId]);
};

/**
 * Revoke all sessions belonging to a single token family
 * @param {string} familyId
 * @returns {Promise<void>}
 */
const revokeFamilySessions = async (familyId) => {
  if (!familyId) return;
  const query = `
    UPDATE user_sessions
    SET is_revoked = 1, rotated_at = NULL
    WHERE family_id = ?;
  `;
  await pool.execute(query, [familyId]);
};

/**
 * Revoke session (and its entire token family) by token hash
 * @param {string} tokenHash
 * @returns {Promise<void>}
 */
const revokeSessionByTokenHash = async (tokenHash) => {
  const [rows] = await pool.execute(
    'SELECT id, family_id FROM user_sessions WHERE token_hash = ? LIMIT 1;',
    [tokenHash]
  );
  if (rows.length > 0 && rows[0].family_id) {
    await revokeFamilySessions(rows[0].family_id);
    return;
  }
  const query = `
    UPDATE user_sessions
    SET is_revoked = 1, rotated_at = NULL
    WHERE token_hash = ?;
  `;
  await pool.execute(query, [tokenHash]);
};

/**
 * Revoke all active sessions for a user
 * @param {string} userId
 * @returns {Promise<void>}
 */
const revokeAllUserSessions = async (userId) => {
  const query = `
    UPDATE user_sessions
    SET is_revoked = 1, rotated_at = NULL
    WHERE user_id = ?;
  `;
  await pool.execute(query, [userId]);
};

const USER_BY_ID_SQL = `
  SELECT 
    u.id,
    r.name AS role,
    CASE WHEN u.mobile LIKE '+%' THEN '' ELSE '+91' END AS country_code,
    u.mobile AS mobile_number,
    u.password_hash,
    u.name AS name_english,
    p.name_tamil AS name_tamil,
    p.title_tamil AS title,
    u.email,
    COALESCE(p.avatar_url, s.avatar_url) AS avatar_url,
    p.address_tamil AS address_tamil,
    LOWER(u.status) AS status
  FROM users u
  INNER JOIN roles r ON r.id = u.role_id
  LEFT JOIN admin_profiles p ON p.user_id = u.id
  LEFT JOIN staff s ON s.user_id = u.id
  WHERE u.id = ? AND UPPER(u.status) != 'DELETED'
  LIMIT 1;
`;

const revokeCompromisedScopeInConn = async (conn, presented) => {
  if (presented.family_id) {
    await conn.execute(
      'UPDATE user_sessions SET is_revoked = 1, rotated_at = NULL WHERE family_id = ?;',
      [presented.family_id]
    );
  } else {
    await conn.execute(
      'UPDATE user_sessions SET is_revoked = 1, rotated_at = NULL WHERE user_id = ?;',
      [presented.user_id]
    );
  }
};

/**
 * Atomically validate and rotate a refresh session inside an InnoDB transaction
 * using SELECT ... FOR UPDATE row locking and bounded recovery for lost responses
 * or concurrent tab refreshes within recoveryWindowSeconds.
 *
 * @param {Object} params
 * @returns {Promise<Object>}
 */
const rotateRefreshSession = async ({
  tokenHash,
  newTokenHash,
  ipAddress,
  userAgent,
  newExpiresAt,
  recoveryWindowSeconds = 15,
  maxRecoveryCount = 2
}) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [sessionRows] = await conn.execute(
      `SELECT
        id,
        user_id,
        token_hash,
        family_id,
        replaced_by_session_id,
        is_revoked,
        recovery_count,
        (expires_at <= UTC_TIMESTAMP()) AS is_expired,
        IF(rotated_at IS NULL, NULL, TIMESTAMPDIFF(SECOND, rotated_at, UTC_TIMESTAMP())) AS seconds_since_rotated
      FROM user_sessions
      WHERE token_hash = ?
      LIMIT 1
      FOR UPDATE;`,
      [tokenHash]
    );

    if (sessionRows.length === 0) {
      await conn.rollback();
      return { status: 'NOT_FOUND' };
    }

    const presented = sessionRows[0];
    const [userRows] = await conn.execute(USER_BY_ID_SQL, [presented.user_id]);
    const user = userRows.length > 0 ? userRows[0] : null;

    if (!user || String(user.status || '').toLowerCase() !== 'active') {
      await revokeCompromisedScopeInConn(conn, presented);
      await conn.commit();
      return { status: 'INACTIVE_USER' };
    }

    if (Number(presented.is_expired) === 1) {
      await revokeCompromisedScopeInConn(conn, presented);
      await conn.commit();
      return { status: 'EXPIRED' };
    }

    // Normal active token forward rotation
    if (Number(presented.is_revoked) === 0) {
      const familyId = presented.family_id || crypto.randomBytes(16).toString('hex');
      const [insertRes] = await conn.execute(
        `INSERT INTO user_sessions (user_id, token_hash, family_id, ip_address, user_agent, expires_at, is_revoked, recovery_count)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0);`,
        [user.id, newTokenHash, familyId, ipAddress || null, userAgent || null, newExpiresAt]
      );

      await conn.execute(
        `UPDATE user_sessions
         SET is_revoked = 1,
             family_id = ?,
             replaced_by_session_id = ?,
             rotated_at = UTC_TIMESTAMP()
         WHERE id = ?;`,
        [familyId, insertRes.insertId, presented.id]
      );

      await conn.commit();
      return {
        status: 'ROTATED',
        user,
        recoveryUsed: false,
        familyId,
        sessionId: insertRes.insertId
      };
    }

    // Token already revoked: evaluate bounded rotation-recovery eligibility
    const secSinceRotated = presented.seconds_since_rotated;
    const withinWindow =
      secSinceRotated !== null &&
      secSinceRotated !== undefined &&
      Number(secSinceRotated) >= 0 &&
      Number(secSinceRotated) <= Number(recoveryWindowSeconds);

    if (!withinWindow || !presented.replaced_by_session_id) {
      await revokeCompromisedScopeInConn(conn, presented);
      await conn.commit();
      return { status: 'REUSED' };
    }

    const [childRows] = await conn.execute(
      `SELECT
        id,
        user_id,
        family_id,
        is_revoked,
        recovery_count,
        (expires_at <= UTC_TIMESTAMP()) AS is_expired
      FROM user_sessions
      WHERE id = ?
      LIMIT 1
      FOR UPDATE;`,
      [presented.replaced_by_session_id]
    );

    if (childRows.length === 0) {
      await revokeCompromisedScopeInConn(conn, presented);
      await conn.commit();
      return { status: 'REUSED' };
    }

    const child = childRows[0];
    const nextRecoveryCount = Number(child.recovery_count || 0) + 1;
    const childEligible =
      Number(child.user_id) === Number(presented.user_id) &&
      Number(child.is_revoked) === 0 &&
      Number(child.is_expired) === 0 &&
      Number(child.recovery_count || 0) < Number(maxRecoveryCount);

    if (!childEligible) {
      await revokeCompromisedScopeInConn(conn, presented);
      await conn.commit();
      return { status: 'REUSED' };
    }

    const familyId = child.family_id || presented.family_id || crypto.randomBytes(16).toString('hex');
    const [insertRes] = await conn.execute(
      `INSERT INTO user_sessions (user_id, token_hash, family_id, ip_address, user_agent, expires_at, is_revoked, recovery_count)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?);`,
      [user.id, newTokenHash, familyId, ipAddress || null, userAgent || null, newExpiresAt, nextRecoveryCount]
    );

    await conn.execute(
      `UPDATE user_sessions
       SET is_revoked = 1,
           family_id = ?,
           replaced_by_session_id = ?,
           rotated_at = UTC_TIMESTAMP()
       WHERE id = ?;`,
      [familyId, insertRes.insertId, child.id]
    );

    await conn.commit();
    return {
      status: 'ROTATED',
      user,
      recoveryUsed: true,
      recoveryCount: nextRecoveryCount,
      familyId,
      sessionId: insertRes.insertId
    };
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    conn.release();
  }
};

/**
 * Update user password
 * @param {string} userId
 * @param {string} passwordHash
 * @returns {Promise<void>}
 */
const updatePassword = async (userId, passwordHash) => {
  const query = `
    UPDATE users
    SET password_hash = ?
    WHERE id = ?;
  `;
  await pool.execute(query, [passwordHash, userId]);
};

module.exports = {
  findUserByMobileAndRole,
  getStaffProfile,
  findUserById,
  createSession,
  findSessionByTokenHash,
  revokeSessionById,
  revokeFamilySessions,
  revokeSessionByTokenHash,
  revokeAllUserSessions,
  rotateRefreshSession,
  updatePassword
};
