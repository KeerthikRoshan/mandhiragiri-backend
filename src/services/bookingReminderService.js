const crypto = require('crypto');
const { pool } = require('../config/database');
const notificationModel = require('../models/notificationModel');
const outboxModel = require('../models/outboxModel');

const DEFAULT_REMINDER_SETTINGS = Object.freeze({
  days5: true,
  hours1: true,
  minutes10: true
});

/**
 * Normalize persisted booking reminder_settings into canonical { days5, hours1, minutes10 }.
 * Null, empty, or malformed values fall back cleanly to defaults without altering explicit false flags.
 */
const normalizeReminderSettings = (rawValue) => {
  let parsed = rawValue;
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return { ...DEFAULT_REMINDER_SETTINGS };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch (_) {
      return { ...DEFAULT_REMINDER_SETTINGS };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ...DEFAULT_REMINDER_SETTINGS };
  }

  const days5Disabled =
    parsed.days5 === false ||
    parsed.days5Before === false ||
    (parsed.days5 === undefined && parsed.days5Before === undefined && parsed.hours24 === false);

  return {
    days5: !days5Disabled,
    hours1: parsed.hours1 !== false,
    minutes10: parsed.minutes10 !== false && parsed.mins10 !== false
  };
};

/**
 * Parse a MySQL UTC DATETIME/TIMESTAMP string ('YYYY-MM-DD HH:MM:SS') or Date into UTC ms.
 */
const parseUtcSqlTimestampMs = (value) => {
  if (!value) return NaN;
  if (value instanceof Date) return value.getTime();
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(str)) {
    return Date.parse(`${str.replace(' ', 'T')}Z`);
  }
  return Date.parse(str);
};

/**
 * Compute non-negative reminder processing delay in whole seconds relative to original scheduled_at (UTC).
 */
const calculateReminderDelaySeconds = (scheduledAt, processedAtMs = Date.now()) => {
  const scheduledAtTime = parseUtcSqlTimestampMs(scheduledAt);
  return Number.isFinite(scheduledAtTime)
    ? Math.max(0, Math.round((processedAtMs - scheduledAtTime) / 1000))
    : 0;
};

/**
 * Booking Reminder Service for Mandhiragiri Jothidam (Phase 4)
 * Manages 24-hour and 1-hour automated booking reminders, schedule versioning,
 * authoritative in-transaction re-reads, stale reminder invalidation,
 * confirmed recipient resolution (All active Admins + assigned Priest/Staff; Never customers),
 * and durable transactional handoff to notification_outbox.
 */

/**
 * Parse booking date_key and start_time into a JavaScript Date object
 *
 * @param {string|Date} dateKey - 'YYYY-MM-DD'
 * @param {string} startTime - 'HH:MM:SS' or 'HH:MM'
 * @returns {Date}
 */
const parseBookingStartDateTime = (dateKey, startTime) => {
  const dateStr = dateKey instanceof Date
    ? dateKey.toISOString().slice(0, 10)
    : String(dateKey).slice(0, 10);

  const timeStr = String(startTime || '00:00:00').trim();
  const parts = timeStr.split(':');
  const pad = (n) => String(n || '00').padStart(2, '0');
  const h = pad(parts[0]);
  const m = pad(parts[1]);
  const s = pad(parts[2] || '00');

  // Booking schedules are specified in Asia/Kolkata wall-clock time (+05:30)
  const istIso = `${dateStr}T${h}:${m}:${s}+05:30`;
  const parsed = new Date(istIso);
  if (isNaN(parsed.getTime())) {
    throw new Error(`Invalid booking date/time: ${dateKey} ${startTime}`);
  }
  return parsed;
};

/**
 * Format a Date object to MySQL UTC DATETIME string: 'YYYY-MM-DD HH:MM:SS'
 *
 * @param {Date} date
 * @returns {string}
 */
const toSqlDateTime = (date) => {
  if (!(date instanceof Date) || isNaN(date.getTime())) {
    throw new Error('Invalid Date passed to toSqlDateTime');
  }
  // Database connection runs with SET time_zone = '+00:00'.
  // Format as UTC SQL DATETIME string: 'YYYY-MM-DD HH:MM:SS'
  return date.toISOString().slice(0, 19).replace('T', ' ');
};

