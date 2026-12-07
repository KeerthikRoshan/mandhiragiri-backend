const { body, param, query, validationResult } = require('express-validator');
const { sendError } = require('../utils/response');
const { parseTimeToMinutes } = require('../utils/timeUtils');

/**
 * Returns current date and time in Asia/Kolkata timezone
 */
const getKolkataNow = () => {
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now); // "YYYY-MM-DD"

  const timeStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now); // "HH:MM"

  const [hours, minutes] = timeStr.split(':').map(Number);
  const currentMinutes = hours * 60 + minutes;

  return {
    dateStr,
    timeStr,
    currentMinutes,
    now,
  };
};

const validate = (rules) => async (req, res, next) => {
  for (const rule of rules) {
    await rule.run(req);
  }

  const result = validationResult(req);
  if (result.isEmpty()) {
    return next();
  }

  const errors = {};
  for (const error of result.array()) {
    if (!errors[error.path]) {
      errors[error.path] = error.msg;
    }
  }
  console.error(`❌ [bookingValidator] 400 Validation Error on ${req.method} ${req.originalUrl}`);
  console.error('❌ [bookingValidator] Field Errors:', JSON.stringify(errors, null, 2));
  console.error('❌ [bookingValidator] Incoming Body:', JSON.stringify(req.body, null, 2));
  return sendError(res, 'Validation failed for the submitted fields.', 400, errors);
};

const normalizeBookingBody = (req, { isUpdate = false } = {}) => {
  const b = req.body || {};
  const hasAny = (...keys) => keys.some((k) => Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined);

  // Normalize date
  if (!isUpdate || hasAny('dateKey', 'date', 'booking_date')) {
    req.body.dateKey = b.dateKey !== undefined ? b.dateKey : (b.date !== undefined ? b.date : b.booking_date);
  }
  // Normalize client name
  if (!isUpdate || hasAny('clientName', 'client_name')) {
    req.body.clientName = b.clientName !== undefined ? b.clientName : b.client_name;
  }
  // Normalize phone
  if (!isUpdate || hasAny('phone', 'clientPhone', 'client_phone', 'mobileNumber')) {
    req.body.phone = b.phone !== undefined
      ? b.phone
      : (b.clientPhone !== undefined
        ? b.clientPhone
        : (b.client_phone !== undefined ? b.client_phone : b.mobileNumber));
  }
  // Normalize alternate phone
  if (!isUpdate || hasAny('alternatePhone', 'alternate_phone')) {
    req.body.alternatePhone = b.alternatePhone !== undefined
      ? b.alternatePhone
      : (b.alternate_phone !== undefined ? b.alternate_phone : null);
  }
  // Normalize start time
  if (!isUpdate || hasAny('startTime', 'start_time')) {
    req.body.startTime = b.startTime !== undefined ? b.startTime : b.start_time;
  }
  // Normalize duration
  if (!isUpdate || hasAny('durationMinutes', 'duration_minutes')) {
    req.body.durationMinutes = b.durationMinutes !== undefined
      ? b.durationMinutes
      : (b.duration_minutes !== undefined ? b.duration_minutes : 60);
  }
  // Normalize venue
  if (!isUpdate || hasAny('venueType', 'venue_type')) {
    req.body.venueType = b.venueType || b.venue_type || (isUpdate ? b.venueType : 'home');
  }
  // Normalize category
  if (!isUpdate || hasAny('category')) {
    req.body.category = b.category || (isUpdate ? b.category : 'outdoor');
  }
  // Normalize samagri
  if (!isUpdate || hasAny('samagriBy', 'samagri_by')) {
    req.body.samagriBy = b.samagriBy || b.samagri_by || (isUpdate ? b.samagriBy : 'customer');
  }
  // Normalize address, area, pincode, notes
  if (b.address !== undefined) req.body.address = b.address;
  if (b.area !== undefined) req.body.area = b.area;
  if (b.pincode !== undefined) req.body.pincode = b.pincode;
  if (b.notes !== undefined) req.body.notes = b.notes;
  if (b.location !== undefined) req.body.location = b.location;

  // Normalize finances: never default omitted financial fields to zero on partial updates
  if (!isUpdate || hasAny('totalEventCharge', 'total_event_charge')) {
    req.body.totalEventCharge = b.totalEventCharge !== undefined
      ? b.totalEventCharge
      : (b.total_event_charge !== undefined ? b.total_event_charge : 0);
  }
  if (!isUpdate || hasAny('clientAdvanceAmount', 'client_advance_amount')) {
    req.body.clientAdvanceAmount = b.clientAdvanceAmount !== undefined
      ? b.clientAdvanceAmount
      : (b.client_advance_amount !== undefined ? b.client_advance_amount : 0);
  }
  if (!isUpdate) {
    req.body.clientTotalReceived = b.clientTotalReceived !== undefined
      ? b.clientTotalReceived
      : (b.client_total_received !== undefined ? b.client_total_received : req.body.clientAdvanceAmount);
  } else if (hasAny('clientTotalReceived', 'client_total_received')) {
    req.body.clientTotalReceived = b.clientTotalReceived !== undefined
      ? b.clientTotalReceived
      : b.client_total_received;
  }
  if (!isUpdate || hasAny('priestTotalPay', 'priest_total_pay')) {
    req.body.priestTotalPay = b.priestTotalPay !== undefined
      ? b.priestTotalPay
      : (b.priest_total_pay !== undefined ? b.priest_total_pay : 0);
  }
  if (!isUpdate || hasAny('priestAdvancePaid', 'priest_advance_paid')) {
    req.body.priestAdvancePaid = b.priestAdvancePaid !== undefined
      ? b.priestAdvancePaid
      : (b.priest_advance_paid !== undefined ? b.priest_advance_paid : 0);
  }

  // Normalize priestId
  const rawPriests = b.priestId || b.priest_id || b.priestIds || b.priest_ids;
  if (Array.isArray(rawPriests) && rawPriests.length > 0) {
    req.body.priestId = String(rawPriests[0]);
    req.body.priestIds = rawPriests.map(String);
  } else if (rawPriests) {
    req.body.priestId = String(rawPriests);
    req.body.priestIds = [String(rawPriests)];
  }

  // Normalize reminder settings
  if (b.reminders !== undefined) {
    req.body.reminders = b.reminders;
    req.body.reminderSettings = b.reminders;
  } else if (b.reminderSettings !== undefined) {
    req.body.reminders = b.reminderSettings;
    req.body.reminderSettings = b.reminderSettings;
  }
};

