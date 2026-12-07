const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { validateBooking, validateUpdateBooking } = require('../src/validators/bookingValidator');

const getFutureDateKey = (daysAhead = 5) => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(Date.now() + daysAhead * 86400000));
};

const runValidator = async (validatorMiddleware, body) => {
  const req = { body, method: 'POST', originalUrl: '/api/v1/bookings' };
  let nextCalled = false;
  let status = null;
  let responseData = null;

  const res = {
    status(code) {
      status = code;
      return this;
    },
    json(data) {
      responseData = data;
      return this;
    }
  };

  const next = () => {
    nextCalled = true;
  };

  await validatorMiddleware(req, res, next);
  return { nextCalled, status, responseData, reqBody: req.body };
};

describe('Backend bookingValidator Unit Tests', () => {
  test('valid booking passes validation', async () => {
    const validBody = {
      dateKey: getFutureDateKey(5),
      startTime: '06:30 AM',
      durationMinutes: 120,
      title: 'கணபதி ஹோமம் (Ganapathi Homam)',
      clientName: 'சுப்பிரமணியன் (Subramanian)',
      phone: '9840123456',
      priestId: '1',
      totalEventCharge: 5000,
      clientAdvanceAmount: 1000,
    };

    const res = await runValidator(validateBooking, validBody);
    assert.equal(res.nextCalled, true, 'Valid booking must call next()');
  });

  test('rejects whitespace-only title', async () => {
    const body = {
      dateKey: getFutureDateKey(5),
      startTime: '06:30 AM',
      durationMinutes: 120,
      title: '     ',
      clientName: 'Devotee Name',
      phone: '9840123456',
      priestId: '1',
    };

    const res = await runValidator(validateBooking, body);
    assert.equal(res.nextCalled, false);
    assert.equal(res.status, 400);
    assert.ok(res.responseData.errors.title, 'Should have error on title');
  });

  test('rejects whitespace-only clientName', async () => {
    const body = {
      dateKey: getFutureDateKey(5),
      startTime: '06:30 AM',
      durationMinutes: 120,
      title: 'Ganapathi Homam',
      clientName: '   \t  ',
      phone: '9840123456',
      priestId: '1',
    };

    const res = await runValidator(validateBooking, body);
    assert.equal(res.nextCalled, false);
    assert.equal(res.status, 400);
    assert.ok(res.responseData.errors.clientName, 'Should have error on clientName');
  });

  test('rejects invalid start time format', async () => {
    const body = {
      dateKey: getFutureDateKey(5),
      startTime: '25:99',
      durationMinutes: 60,
      title: 'Ganapathi Homam',
      clientName: 'Devotee',
      phone: '9840123456',
      priestId: '1',
    };

    const res = await runValidator(validateBooking, body);
    assert.equal(res.nextCalled, false);
    assert.equal(res.status, 400);
    assert.ok(res.responseData.errors.startTime, 'Should have error on startTime');
  });

  test('rejects durationMinutes out of bounds (< 15 or > 1440)', async () => {
    const bodyTooLow = {
      dateKey: getFutureDateKey(5),
      startTime: '06:30 AM',
      durationMinutes: 10,
      title: 'Ganapathi Homam',
      clientName: 'Devotee',
      phone: '9840123456',
      priestId: '1',
    };

    const res = await runValidator(validateBooking, bodyTooLow);
    assert.equal(res.nextCalled, false);
    assert.equal(res.status, 400);
    assert.ok(res.responseData.errors.durationMinutes, 'Should have error on durationMinutes');
  });

  test('rejects advance amount greater than total amount', async () => {
    const body = {
      dateKey: getFutureDateKey(5),
      startTime: '06:30 AM',
      durationMinutes: 60,
      title: 'Ganapathi Homam',
      clientName: 'Devotee',
      phone: '9840123456',
      priestId: '1',
      totalEventCharge: 2000,
      clientAdvanceAmount: 5000,
    };

    const res = await runValidator(validateBooking, body);
    assert.equal(res.nextCalled, false);
    assert.equal(res.status, 400);
    assert.ok(res.responseData.errors.clientAdvanceAmount, 'Should have error on clientAdvanceAmount');
  });

  test('rejects booking creation for past dates', async () => {
    const body = {
      dateKey: '2020-01-01',
      startTime: '10:00 AM',
      durationMinutes: 60,
      title: 'Ganapathi Homam',
      clientName: 'Devotee Name',
      phone: '9840123456',
      priestId: '1',
    };

    const res = await runValidator(validateBooking, body);
    assert.equal(res.nextCalled, false);
    assert.equal(res.status, 400);
    assert.equal(res.responseData.errors.dateKey, 'Cannot create a booking for a past date. Please select a future date.');
  });

  test('rejects booking creation for past times on the current date', async () => {
    const now = new Date();
    const todayDateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);

    const body = {
      dateKey: todayDateStr,
      startTime: '04:00 AM', // 4:00 AM is past since current time is midday
      durationMinutes: 60,
      title: 'Ganapathi Homam',
      clientName: 'Devotee Name',
      phone: '9840123456',
      priestId: '1',
    };

    const res = await runValidator(validateBooking, body);
    assert.equal(res.nextCalled, false);
    assert.equal(res.status, 400);
    assert.equal(res.responseData.errors.startTime, 'Cannot create a booking for a past time. Please select a future time.');
  });

  test('accepts booking creation for future times on current date or future date', async () => {
    const now = new Date();
    const todayDateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);

    const body = {
      dateKey: todayDateStr,
      startTime: '11:45 PM', // 11:45 PM is late at night in future
      durationMinutes: 60,
      title: 'Ganapathi Homam',
      clientName: 'Devotee Name',
      phone: '9840123456',
      priestId: '1',
    };

    const res = await runValidator(validateBooking, body);
    assert.equal(res.nextCalled, true, 'Future time on today must pass validation');
  });
});