/**
 * Calculate 5D, 4D, 3D, 2D, 1D, 1H, and 10M reminder scheduled timestamps and eligibility
 *
 * @param {Object} params
 * @param {string|Date} params.dateKey
 * @param {string} params.startTime
 * @param {Date} [params.now=new Date()]
 * @returns {{
 *   eventStart: Date,
 *   scheduledAt5d: Date,
 *   scheduledAt4d: Date,
 *   scheduledAt3d: Date,
 *   scheduledAt2d: Date,
 *   scheduledAt1d: Date,
 *   scheduledAt1h: Date,
 *   scheduledAt10m: Date,
 *   shouldSchedule5d: boolean,
 *   shouldSchedule4d: boolean,
 *   shouldSchedule3d: boolean,
 *   shouldSchedule2d: boolean,
 *   shouldSchedule1d: boolean,
 *   shouldSchedule1h: boolean,
 *   shouldSchedule10m: boolean
 * }}
 */
const calculateReminderSchedule = ({ dateKey, startTime, now = new Date() }) => {
  const eventStart = parseBookingStartDateTime(dateKey, startTime);
  const nowMs = now.getTime();

  // 5 rolling daily reminders at the corresponding booking time (5, 4, 3, 2, 1 days prior)
  const scheduledAt5d = new Date(eventStart.getTime() - 5 * 24 * 60 * 60 * 1000);
  const scheduledAt4d = new Date(eventStart.getTime() - 4 * 24 * 60 * 60 * 1000);
  const scheduledAt3d = new Date(eventStart.getTime() - 3 * 24 * 60 * 60 * 1000);
  const scheduledAt2d = new Date(eventStart.getTime() - 2 * 24 * 60 * 60 * 1000);
  const scheduledAt1d = new Date(eventStart.getTime() - 1 * 24 * 60 * 60 * 1000);

  // 1 hour before
  const scheduledAt1h = new Date(eventStart.getTime() - 1 * 60 * 60 * 1000);

  // 10 minutes before (special alarm alert)
  const scheduledAt10m = new Date(eventStart.getTime() - 10 * 60 * 1000);

  return {
    eventStart,
    scheduledAt5d,
    scheduledAt4d,
    scheduledAt3d,
    scheduledAt2d,
    scheduledAt1d,
    scheduledAt1h,
    scheduledAt10m,
    shouldSchedule5d: scheduledAt5d.getTime() > nowMs,
    shouldSchedule4d: scheduledAt4d.getTime() > nowMs,
    shouldSchedule3d: scheduledAt3d.getTime() > nowMs,
    shouldSchedule2d: scheduledAt2d.getTime() > nowMs,
    shouldSchedule1d: scheduledAt1d.getTime() > nowMs,
    shouldSchedule1h: scheduledAt1h.getTime() > nowMs,
    shouldSchedule10m: scheduledAt10m.getTime() > nowMs
  };
};

/**
 * Schedule 5D..1D rolling daily reminders, 1H, and 10M reminder jobs in notification_jobs
 * Idempotent: keyed by bookingId, scheduleVersion, and reminder offset.
 *
 * @param {import('mysql2/promise').Connection|import('mysql2/promise').Pool} client
 * @param {Object} params
 * @param {number|string} params.bookingId
 * @param {string|Date} params.dateKey
 * @param {string} params.startTime
 * @param {number} [params.scheduleVersion=1]
 * @param {number} [params.placeholderUserId=1] - Valid user ID satisfying recipient_user_id FK
 * @param {Object|string} [params.reminderSettings] - { days5, hours1, minutes10 }
 * @param {Object|string} [params.reminders] - Alternate alias for reminderSettings
 * @param {Date} [params.now=new Date()]
 * @returns {Promise<Array<Object>>} Scheduled jobs summary
 */
