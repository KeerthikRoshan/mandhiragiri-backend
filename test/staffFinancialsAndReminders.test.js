const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { isStaffRole, sanitizeBookingForRole } = require('../src/services/bookingService');
const { calculateReminderSchedule, scheduleBookingReminders } = require('../src/services/bookingReminderService');
const { generateBilingualContent } = require('../src/services/outboxProcessorService');

describe('Issue 2: Booking Completion Notification Content Formatting', () => {
  test('formats BOOKING_COMPLETED content with staff name, devotee name, date, and time', () => {
    const payload = {
      notification_type: 'BOOKING_COMPLETED',
      bookingId: 42,
      bookingNumber: 'MJ-2026-1731830000',
      title: 'கணபதி ஹோமம்',
      clientName: 'கல்யாணசுந்தரம்',
      staffId: 5,
      staffNameEn: 'Sundaram Priest',
      staffNameTa: 'சுந்தரம் குருக்கள்',
      dateKey: '2026-11-17',
      startTime: '10:00:00',
      timeSlot: '10:00 AM - 12:00 PM',
      completion_timestamp: '2026-11-17T12:00:00.000Z'
    };

    const content = generateBilingualContent('BOOKING_COMPLETED', payload);

    assert.equal(content.titleEn, 'Booking Completed');
    assert.equal(content.titleTa, 'பதிவு நிறைவு செய்யப்பட்டது');
    assert.equal(
      content.bodyEn,
      'Sundaram Priest has completed the pooja booking for கல்யாணசுந்தரம் on 2026-11-17 at 10:00 AM - 12:00 PM.'
    );
    assert.equal(
      content.bodyTa,
      'சுந்தரம் குருக்கள் அவர்கள் கல்யாணசுந்தரம் என்பவருக்கான பூஜை முன்பதிவை 2026-11-17 அன்று 10:00 AM - 12:00 PM மணிக்கு நிறைவு செய்தார்.'
    );
    assert.equal(content.priority, 'high');
  });
});

describe('Issue 3: Staff Role Financial Sanitization', () => {
  const fullBooking = {
    id: '42',
    bookingNumber: 'MJ-2026-42',
    title: 'Ganapathi Homam',
    clientName: 'Ramesh',
    clientPhone: '9840123456',
    dateKey: '2026-12-01',
    startTime: '06:30 AM',
    endTime: '08:30 AM',
    priestId: '5',
    priestName: 'Sundaram Priest',
    totalEventCharge: 5000,
    clientAdvanceAmount: 1000,
    clientTotalReceived: 1000,
    clientBalanceAmount: 4000,
    clientPaymentStatus: 'partial',
    priestTotalPay: 2000,
    priestAdvancePaid: 500,
    priestBalanceAmount: 1500,
    priestPaymentStatus: 'partial',
    financials: {
      totalEventCharge: 5000,
      clientAdvanceAmount: 1000,
      clientTotalReceived: 1000,
      clientBalanceAmount: 4000,
      clientPaymentStatus: 'partial',
      priestTotalPay: 2000,
      priestAdvancePaid: 500,
      priestBalanceAmount: 1500,
      priestPaymentStatus: 'partial'
    },
    transactions: [
      { id: 1, party: 'client', amount: 1000 },
      { id: 2, party: 'priest', amount: 500 }
    ]
  };

  test('identifies staff roles correctly', () => {
    assert.equal(isStaffRole('STAFF'), true);
    assert.equal(isStaffRole('PRIEST'), true);
    assert.equal(isStaffRole('ASSISTANT'), true);
    assert.equal(isStaffRole('staff'), true);
    assert.equal(isStaffRole('priest'), true);
    assert.equal(isStaffRole('ADMIN'), false);
    assert.equal(isStaffRole('SUPER_ADMIN'), false);
    assert.equal(isStaffRole(null), false);
  });

  test('preserves full financial data for ADMIN and SUPER_ADMIN roles', () => {
    const adminView = sanitizeBookingForRole(fullBooking, 'ADMIN');
    assert.ok(adminView.financials, 'Admin must see financials');
    assert.ok(adminView.transactions, 'Admin must see transactions');
    assert.equal(adminView.totalEventCharge, 5000);
    assert.equal(adminView.clientAdvanceAmount, 1000);
    assert.equal(adminView.priestTotalPay, 2000);
  });

  test('strips all financial and transaction data for STAFF/PRIEST/ASSISTANT roles', () => {
    const staffView = sanitizeBookingForRole(fullBooking, 'STAFF');
    assert.equal(staffView.financials, undefined, 'financials must be stripped');
    assert.equal(staffView.transactions, undefined, 'transactions must be stripped');
    assert.equal(staffView.totalEventCharge, undefined, 'totalEventCharge must be stripped');
    assert.equal(staffView.clientAdvanceAmount, undefined, 'clientAdvanceAmount must be stripped');
    assert.equal(staffView.clientTotalReceived, undefined, 'clientTotalReceived must be stripped');
    assert.equal(staffView.clientBalanceAmount, undefined, 'clientBalanceAmount must be stripped');
    assert.equal(staffView.clientPaymentStatus, undefined, 'clientPaymentStatus must be stripped');
    assert.equal(staffView.priestTotalPay, undefined, 'priestTotalPay must be stripped');
    assert.equal(staffView.priestAdvancePaid, undefined, 'priestAdvancePaid must be stripped');
    assert.equal(staffView.priestBalanceAmount, undefined, 'priestBalanceAmount must be stripped');
    assert.equal(staffView.priestPaymentStatus, undefined, 'priestPaymentStatus must be stripped');

    // Non-financial fields must be intact
    assert.equal(staffView.id, '42');
    assert.equal(staffView.title, 'Ganapathi Homam');
    assert.equal(staffView.clientName, 'Ramesh');
    assert.equal(staffView.priestName, 'Sundaram Priest');
  });
});