const bookingRules = [
  body().custom((val, { req }) => {
    normalizeBookingBody(req);
    return true;
  }),
  body('dateKey')
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('dateKey or booking_date must be a valid date in YYYY-MM-DD format.')
    .custom((dateKey) => {
      const kolkataNow = getKolkataNow();
      if (dateKey < kolkataNow.dateStr) {
        throw new Error('Cannot create a booking for a past date. Please select a future date.');
      }
      return true;
    }),
  body('startTime').trim()
    .matches(/^([0-1]?[0-9]|2[0-3]):[0-5][0-9](\s*(AM|PM|am|pm))?$/)
    .withMessage('Start time must be a valid time format (e.g. 05:30 PM or 17:30).')
    .custom((startTime, { req }) => {
      const dateKey = req.body.dateKey;
      if (!dateKey) return true;

      const kolkataNow = getKolkataNow();
      if (dateKey === kolkataNow.dateStr) {
        const startMins = parseTimeToMinutes(startTime);
        if (startMins !== null && startMins <= kolkataNow.currentMinutes) {
          throw new Error('Cannot create a booking for a past time. Please select a future time.');
        }
      }
      return true;
    }),
  body('durationMinutes')
    .isInt({ min: 15, max: 1440 })
    .withMessage('Duration must be between 15 and 1440 minutes.'),
  body('title').trim()
    .isLength({ min: 2, max: 150 })
    .withMessage('Title must be between 2 and 150 characters.')
    .custom((val) => {
      if (!val || !val.trim()) {
        throw new Error('Title cannot be whitespace only.');
      }
      return true;
    }),
  body('clientName').trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Client name must be between 2 and 100 characters.')
    .custom((val) => {
      if (!val || !val.trim()) {
        throw new Error('Client name cannot be whitespace only.');
      }
      return true;
    }),
  body('phone').trim()
    .matches(/^[0-9+\s-]{10,15}$/)
    .withMessage('Enter a valid client phone number (10 to 15 digits).'),
  body('alternatePhone').optional({ values: 'falsy' }).trim()
    .matches(/^[0-9+\s-]{7,15}$/)
    .withMessage('Alternate phone number must be between 7 and 15 digits.'),
  body('location').optional({ values: 'falsy' }).trim().isLength({ max: 255 })
    .withMessage('Location cannot exceed 255 characters.'),
  body('address').optional({ values: 'falsy' }).trim().isLength({ max: 255 })
    .withMessage('Address cannot exceed 255 characters.'),
  body('area').optional({ values: 'falsy' }).trim().isLength({ max: 150 })
    .withMessage('Area cannot exceed 150 characters.'),
  body('pincode').optional({ values: 'falsy' }).trim().isLength({ max: 10 })
    .withMessage('Pincode cannot exceed 10 characters.'),
  body('notes').optional({ values: 'falsy' }).trim().isLength({ max: 500 })
    .withMessage('Notes cannot exceed 500 characters.'),
  body('venueType').optional({ values: 'falsy' }).isIn(['home', 'temple', 'hall', 'other'])
    .withMessage('venueType must be one of: home, temple, hall, other.'),
  body('category').optional({ values: 'falsy' }),
  body('priestId').trim().notEmpty().withMessage('Priest ID is required.'),
  body('totalEventCharge').optional({ values: 'falsy' }).isFloat({ min: 0, max: 10000000 }).toFloat()
    .withMessage('Total event charge must be between 0 and 10,000,000.'),
  body('clientAdvanceAmount').optional({ values: 'falsy' }).isFloat({ min: 0 }).toFloat()
    .withMessage('Client advance must be zero or more.'),
  body('priestTotalPay').optional({ values: 'falsy' }).isFloat({ min: 0, max: 10000000 }).toFloat()
    .withMessage('Priest total pay must be between 0 and 10,000,000.'),
  body('priestAdvancePaid').optional({ values: 'falsy' }).isFloat({ min: 0 }).toFloat()
    .withMessage('Priest advance must be zero or more.'),
  body('clientAdvanceAmount').custom((val, { req }) => {
    const total = parseFloat(req.body.totalEventCharge || 0);
    const advance = parseFloat(val || 0);
    if (total > 0 && advance > total) {
      throw new Error('Client advance amount cannot exceed total event charge.');
    }
    return true;
  }),
  body('priestAdvancePaid').custom((val, { req }) => {
    const total = parseFloat(req.body.priestTotalPay || 0);
    const advance = parseFloat(val || 0);
    if (total > 0 && advance > total) {
      throw new Error('Priest advance paid cannot exceed priest total pay.');
    }
    return true;
  })
];

