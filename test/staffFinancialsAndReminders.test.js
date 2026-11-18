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

describe('Issue 5: 24h, 1h, and 10m Booking Reminders', () => {
  test('calculates 24h, 1h, and 10m reminder times correctly', () => {
    // Event at 2026-12-01 10:00:00 IST
    const schedule = calculateReminderSchedule({
      dateKey: '2026-12-01',
      startTime: '10:00:00',
      now: new Date('2026-11-20T00:00:00Z')
    });

    assert.ok(schedule.shouldSchedule24h, 'Should schedule 24h for event in 11 days');
    assert.ok(schedule.shouldSchedule1h, 'Should schedule 1h for event in 11 days');
    assert.ok(schedule.shouldSchedule10m, 'Should schedule 10m for event in 11 days');

    // Difference between eventStart and scheduledAt10m must be exactly 10 minutes (600,000 ms)
    const diff10m = schedule.eventStart.getTime() - schedule.scheduledAt10m.getTime();
    assert.equal(diff10m, 10 * 60 * 1000);

    // Difference between eventStart and scheduledAt1h must be exactly 1 hour (3,600,000 ms)
    const diff1h = schedule.eventStart.getTime() - schedule.scheduledAt1h.getTime();
    assert.equal(diff1h, 60 * 60 * 1000);

    // Difference between eventStart and scheduledAt24h must be exactly 24 hours (86,400,000 ms)
    const diff24h = schedule.eventStart.getTime() - schedule.scheduledAt24h.getTime();
    assert.equal(diff24h, 24 * 60 * 60 * 1000);
  });

  test('schedules only enabled reminder toggles', async () => {
    const executedQueries = [];
    const mockClient = {
      async execute(sql, params) {
        executedQueries.push({ sql, params });
        return [{ insertId: 1, affectedRows: 1 }];
      }
    };

    // User disabled 1h reminder, enabled 24h and 10m
    const jobs = await scheduleBookingReminders(mockClient, {
      bookingId: 99,
      dateKey: '2026-12-01',
      startTime: '10:00:00',
      scheduleVersion: 1,
      reminderSettings: {
        hours24: true,
        hours1: false,
        minutes10: true
      },
      now: new Date('2026-11-20T00:00:00Z')
    });

    assert.equal(jobs.length, 2);
    assert.equal(jobs[0].jobType, 'BOOKING_24H_REMINDER');
    assert.equal(jobs[1].jobType, 'BOOKING_10M_REMINDER');
  });

  test('formats bilingual 10M reminder outbox content properly', () => {
    const payload = {
      bookingId: 99,
      bookingNumber: 'MJ-2026-99',
      title: 'சுதர்சன ஹோமம்',
      clientName: 'கார்த்திகேயன்',
      dateKey: '2026-12-01',
      timeSlot: '08:00 AM'
    };

    const content = generateBilingualContent('BOOKING_10M_REMINDER', payload);

    assert.equal(content.titleEn, 'Booking Reminder (10 Minutes)');
    assert.equal(content.titleTa, 'முன்பதிவு நினைவூட்டல் (10 நிமிடங்கள்)');
    assert.ok(content.bodyEn.includes('begins in 10 minutes at 08:00 AM'));
    assert.ok(content.bodyTa.includes('இன்னும் 10 நிமிடங்களில் (08:00 AM) தொடங்க உள்ளது'));
    assert.equal(content.priority, 'urgent');
  });
});