const scheduleBookingReminders = async (client, {
  bookingId,
  dateKey,
  startTime,
  scheduleVersion = 1,
  placeholderUserId = 1,
  reminderSettings = null,
  reminders = null,
  now = new Date()
}) => {
  const schedule = calculateReminderSchedule({ dateKey, startTime, now });
  const scheduledJobs = [];

  // Normalize reminderSettings cleanly from object or JSON string
  const {
    days5: days5Enabled,
    hours1: hours1Enabled,
    minutes10: minutes10Enabled
  } = normalizeReminderSettings(reminderSettings || reminders);

  // 1. Schedule 5 rolling daily reminders (5, 4, 3, 2, 1 days before)
  const dailyReminders = [
    { offset: '5D', type: 'BOOKING_5D_REMINDER', date: schedule.scheduledAt5d, should: schedule.shouldSchedule5d },
    { offset: '4D', type: 'BOOKING_4D_REMINDER', date: schedule.scheduledAt4d, should: schedule.shouldSchedule4d },
    { offset: '3D', type: 'BOOKING_3D_REMINDER', date: schedule.scheduledAt3d, should: schedule.shouldSchedule3d },
    { offset: '2D', type: 'BOOKING_2D_REMINDER', date: schedule.scheduledAt2d, should: schedule.shouldSchedule2d },
    { offset: '1D', type: 'BOOKING_1D_REMINDER', date: schedule.scheduledAt1d, should: schedule.shouldSchedule1d },
  ];

  if (days5Enabled) {
    for (const item of dailyReminders) {
      if (item.should) {
        const idempotencyKey = `booking_${bookingId}_version_${scheduleVersion}_${item.offset}`;
        const sqlTime = toSqlDateTime(item.date);

        await client.execute(
          `INSERT INTO notification_jobs (
            job_type, notification_id, recipient_user_id, entity_type, entity_id,
            schedule_version, scheduled_at, status, attempts, idempotency_key, created_at
          ) VALUES (
            ?, NULL, ?, 'booking', ?,
            ?, ?, 'PENDING', 0, ?, NOW()
          ) ON DUPLICATE KEY UPDATE
            scheduled_at = IF(status = 'PENDING', VALUES(scheduled_at), scheduled_at),
            status = status;`,
          [item.type, placeholderUserId, String(bookingId), scheduleVersion, sqlTime, idempotencyKey]
        );

        scheduledJobs.push({ jobType: item.type, scheduledAt: sqlTime, idempotencyKey });
      }
    }
  }

  // 2. Schedule 1H Reminder if event start is more than 1 hour in the future
  if (hours1Enabled && schedule.shouldSchedule1h) {
    const key1h = `booking_${bookingId}_version_${scheduleVersion}_1H`;
    const sql1h = toSqlDateTime(schedule.scheduledAt1h);

    await client.execute(
      `INSERT INTO notification_jobs (
        job_type, notification_id, recipient_user_id, entity_type, entity_id,
        schedule_version, scheduled_at, status, attempts, idempotency_key, created_at
      ) VALUES (
        'BOOKING_1H_REMINDER', NULL, ?, 'booking', ?,
        ?, ?, 'PENDING', 0, ?, NOW()
      ) ON DUPLICATE KEY UPDATE
        scheduled_at = IF(status = 'PENDING', VALUES(scheduled_at), scheduled_at),
        status = status;`,
      [placeholderUserId, String(bookingId), scheduleVersion, sql1h, key1h]
    );

    scheduledJobs.push({ jobType: 'BOOKING_1H_REMINDER', scheduledAt: sql1h, idempotencyKey: key1h });
  }

  // 3. Schedule 10M Reminder if event start is more than 10 minutes in the future
  if (minutes10Enabled && schedule.shouldSchedule10m) {
    const key10m = `booking_${bookingId}_version_${scheduleVersion}_10M`;
    const sql10m = toSqlDateTime(schedule.scheduledAt10m);

    await client.execute(
      `INSERT INTO notification_jobs (
        job_type, notification_id, recipient_user_id, entity_type, entity_id,
        schedule_version, scheduled_at, status, attempts, idempotency_key, created_at
      ) VALUES (
        'BOOKING_10M_REMINDER', NULL, ?, 'booking', ?,
        ?, ?, 'PENDING', 0, ?, NOW()
      ) ON DUPLICATE KEY UPDATE
        scheduled_at = IF(status = 'PENDING', VALUES(scheduled_at), scheduled_at),
        status = status;`,
      [placeholderUserId, String(bookingId), scheduleVersion, sql10m, key10m]
    );

    scheduledJobs.push({ jobType: 'BOOKING_10M_REMINDER', scheduledAt: sql10m, idempotencyKey: key10m });
  }

  return scheduledJobs;
};

/**
 * Cancel pending reminder jobs for a specific booking (e.g. on rescheduling or cancellation)
 *
 * @param {import('mysql2/promise').Connection|import('mysql2/promise').Pool} client
 * @param {Object} params
 * @param {number|string} params.bookingId
 * @param {string} [params.reason='Booking cancelled or rescheduled']
 * @returns {Promise<number>} Number of cancelled jobs
 */
const cancelBookingReminders = async (client, { bookingId, reason = 'Booking cancelled or rescheduled' }) => {
  const [result] = await client.execute(
    `UPDATE notification_jobs
     SET status = 'CANCELLED',
         last_error = ?,
         updated_at = NOW()
     WHERE entity_type = 'booking'
       AND entity_id = ?
       AND job_type IN (
         'BOOKING_5D_REMINDER', 'BOOKING_4D_REMINDER', 'BOOKING_3D_REMINDER',
         'BOOKING_2D_REMINDER', 'BOOKING_1D_REMINDER', 'BOOKING_1H_REMINDER',
         'BOOKING_10M_REMINDER', 'BOOKING_24H_REMINDER', 'BOOKING_5M_REMINDER'
       )
       AND status = 'PENDING';`,
    [reason, String(bookingId)]
  );
  return result.affectedRows;
};