describe('Issue 5: 5D, 4D, 3D, 2D, 1D, 1H, and 10M Booking Reminders', () => {
  test('calculates exact reminder schedule for 22-11-2026 at 10:00 AM', () => {
    // Booking on 22-11-2026 at 10:00 AM Asia/Kolkata
    // Calculated from controlled time: 16-11-2026 00:00:00 IST
    const schedule = calculateReminderSchedule({
      dateKey: '2026-11-22',
      startTime: '10:00:00',
      now: new Date('2026-11-16T00:00:00+05:30')
    });

    // 5 days before: 17-11-2026, 10:00 AM
    assert.ok(schedule.shouldSchedule5d);
    assert.equal(schedule.scheduledAt5d.toISOString(), new Date('2026-11-17T10:00:00+05:30').toISOString());

    // 4 days before: 18-11-2026, 10:00 AM
    assert.ok(schedule.shouldSchedule4d);
    assert.equal(schedule.scheduledAt4d.toISOString(), new Date('2026-11-18T10:00:00+05:30').toISOString());

    // 3 days before: 19-11-2026, 10:00 AM
    assert.ok(schedule.shouldSchedule3d);
    assert.equal(schedule.scheduledAt3d.toISOString(), new Date('2026-11-19T10:00:00+05:30').toISOString());

    // 2 days before: 20-11-2026, 10:00 AM
    assert.ok(schedule.shouldSchedule2d);
    assert.equal(schedule.scheduledAt2d.toISOString(), new Date('2026-11-20T10:00:00+05:30').toISOString());

    // 1 day before: 21-11-2026, 10:00 AM
    assert.ok(schedule.shouldSchedule1d);
    assert.equal(schedule.scheduledAt1d.toISOString(), new Date('2026-11-21T10:00:00+05:30').toISOString());

    // 1 hour before: 22-11-2026, 9:00 AM
    assert.ok(schedule.shouldSchedule1h);
    assert.equal(schedule.scheduledAt1h.toISOString(), new Date('2026-11-22T09:00:00+05:30').toISOString());

    // 10 minutes before: 22-11-2026, 9:50 AM
    assert.ok(schedule.shouldSchedule10m);
    assert.equal(schedule.scheduledAt10m.toISOString(), new Date('2026-11-22T09:50:00+05:30').toISOString());
  });

  test('schedules all 7 reminders when days5, hours1, and minutes10 are enabled', async () => {
    const executedQueries = [];
    const mockClient = {
      async execute(sql, params) {
        executedQueries.push({ sql, params });
        return [{ insertId: 1, affectedRows: 1 }];
      }
    };

    const jobs = await scheduleBookingReminders(mockClient, {
      bookingId: 101,
      dateKey: '2026-11-22',
      startTime: '10:00:00',
      scheduleVersion: 1,
      reminderSettings: {
        days5: true,
        hours1: true,
        minutes10: true
      },
      now: new Date('2026-11-16T00:00:00+05:30')
    });

    assert.equal(jobs.length, 7);
    assert.equal(jobs[0].jobType, 'BOOKING_5D_REMINDER');
    assert.equal(jobs[1].jobType, 'BOOKING_4D_REMINDER');
    assert.equal(jobs[2].jobType, 'BOOKING_3D_REMINDER');
    assert.equal(jobs[3].jobType, 'BOOKING_2D_REMINDER');
    assert.equal(jobs[4].jobType, 'BOOKING_1D_REMINDER');
    assert.equal(jobs[5].jobType, 'BOOKING_1H_REMINDER');
    assert.equal(jobs[6].jobType, 'BOOKING_10M_REMINDER');

    // Verify idempotency keys have correct offsets
    assert.equal(jobs[0].idempotencyKey, 'booking_101_version_1_5D');
    assert.equal(jobs[1].idempotencyKey, 'booking_101_version_1_4D');
    assert.equal(jobs[2].idempotencyKey, 'booking_101_version_1_3D');
    assert.equal(jobs[3].idempotencyKey, 'booking_101_version_1_2D');
    assert.equal(jobs[4].idempotencyKey, 'booking_101_version_1_1D');
    assert.equal(jobs[5].idempotencyKey, 'booking_101_version_1_1H');
    assert.equal(jobs[6].idempotencyKey, 'booking_101_version_1_10M');
  });

  test('schedules only enabled reminder controls independently', async () => {
    const mockClient = {
      async execute() {
        return [{ insertId: 1, affectedRows: 1 }];
      }
    };

    // Case A: days5 disabled -> only 1H and 10M scheduled (2 jobs)
    const jobsNoDays5 = await scheduleBookingReminders(mockClient, {
      bookingId: 101,
      dateKey: '2026-11-22',
      startTime: '10:00:00',
      reminderSettings: { days5: false, hours1: true, minutes10: true },
      now: new Date('2026-11-16T00:00:00+05:30')
    });
    assert.equal(jobsNoDays5.length, 2);
    assert.equal(jobsNoDays5[0].jobType, 'BOOKING_1H_REMINDER');
    assert.equal(jobsNoDays5[1].jobType, 'BOOKING_10M_REMINDER');

    // Case B: hours1 disabled -> 5 daily + 10M scheduled (6 jobs)
    const jobsNoHours1 = await scheduleBookingReminders(mockClient, {
      bookingId: 101,
      dateKey: '2026-11-22',
      startTime: '10:00:00',
      reminderSettings: { days5: true, hours1: false, minutes10: true },
      now: new Date('2026-11-16T00:00:00+05:30')
    });
    assert.equal(jobsNoHours1.length, 6);
    assert.ok(!jobsNoHours1.some(j => j.jobType === 'BOOKING_1H_REMINDER'));

    // Case C: minutes10 disabled -> 5 daily + 1H scheduled (6 jobs)
    const jobsNo10m = await scheduleBookingReminders(mockClient, {
      bookingId: 101,
      dateKey: '2026-11-22',
      startTime: '10:00:00',
      reminderSettings: { days5: true, hours1: true, minutes10: false },
      now: new Date('2026-11-16T00:00:00+05:30')
    });
    assert.equal(jobsNo10m.length, 6);
    assert.ok(!jobsNo10m.some(j => j.jobType === 'BOOKING_10M_REMINDER'));
  });

  test('does not schedule missed reminders late', async () => {
    const mockClient = {
      async execute() {
        return [{ insertId: 1, affectedRows: 1 }];
      }
    };

    // Current time is 19-11-2026 12:00 PM IST (booking is 22-11-2026 10:00 AM)
    // 5D (17th 10 AM) and 4D (18th 10 AM) and 3D (19th 10 AM) have ALREADY PASSED!
    // Only 2D (20th 10 AM), 1D (21st 10 AM), 1H, 10M remain eligible (4 jobs total)
    const jobs = await scheduleBookingReminders(mockClient, {
      bookingId: 101,
      dateKey: '2026-11-22',
      startTime: '10:00:00',
      reminderSettings: { days5: true, hours1: true, minutes10: true },
      now: new Date('2026-11-19T12:00:00+05:30')
    });

    assert.equal(jobs.length, 4);
    assert.equal(jobs[0].jobType, 'BOOKING_2D_REMINDER');
    assert.equal(jobs[1].jobType, 'BOOKING_1D_REMINDER');
    assert.equal(jobs[2].jobType, 'BOOKING_1H_REMINDER');
    assert.equal(jobs[3].jobType, 'BOOKING_10M_REMINDER');
  });

  test('formats bilingual reminder outbox content for all reminder types', () => {
    const payload = {
      bookingId: 99,
      bookingNumber: 'MJ-2026-99',
      title: 'கணபதி ஹோமம்',
      clientName: 'கார்த்திகேயன்',
      dateKey: '2026-11-22',
      timeSlot: '10:00 AM'
    };

    const content5d = generateBilingualContent('BOOKING_5D_REMINDER', payload);
    assert.equal(content5d.titleEn, 'Booking Reminder (5 Days Before)');
    assert.ok(content5d.bodyEn.includes('5 days remaining'));

    const content1d = generateBilingualContent('BOOKING_1D_REMINDER', payload);
    assert.equal(content1d.titleEn, 'Booking Reminder (Tomorrow)');
    assert.ok(content1d.bodyEn.includes('tomorrow'));

    const content1h = generateBilingualContent('BOOKING_1H_REMINDER', payload);
    assert.equal(content1h.titleEn, 'Booking Reminder (1 Hour)');
    assert.equal(content1h.priority, 'urgent');

    const content10m = generateBilingualContent('BOOKING_10M_REMINDER', payload);
    assert.equal(content10m.titleEn, 'Booking Reminder (10 Minutes)');
    assert.equal(content10m.priority, 'urgent');
  });
});