const updateBookingRules = [
  body().custom((val, { req }) => {
    normalizeBookingBody(req, { isUpdate: true });
    return true;
  }),
  body('dateKey').optional({ values: 'falsy' })
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('dateKey must be a valid date in YYYY-MM-DD format.'),
  body('startTime').optional({ values: 'falsy' }).trim()
    .matches(/^([0-1]?[0-9]|2[0-3]):[0-5][0-9](\s*(AM|PM|am|pm))?$/)
    .withMessage('Start time must be a valid time format (e.g. 05:30 PM or 17:30).'),
  body('durationMinutes').optional({ values: 'falsy' })
    .isInt({ min: 15, max: 1440 })
    .withMessage('Duration must be between 15 and 1440 minutes.'),
  body('title').optional({ values: 'falsy' }).trim()
    .isLength({ min: 2, max: 150 })
    .withMessage('Title must be between 2 and 150 characters.')
    .custom((val) => {
      if (val !== undefined && (!val || !val.trim())) {
        throw new Error('Title cannot be whitespace only.');
      }
      return true;
    }),
  body('clientName').optional({ values: 'falsy' }).trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Client name must be between 2 and 100 characters.')
    .custom((val) => {
      if (val !== undefined && (!val || !val.trim())) {
        throw new Error('Client name cannot be whitespace only.');
      }
      return true;
    }),
  body('phone').optional({ values: 'falsy' }).trim()
    .matches(/^[0-9+\s-]{10,15}$/)
    .withMessage('Enter a valid client phone number (10 to 15 digits).'),
  body('alternatePhone').optional({ values: 'falsy' }).trim()
    .matches(/^[0-9+\s-]{7,15}$/)
    .withMessage('Alternate phone number must be between 7 and 15 digits.'),
  body('location').optional({ values: 'falsy' }).trim().isLength({ max: 255 })
    .withMessage('Location cannot exceed 255 characters.'),
  body('address').optional({ values: 'falsy' }).trim().isLength({ max: 255 })
    .withMessage('Address cannot exceed 255 characters.'),
  body('area').optional({ values: 'falsy' }).trim().isLength({ max: 150 })
    .withMessage('Area cannot exceed 150 characters.'),
  body('pincode').optional({ values: 'falsy' }).trim().isLength({ max: 10 })
    .withMessage('Pincode cannot exceed 10 characters.'),
  body('notes').optional({ values: 'falsy' }).trim().isLength({ max: 500 })
    .withMessage('Notes cannot exceed 500 characters.'),
  body('venueType').optional({ values: 'falsy' }).isIn(['home', 'temple', 'hall', 'other'])
    .withMessage('venueType must be one of: home, temple, hall, other.'),
  body('category').optional({ values: 'falsy' }),
  body('priestId').optional({ values: 'falsy' }).trim().notEmpty()
    .withMessage('Priest ID cannot be empty.'),
  body('totalEventCharge').optional().isFloat({ min: 0, max: 10000000 }).toFloat()
    .withMessage('Total event charge must be between 0 and 10,000,000.'),
  body('clientAdvanceAmount').optional().isFloat({ min: 0, max: 10000000 }).toFloat()
    .withMessage('Client advance must be zero or more.'),
  body('clientTotalReceived').optional().isFloat({ min: 0, max: 10000000 }).toFloat()
    .withMessage('Client total received must be zero or more.'),
  body('priestTotalPay').optional().isFloat({ min: 0, max: 10000000 }).toFloat()
    .withMessage('Priest total pay must be between 0 and 10,000,000.'),
  body('priestAdvancePaid').optional().isFloat({ min: 0, max: 10000000 }).toFloat()
    .withMessage('Priest advance must be zero or more.'),
  body('clientAdvanceAmount').custom((val, { req }) => {
    if (val === undefined || req.body.totalEventCharge === undefined) return true;
    const total = parseFloat(req.body.totalEventCharge);
    const advance = parseFloat(val);
    if (total > 0 && advance > total) {
      throw new Error('Client advance amount cannot exceed total event charge.');
    }
    return true;
  }),
  body('priestAdvancePaid').custom((val, { req }) => {
    if (val === undefined || req.body.priestTotalPay === undefined) return true;
    const total = parseFloat(req.body.priestTotalPay);
    const advance = parseFloat(val);
    if (total > 0 && advance > total) {
      throw new Error('Priest advance paid cannot exceed priest total pay.');
    }
    return true;
  })
];