/**
 * Claim a batch of eligible reminder jobs atomically with a worker lease token
 *
 * @param {Object} options
 * @param {string} options.workerLeaseToken
 * @param {number} [options.batchSize=10]
 * @returns {Promise<Array<Object>>}
 */
const claimReminderJobsBatch = async ({ workerLeaseToken, batchSize = 10 }) => {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [candidates] = await connection.execute(
      `SELECT id FROM notification_jobs
       WHERE job_type IN (
         'BOOKING_5D_REMINDER', 'BOOKING_4D_REMINDER', 'BOOKING_3D_REMINDER',
         'BOOKING_2D_REMINDER', 'BOOKING_1D_REMINDER', 'BOOKING_1H_REMINDER',
         'BOOKING_10M_REMINDER', 'BOOKING_5M_REMINDER'
       )
         AND (
           (status = 'PENDING' AND scheduled_at <= NOW())
           OR (status = 'PROCESSING' AND lease_expires_at < NOW())
         )
         AND attempts < 3
       ORDER BY id ASC
       LIMIT ?
       FOR UPDATE;`,
      [String(batchSize)]
    );

    if (candidates.length === 0) {
      await connection.commit();
      return [];
    }

    const candidateIds = candidates.map((c) => c.id);
    const placeholders = candidateIds.map(() => '?').join(',');

    await connection.execute(
      `UPDATE notification_jobs
       SET status = 'PROCESSING',
           lease_token = ?,
           lease_expires_at = NOW() + INTERVAL 5 MINUTE,
           attempts = attempts + 1,
           updated_at = NOW()
       WHERE id IN (${placeholders});`,
      [workerLeaseToken, ...candidateIds]
    );

    const [claimedJobs] = await connection.execute(
      `SELECT id, job_type, entity_type, entity_id, schedule_version, recipient_user_id,
              attempts, status, lease_token, lease_expires_at, scheduled_at, idempotency_key
       FROM notification_jobs
       WHERE id IN (${placeholders}) AND lease_token = ?;`,
      [...candidateIds, workerLeaseToken]
    );

    await connection.commit();
    return claimedJobs;
  } catch (err) {
    try { await connection.rollback(); } catch (_) {}
    throw err;
  } finally {
    connection.release();
  }
};

/**
 * Resolve eligible recipients for a booking reminder following confirmed business rules:
 * - Every active Administrator receives all booking reminders.
 * - The specific assigned Priest or Assistant receives the reminder.
 * - Customers are NEVER recipients.
 *
 * @param {Object} booking
 * @param {string|number|null} [booking.priest_id]
 * @returns {Promise<Array<number>>} Array of recipient user IDs
 */
const resolveReminderRecipients = async (booking) => {
  const recipientSet = new Set();

  // 1. All active administrators
  const adminIds = await notificationModel.resolveActiveAdminUserIds();
  adminIds.forEach((id) => recipientSet.add(Number(id)));

  // 2. Assigned Priest or Assistant if assigned
  const priestIdentifier = booking ? (booking.priest_id || booking.priestId) : null;
  if (priestIdentifier) {
    const assignedUserId = await notificationModel.resolveBookingAssignedStaffUserId(priestIdentifier);
    if (assignedUserId) {
      recipientSet.add(Number(assignedUserId));
    }
  }

  // Safety fallback: if no admins returned, ensure Super Admin (1) receives it
  if (recipientSet.size === 0) {
    recipientSet.add(1);
  }

  return Array.from(recipientSet);
};

/**
 * Process a single claimed reminder job:
 * 1. Authoritative in-transaction re-read of the live booking record.
 * 2. Validate schedule_version match, is_deleted = 0, and non-cancelled/completed status.
 * 3. Invalidate/Cancel stale reminder jobs without creating outbox records.
 * 4. Resolve confirmed recipients (Admins + assigned Priest; Never customers).
 * 5. Atomically insert canonical outbox event and complete the reminder job.
 *
 * @param {Object} job - Claimed notification_jobs record
 * @param {Object} options
 * @param {string} options.workerLeaseToken
 * @returns {Promise<{ status: string, outboxEventKey?: string, recipientCount?: number, reason?: string }>}
 */
