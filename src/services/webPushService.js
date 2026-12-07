const webpush = require('web-push');
const { getWebPushVapidConfig, getPublicVapidKey } = require('../utils/webPushConfig');

const STAFF_ROLES = new Set(['STAFF', 'PRIEST', 'ASSISTANT']);

const isStaffRecipientRole = (role) => {
  return STAFF_ROLES.has(String(role || '').toUpperCase());
};

const isPermanentWebPushError = (err) => {
  const statusCode = Number(err?.statusCode || err?.status || 0);
  // HTTP 404 (Not Found) and 410 (Gone) indicate expired or unsubscribed browser endpoints.
  // HTTP 400/401/403 with invalid push subscription metadata also cannot succeed on retry.
  return statusCode === 404 || statusCode === 410 || statusCode === 400 || statusCode === 403;
};

const resolveWebPushTargetUrl = (job = {}) => {
  const eventType = String(job.event_type || '').toUpperCase();
  const entityType = String(job.entity_type || '').toLowerCase();
  const isStaff = isStaffRecipientRole(job.recipient_role);

  if (entityType === 'leave' || eventType.startsWith('LEAVE_')) {
    return isStaff ? '/staff/leaves' : '/leaves';
  }
  if (entityType === 'attendance' || eventType.startsWith('ATTENDANCE_')) {
    return isStaff ? '/staff/attendance' : '/attendance';
  }
  if (entityType === 'booking' || eventType.startsWith('BOOKING_')) {
    return isStaff ? '/staff/events' : '/schedule';
  }
  return isStaff ? '/staff/notifications' : '/notifications';
};

/**
 * Construct a role-safe JSON payload for the browser Service Worker.
 * Strictly strips financial fields and omits any staff-restricted metadata.
 */
const buildWebPushPayload = (job = {}) => {
  const isStaff = isStaffRecipientRole(job.recipient_role);
  const eventType = String(job.event_type || 'NOTIFICATION').toUpperCase();
  const entityType = String(job.entity_type || '');
  const entityId = String(job.entity_id || '');
  const isTenMinReminder = eventType === 'BOOKING_10M_REMINDER';

  const titleEn = String(job.title_en || 'Mandhragiri Jothidam');
  const titleTa = String(job.title_ta || titleEn);
  const bodyEn = String(job.body_en || 'New notification received.');
  const bodyTa = String(job.body_ta || bodyEn);

  // Never include payment amounts or settlement data in push payloads for staff
  const safeTitleEn = isStaff && eventType.includes('PAYMENT') ? 'Assignment Notification' : titleEn;
  const safeBodyEn = isStaff && eventType.includes('PAYMENT')
    ? 'A status update is available in your staff portal.'
    : bodyEn;
  const safeTitleTa = isStaff && eventType.includes('PAYMENT') ? 'பணி அறிவிப்பு' : titleTa;
  const safeBodyTa = isStaff && eventType.includes('PAYMENT')
    ? 'புதிய நிலை தகவல் உங்கள் ஊழியர் பக்கத்தில் உள்ளது.'
    : bodyTa;

  const targetUrl = resolveWebPushTargetUrl(job);

  return {
    title: safeTitleTa || safeTitleEn,
    body: safeBodyTa || safeBodyEn,
    titleEn: safeTitleEn,
    bodyEn: safeBodyEn,
    titleTa: safeTitleTa,
    bodyTa: safeBodyTa,
    tag: isTenMinReminder ? `mj_10m_${entityId || job.notification_id || 'rem'}` : `mj_notif_${job.notification_id || job.id || '0'}`,
    requireInteraction: isTenMinReminder || job.priority === 'urgent',
    renotify: isTenMinReminder,
    data: {
      notificationId: job.notification_id ? String(job.notification_id) : '',
      eventType,
      entityType,
      entityId,
      bookingId: entityType === 'booking' ? entityId : '',
      leaveId: entityType === 'leave' ? entityId : '',
      targetUrl,
      recipientRole: isStaff ? 'staff' : 'admin',
      priority: String(job.priority || (isTenMinReminder ? 'urgent' : 'normal'))
    }
  };
};

const sendWebPushNotification = async (subscriptionRow, payloadObject) => {
  const vapid = getWebPushVapidConfig();
  if (!vapid.configured) {
    const err = new Error('VAPID keys are not configured on backend.');
    err.statusCode = 500;
    err.code = 'VAPID_NOT_CONFIGURED';
    throw err;
  }

  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const pushSubscription = {
    endpoint: subscriptionRow.endpoint,
    keys: {
      p256dh: subscriptionRow.p256dh,
      auth: subscriptionRow.auth
    }
  };

  const payloadJson = typeof payloadObject === 'string' ? payloadObject : JSON.stringify(payloadObject);

  return webpush.sendNotification(pushSubscription, payloadJson, {
    TTL: 3600,
    urgency: payloadObject?.data?.priority === 'urgent' ? 'high' : 'normal'
  });
};

module.exports = {
  isConfigured: () => Boolean(getPublicVapidKey()),
  getPublicVapidKey,
  isPermanentWebPushError,
  resolveWebPushTargetUrl,
  buildWebPushPayload,
  sendWebPushNotification
};