const checkAvailabilityRules = [
  body().custom((val, { req }) => {
    const b = req.body || {};
    req.body.booking_date = b.booking_date || b.dateKey || b.date;
    req.body.start_time = b.start_time || b.startTime;
    req.body.duration_minutes = b.duration_minutes !== undefined ? b.duration_minutes : (b.durationMinutes !== undefined ? b.durationMinutes : 60);

    const rawPriests = b.priest_ids || b.priestIds || b.priest_id || b.priestId;
    if (Array.isArray(rawPriests) && rawPriests.length > 0) {
      req.body.priest_ids = rawPriests.map(String);
    } else if (rawPriests) {
      req.body.priest_ids = [String(rawPriests)];
    }

    if (!req.body.booking_date || !/^\d{4}-\d{2}-\d{2}$/.test(req.body.booking_date)) {
      throw new Error('Valid booking_date or dateKey (YYYY-MM-DD) is required.');
    }
    if (!req.body.start_time) {
      throw new Error('start_time or startTime is required.');
    }
    if (!req.body.priest_ids || req.body.priest_ids.length === 0) {
      throw new Error('priest_ids or priestId is required.');
    }
    return true;
  })
];

const paymentRules = [
  body('party').trim().toUpperCase().isIn(['CLIENT', 'PRIEST'])
    .withMessage('party must be either CLIENT or PRIEST.'),
  body('amount').isFloat({ min: 0.01 }).toFloat()
    .withMessage('amount must be greater than zero.'),
  body('paymentMethod').optional({ values: 'falsy' }).trim(),
  body('notes').optional({ values: 'falsy' }).trim()
];

module.exports = {
  validateBooking: validate(bookingRules),
  validateUpdateBooking: validate(updateBookingRules),
  validateBookingId: validate([
    param('bookingId').isInt({ min: 1 }).withMessage('Booking ID must be a positive integer.')
  ]),
  validateAvailability: validate(checkAvailabilityRules),
  validatePayment: validate(paymentRules)
};