const processSingleReminderJob = async (job, { workerLeaseToken }) => {
  if (!job || !job.entity_id) {
    return { status: 'CANCELLED', reason: 'Invalid or missing job record' };
  }

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. In-transaction authoritative re-read of live booking record
    const [bookingRows] = await conn.execute(
      `SELECT id, booking_number, title, date_key, start_time, time_slot,
              priest_id, priest_name, schedule_version, status, is_deleted
       FROM bookings
       WHERE id = ?
       LOCK IN SHARE MODE;`,
      [job.entity_id]
    );

    const liveBooking = bookingRows[0];
    let isPastEvent = false;
    try {
      const eventStart = parseBookingStartDateTime(liveBooking.date_key, liveBooking.start_time);
      isPastEvent = Date.now() > eventStart.getTime();
    } catch (_) {}

    // 2. Stale version, inactive booking, or missed reminder (booking event already started)
    if (
      bookingRows.length === 0 ||
      liveBooking.is_deleted === 1 ||
      liveBooking.status === 'cancelled' ||
      liveBooking.status === 'completed' ||
      liveBooking.schedule_version !== job.schedule_version ||
      isPastEvent
    ) {
      let cancelReason = 'Stale reminder schedule_version';
      if (bookingRows.length === 0) cancelReason = 'Booking not found';
      else if (liveBooking.is_deleted === 1) cancelReason = 'Booking deleted';
      else if (liveBooking.status === 'cancelled') cancelReason = 'Booking cancelled';
      else if (liveBooking.status === 'completed') cancelReason = 'Booking already completed';
      else if (isPastEvent) cancelReason = 'Booking event start time has already passed';

      // Fenced cancellation of stale reminder job
      await conn.execute(
        `UPDATE notification_jobs
         SET status = 'CANCELLED',
             lease_token = NULL,
             lease_expires_at = NULL,
             last_error = ?
         WHERE id = ? 
           AND lease_token = ? 
           AND status = 'PROCESSING' 
           AND lease_expires_at >= NOW();`,
        [cancelReason, job.id, workerLeaseToken]
      );

      await conn.commit();
      return { status: 'CANCELLED', reason: cancelReason };
    }

    // 3. Resolve confirmed recipients: All active Admins + assigned Priest/Assistant (Never customers)
    const recipientUserIds = await resolveReminderRecipients(liveBooking);

    // 4. Construct canonical outbox event key & payload
    // Exactly ONE canonical reminder event per booking, schedule version, and reminder type
    const outboxEventKey = `outbox_${job.job_type.toLowerCase()}_b${liveBooking.id}_v${liveBooking.schedule_version}`;
    const reminderPriority = (job.job_type === 'BOOKING_10M_REMINDER' || job.job_type === 'BOOKING_5M_REMINDER')
      ? 'urgent'
      : (job.job_type === 'BOOKING_1H_REMINDER' ? 'urgent' : 'high');

    const payload = {
      bookingId: liveBooking.id,
      bookingNumber: liveBooking.booking_number,
      title: liveBooking.title,
      dateKey: liveBooking.date_key,
      startTime: liveBooking.start_time,
      timeSlot: liveBooking.time_slot,
      priestId: liveBooking.priest_id,
      priestName: liveBooking.priest_name,
      scheduleVersion: liveBooking.schedule_version,
      reminderType: job.job_type,
      recipientUserIds,
      priority: reminderPriority
    };

    // Log structured scheduler processing metrics
    const actualProcessTime = Date.now();
    const delaySeconds = calculateReminderDelaySeconds(job.scheduled_at, actualProcessTime);
    console.log(JSON.stringify({
      event: 'REMINDER_JOB_PROCESSED',
      schedulerExecutionId: workerLeaseToken,
      reminderType: job.job_type,
      bookingId: liveBooking.id,
      scheduleVersion: liveBooking.schedule_version,
      scheduledAt: job.scheduled_at,
      processedAt: new Date(actualProcessTime).toISOString(),
      delaySeconds,
      recipientCount: recipientUserIds.length
    }));

    // 5. Insert canonical event into notification_outbox atomically
    await conn.execute(
      `INSERT INTO notification_outbox (
        event_type, entity_type, entity_id, event_key, payload, status, created_at
      ) VALUES (?, 'booking', ?, ?, ?, 'PENDING', NOW())
      ON DUPLICATE KEY UPDATE status = status;`,
      [job.job_type, String(liveBooking.id), outboxEventKey, JSON.stringify(payload)]
    );

    // 6. Fenced completion of parent reminder job
    const [completeRes] = await conn.execute(
      `UPDATE notification_jobs
       SET status = 'COMPLETED',
           lease_token = NULL,
           lease_expires_at = NULL,
           processed_at = NOW(),
           last_error = NULL
       WHERE id = ? 
         AND lease_token = ? 
         AND status = 'PROCESSING' 
         AND lease_expires_at >= NOW();`,
      [job.id, workerLeaseToken]
    );

    if (completeRes.affectedRows !== 1) {
      throw new Error('Fencing violation: reminder job lease expired or reclaimed by another worker');
    }

    await conn.commit();
    return {
      status: 'COMPLETED',
      outboxEventKey,
      recipientCount: recipientUserIds.length
    };
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    throw err;
  } finally {
    conn.release();
  }
};

/**
 * Process a reminder outbox event and handoff to downstream notifications,
 * recipient records, and PUSH_DELIVERY jobs within a single database transaction.
 *
 * @param {Object} outboxEvent - Claimed notification_outbox record
 * @param {Object} options
 * @param {string} options.workerLeaseToken
 * @returns {Promise<{ notificationId: number, recipientCount: number, pushJobCount: number }>}
 */
const handoffReminderOutboxEvent = async (outboxEvent, { workerLeaseToken }) => {
  const payload = typeof outboxEvent.payload === 'string'
    ? JSON.parse(outboxEvent.payload)
    : (outboxEvent.payload || {});

  const is5d = outboxEvent.event_type === 'BOOKING_5D_REMINDER';
  const is4d = outboxEvent.event_type === 'BOOKING_4D_REMINDER';
  const is3d = outboxEvent.event_type === 'BOOKING_3D_REMINDER';
  const is2d = outboxEvent.event_type === 'BOOKING_2D_REMINDER';
  const is1d = outboxEvent.event_type === 'BOOKING_1D_REMINDER';
  const is1h = outboxEvent.event_type === 'BOOKING_1H_REMINDER';
  const is10m = outboxEvent.event_type === 'BOOKING_10M_REMINDER';
  const is5m = outboxEvent.event_type === 'BOOKING_5M_REMINDER';

  let titleEn = 'Booking Reminder';
  let bodyEn = '';
  let titleTa = 'முன்பதிவு நினைவூட்டல்';
  let bodyTa = '';

  if (is10m) {
    titleEn = 'Pooja Starting in 10 Minutes';
    bodyEn = `Booking #${payload.bookingNumber || payload.bookingId} (${payload.title || 'Event'}) begins in 10 minutes at ${payload.timeSlot || payload.startTime}. Please be prepared.`;
    titleTa = '10 நிமிடங்களில் பூஜை தொடங்குகிறது';
    bodyTa = `முன்பதிவு #${payload.bookingNumber || payload.bookingId} (${payload.title || 'நிகழ்வு'}) இன்னும் 10 நிமிடங்களில் ${payload.timeSlot || payload.startTime} மணிக்கு தொடங்க உள்ளது. தயாராக இருக்கவும்.`;
  } else if (is5m) {
    titleEn = 'Pooja Starting in 5 Minutes';
    bodyEn = `Booking #${payload.bookingNumber || payload.bookingId} (${payload.title || 'Event'}) begins in 5 minutes at ${payload.timeSlot || payload.startTime}. Please be prepared.`;
    titleTa = '5 நிமிடங்களில் பூஜை தொடங்குகிறது';
    bodyTa = `முன்பதிவு #${payload.bookingNumber || payload.bookingId} (${payload.title || 'நிகழ்வு'}) இன்னும் 5 நிமிடங்களில் ${payload.timeSlot || payload.startTime} மணிக்கு தொடங்க உள்ளது. தயாராக இருக்கவும்.`;
  } else if (is1h) {
    titleEn = 'Booking Reminder (1 Hour)';
    bodyEn = `Booking #${payload.bookingNumber || payload.bookingId} (${payload.title || 'Event'}) begins in 1 hour at ${payload.timeSlot || payload.startTime}.`;
    titleTa = 'முன்பதிவு நினைவூட்டல் (1 மணி நேரம்)';
    bodyTa = `முன்பதிவு #${payload.bookingNumber || payload.bookingId} (${payload.title || 'நிகழ்வு'}) இன்னும் 1 மணி நேரத்தில் ${payload.timeSlot || payload.startTime} மணிக்கு தொடங்க உள்ளது.`;
  } else if (is1d) {
    titleEn = 'Booking Reminder (Tomorrow)';
    bodyEn = `Booking #${payload.bookingNumber || payload.bookingId} (${payload.title || 'Event'}) is scheduled for tomorrow (${payload.dateKey}) at ${payload.timeSlot || payload.startTime}.`;
    titleTa = 'முன்பதிவு நினைவூட்டல் (நாளை)';
    bodyTa = `முன்பதிவு #${payload.bookingNumber || payload.bookingId} (${payload.title || 'நிகழ்வு'}) நாளை (${payload.dateKey}) ${payload.timeSlot || payload.startTime} மணிக்கு தொடங்க உள்ளது.`;
  } else if (is2d) {
    titleEn = 'Booking Reminder (2 Days Before)';
    bodyEn = `Booking #${payload.bookingNumber || payload.bookingId} (${payload.title || 'Event'}) is scheduled for ${payload.dateKey} at ${payload.timeSlot || payload.startTime}. (2 days remaining)`;
    titleTa = 'முன்பதிவு நினைவூட்டல் (2 நாட்களுக்கு முன்)';
    bodyTa = `முன்பதிவு #${payload.bookingNumber || payload.bookingId} (${payload.title || 'நிகழ்வு'}) இன்னும் 2 நாட்களில் (${payload.dateKey}) ${payload.timeSlot || payload.startTime} மணிக்கு நடைபெற உள்ளது.`;
  } else if (is3d) {
    titleEn = 'Booking Reminder (3 Days Before)';
    bodyEn = `Booking #${payload.bookingNumber || payload.bookingId} (${payload.title || 'Event'}) is scheduled for ${payload.dateKey} at ${payload.timeSlot || payload.startTime}. (3 days remaining)`;
    titleTa = 'முன்பதிவு நினைவூட்டல் (3 நாட்களுக்கு முன்)';
    bodyTa = `முன்பதிவு #${payload.bookingNumber || payload.bookingId} (${payload.title || 'நிகழ்வு'}) இன்னும் 3 நாட்களில் (${payload.dateKey}) ${payload.timeSlot || payload.startTime} மணிக்கு நடைபெற உள்ளது.`;
  } else if (is4d) {
    titleEn = 'Booking Reminder (4 Days Before)';
    bodyEn = `Booking #${payload.bookingNumber || payload.bookingId} (${payload.title || 'Event'}) is scheduled for ${payload.dateKey} at ${payload.timeSlot || payload.startTime}. (4 days remaining)`;
    titleTa = 'முன்பதிவு நினைவூட்டல் (4 நாட்களுக்கு முன்)';
    bodyTa = `முன்பதிவு #${payload.bookingNumber || payload.bookingId} (${payload.title || 'நிகழ்வு'}) இன்னும் 4 நாட்களில் (${payload.dateKey}) ${payload.timeSlot || payload.startTime} மணிக்கு நடைபெற உள்ளது.`;
  } else if (is5d) {
    titleEn = 'Booking Reminder (5 Days Before)';
    bodyEn = `Booking #${payload.bookingNumber || payload.bookingId} (${payload.title || 'Event'}) is scheduled for ${payload.dateKey} at ${payload.timeSlot || payload.startTime}. (5 days remaining)`;
    titleTa = 'முன்பதிவு நினைவூட்டல் (5 நாட்களுக்கு முன்)';
    bodyTa = `முன்பதிவு #${payload.bookingNumber || payload.bookingId} (${payload.title || 'நிகழ்வு'}) இன்னும் 5 நாட்களில் (${payload.dateKey}) ${payload.timeSlot || payload.startTime} மணிக்கு நடைபெற உள்ளது.`;
  }

  const recipientUserIds = Array.isArray(payload.recipientUserIds) && payload.recipientUserIds.length > 0
    ? payload.recipientUserIds
    : [1];

  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1. Recover or insert canonical notification record
    let notificationId;
    const [existingNotif] = await conn.execute(
      'SELECT id FROM notifications WHERE idempotency_key = ? LIMIT 1;',
      [outboxEvent.event_key]
    );

    if (existingNotif.length > 0) {
      notificationId = existingNotif[0].id;
    } else {
      const [notifRes] = await conn.execute(
        `INSERT INTO notifications (
          event_type, idempotency_key, title_en, body_en, title_ta, body_ta,
          entity_type, entity_id, data, priority, created_by, created_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          'booking', ?, ?, 'high', 1, NOW()
        );`,
        [
          outboxEvent.event_type,
          outboxEvent.event_key,
          titleEn,
          bodyEn,
          titleTa,
          bodyTa,
          String(payload.bookingId || outboxEvent.entity_id),
          JSON.stringify(payload)
        ]
      );
      notificationId = notifRes.insertId;
    }

    let recipientCount = 0;
    let pushJobCount = 0;

    // Filter recipientUserIds to ensure all recipients actually exist and are ACTIVE in users table
    const candidateIds = recipientUserIds.map(Number).filter((id) => id > 0);
    let activeRecipientIds = [];

    if (candidateIds.length > 0) {
      const uPlaceholders = candidateIds.map(() => '?').join(',');
      const [validUsers] = await conn.execute(
        `SELECT id FROM users WHERE id IN (${uPlaceholders}) AND status = 'ACTIVE';`,
        candidateIds
      );
      activeRecipientIds = validUsers.map((u) => u.id);
    }

    if (activeRecipientIds.length === 0) {
      const fallbackAdmins = await notificationModel.resolveActiveAdminUserIds();
      if (fallbackAdmins.length > 0) {
        activeRecipientIds = fallbackAdmins;
      }
    }

    // 2. Insert recipient records and PUSH_DELIVERY jobs for each eligible recipient
    for (const userId of activeRecipientIds) {
      await conn.execute(
        `INSERT INTO notification_recipients (
          notification_id, user_id, delivery_status, in_app_visible, created_at
        ) VALUES (?, ?, 'PENDING', 1, NOW())
        ON DUPLICATE KEY UPDATE in_app_visible = 1;`,
        [notificationId, userId]
      );
      recipientCount++;

      const pushJobKey = `push_${notificationId}_u${userId}`;
      await conn.execute(
        `INSERT INTO notification_jobs (
          job_type, notification_id, recipient_user_id, entity_type, entity_id,
          schedule_version, scheduled_at, status, attempts, idempotency_key, created_at
        ) VALUES (
          'PUSH_DELIVERY', ?, ?, 'booking', ?,
          ?, NOW(), 'PENDING', 0, ?, NOW()
        ) ON DUPLICATE KEY UPDATE status = status;`,
        [
          notificationId,
          userId,
          String(payload.bookingId || outboxEvent.entity_id),
          payload.scheduleVersion || 1,
          pushJobKey
        ]
      );
      pushJobCount++;
    }

    // 3. Fenced completion of outbox event
    const [completeRes] = await conn.execute(
      `UPDATE notification_outbox
       SET status = 'COMPLETED',
           lease_token = NULL,
           lease_expires_at = NULL,
           processed_at = NOW(),
           last_error = NULL
       WHERE id = ? 
         AND lease_token = ? 
         AND status = 'PROCESSING'
         AND lease_expires_at >= NOW();`,
      [outboxEvent.id, workerLeaseToken]
    );

    if (completeRes.affectedRows !== 1) {
      throw new Error('Fencing violation: outbox event lease expired or reclaimed by another worker');
    }

    await conn.commit();
    return { notificationId, recipientCount, pushJobCount };
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    throw err;
  } finally {
    conn.release();
  }
};

/**
 * Sweep abandoned reminder jobs whose worker lease expired after reaching max attempts (>= 3)
 *
 * @returns {Promise<number>} Number of swept jobs
 */
const sweepAbandonedReminderJobs = async () => {
  const [result] = await pool.execute(
    `UPDATE notification_jobs
     SET status = 'FAILED',
         lease_token = NULL,
         lease_expires_at = NULL,
         last_error = 'Reminder worker lease expired on final attempt 3'
     WHERE job_type IN (
       'BOOKING_5D_REMINDER', 'BOOKING_4D_REMINDER', 'BOOKING_3D_REMINDER',
       'BOOKING_2D_REMINDER', 'BOOKING_1D_REMINDER', 'BOOKING_1H_REMINDER',
       'BOOKING_10M_REMINDER', 'BOOKING_5M_REMINDER'
     )
       AND status = 'PROCESSING'
       AND lease_expires_at < NOW()
       AND attempts >= 3;`
  );
  return result.affectedRows;
};

/**
 * Process a batch of reminder jobs through claiming and execution
 *
 * @param {Object} [options={}]
 * @param {string} [options.workerLeaseToken]
 * @param {number} [options.batchSize=10]
 * @returns {Promise<{ processedCount: number, results: Array<Object> }>}
 */
const processReminderQueue = async ({
  workerLeaseToken = crypto.randomUUID(),
  batchSize = 10
} = {}) => {
  const claimedJobs = await claimReminderJobsBatch({ workerLeaseToken, batchSize });
  const results = [];

  for (const job of claimedJobs) {
    const outcome = await processSingleReminderJob(job, { workerLeaseToken });
    results.push({ jobId: job.id, ...outcome });
  }

  return {
    processedCount: claimedJobs.length,
    results
  };
};

module.exports = {
  DEFAULT_REMINDER_SETTINGS,
  normalizeReminderSettings,
  parseUtcSqlTimestampMs,
  calculateReminderDelaySeconds,
  parseBookingStartDateTime,
  toSqlDateTime,
  calculateReminderSchedule,
  scheduleBookingReminders,
  cancelBookingReminders,
  claimReminderJobsBatch,
  resolveReminderRecipients,
  processSingleReminderJob,
  handoffReminderOutboxEvent,
  sweepAbandonedReminderJobs,
  processReminderQueue
};
