/**
 * Report Model for Mandhiragiri Jothidam
 *
 * Provides database queries for:
 * 1. Individual Staff Booking & Remuneration Report
 * 2. All Staff Remuneration Summary Report
 *
 * Implements strict financial segregation:
 * - Uses individual staff remuneration from booking_priests.priest_pay where available.
 * - Verifies payments through booking_transactions (party='PRIEST').
 * - Avoids double-counting advances and additional payments.
 */

const { pool } = require('../config/database');

/**
 * Retrieves detailed booking and remuneration data for an individual staff member.
 *
 * @param {object} params
 * @param {string|number} params.staffId - Staff ID (internal id or staff_id code like PR001)
 * @param {string} params.fromDate - Start date (YYYY-MM-DD)
 * @param {string} params.toDate - End date (YYYY-MM-DD)
 * @param {string} [params.status] - Optional booking status filter ('all', 'completed', 'confirmed', 'pending', 'cancelled')
 * @param {string} [params.remunerationStatus] - Optional settlement filter ('all', 'paid', 'partial', 'pending')
 * @returns {Promise<object>} Report data payload
 */
const getStaffBookingsReportData = async ({ staffId, fromDate, toDate, status, remunerationStatus }) => {
  // 1. Fetch Staff Member Details
  const [staffRows] = await pool.query(
    `SELECT id, staff_id, name_english, name_tamil, phone, staff_role, designation, avatar_url
     FROM staff
     WHERE id = ? OR staff_id = ?
     LIMIT 1`,
    [staffId, staffId]
  );

  if (!staffRows || staffRows.length === 0) {
    return { notFound: true, message: 'Staff member not found' };
  }

  const staff = staffRows[0];
  const targetStaffId = Number(staff.id);
  const targetStaffCode = String(staff.staff_id);

  // 2. Fetch Bookings for this Staff in Date Range
  const whereConditions = [
    'b.is_deleted = 0',
    'b.date_key BETWEEN ? AND ?',
    '(bp.staff_id = ? OR (b.priest_id = ? AND bp.id IS NULL) OR (b.priest_id = ? AND bp.id IS NULL))'
  ];
  const queryParams = [fromDate, toDate, targetStaffId, String(targetStaffId), targetStaffCode];

  if (status && status !== 'all') {
    whereConditions.push('b.status = ?');
    queryParams.push(status);
  }

  const bookingsQuery = `
    SELECT
      b.id AS booking_id,
      b.booking_number,
      b.priest_id,
      COALESCE(bp.is_primary, CASE WHEN b.priest_id = ? OR b.priest_id = ? THEN 1 ELSE 0 END) AS is_primary,
      CAST(b.date_key AS CHAR) AS date_key,
      b.start_time,
      b.end_time,
      b.duration_minutes,
      b.time_slot,
      b.title,
      b.category,
      b.category_label_tamil,
      b.client_name,
      b.client_phone,
      b.alternate_phone,
      b.venue_type,
      b.location,
      b.address,
      b.area,
      b.pincode,
      b.status AS booking_status,
      COALESCE(bp.priest_pay, b.priest_total_pay, 0) AS staff_remuneration,
      COALESCE(bp.advance_paid, b.priest_advance_paid, 0) AS initial_advance_paid,
      b.created_at
    FROM bookings b
    LEFT JOIN booking_priests bp ON bp.booking_id = b.id AND bp.staff_id = ?
    WHERE ${whereConditions.join(' AND ')}
    ORDER BY b.date_key ASC, b.start_time ASC, b.id ASC;
  `;

  // Prepend primary detection parameters and targetStaffId for the LEFT JOIN bp.staff_id = ?
  const [bookingRows] = await pool.query(bookingsQuery, [String(targetStaffId), targetStaffCode, targetStaffId, ...queryParams]);

  if (!bookingRows || bookingRows.length === 0) {
    return {
      staff: {
        id: String(staff.id),
        staffId: staff.staff_id,
        nameEnglish: staff.name_english,
        nameTamil: staff.name_tamil,
        phone: staff.phone,
        role: staff.staff_role,
        designation: staff.designation,
      },
      dateRange: { fromDate, toDate },
      bookings: [],
      summary: {
        totalBookings: 0,
        completedBookings: 0,
        totalRemuneration: 0,
        totalRemunerationPaid: 0,
        totalPendingRemuneration: 0,
      }
    };
  }

  const bookingIds = bookingRows.map(b => b.booking_id);

  // 3. Fetch Transaction Records for these Bookings & this Staff to prevent double counting
  const [transactionRows] = await pool.query(
    `SELECT
       booking_id,
       staff_id,
       transaction_type,
       amount,
       payment_method,
       paid_at,
       notes
     FROM booking_transactions
     WHERE party = 'PRIEST'
       AND booking_id IN (?)
       AND (staff_id = ? OR staff_id IS NULL)
     ORDER BY paid_at ASC, id ASC`,
    [bookingIds, targetStaffId]
  );

  // Group transactions by booking_id
  const txByBooking = {};
  for (const tx of transactionRows) {
    if (!txByBooking[tx.booking_id]) {
      txByBooking[tx.booking_id] = [];
    }
    txByBooking[tx.booking_id].push(tx);
  }

  // 4. Map Each Booking with Verified Remuneration & Disbursed Payments
  const processedBookings = [];

  for (const b of bookingRows) {
    const remuneration = Number(b.staff_remuneration || 0);
    const initialAdv = Number(b.initial_advance_paid || 0);
    const rawTxs = txByBooking[b.booking_id] || [];

    // Primary priest owns legacy/initial NULL staff_id transactions; assistants only own explicit staff_id records
    const isPrimary = Number(b.is_primary) === 1 || String(b.priest_id) === targetStaffCode || String(b.priest_id) === String(targetStaffId);
    const txs = isPrimary
      ? rawTxs.filter(t => t.staff_id === targetStaffId || t.staff_id === null)
      : rawTxs.filter(t => Number(t.staff_id) === targetStaffId);

    let advancePaid = 0;
    let additionalPayments = 0;

    if (txs.length > 0) {
      // Calculate strictly from ledger entries
      for (const tx of txs) {
        const amt = Number(tx.amount || 0);
        if (tx.transaction_type === 'ADVANCE') {
          advancePaid += amt;
        } else {
          additionalPayments += amt;
        }
      }
    } else {
      // Fallback to initial recorded advance if no explicit transaction row
      advancePaid = initialAdv;
    }

    const totalPaid = Number((advancePaid + additionalPayments).toFixed(2));
    const pendingRemuneration = Math.max(0, Number((remuneration - totalPaid).toFixed(2)));

    let calculatedStatus = 'pending';
    if (remuneration > 0 && pendingRemuneration <= 0) {
      calculatedStatus = 'paid';
    } else if (totalPaid > 0 && pendingRemuneration > 0) {
      calculatedStatus = 'partial';
    }

    // Remuneration status filtering if requested
    if (remunerationStatus && remunerationStatus !== 'all') {
      if (remunerationStatus === 'paid' && calculatedStatus !== 'paid') continue;
      if ((remunerationStatus === 'partial' || remunerationStatus === 'partially_paid') && calculatedStatus !== 'partial') continue;
      if (remunerationStatus === 'pending' && calculatedStatus !== 'pending') continue;
    }

    // Format display time
    let formattedTime = b.time_slot || '';
    if (!formattedTime && b.start_time) {
      formattedTime = b.end_time ? `${b.start_time.slice(0, 5)} - ${b.end_time.slice(0, 5)}` : b.start_time.slice(0, 5);
    }

    processedBookings.push({
      bookingId: String(b.booking_id),
      bookingNumber: b.booking_number,
      dateKey: b.date_key,
      timeSlot: formattedTime,
      startTime: b.start_time,
      endTime: b.end_time,
      title: b.title,
      category: b.category,
      categoryLabelTamil: b.category_label_tamil,
      clientName: b.client_name,
      clientPhone: b.client_phone,
      alternatePhone: b.alternate_phone,
      venueType: b.venue_type,
      location: b.location || b.address || b.area || 'சென்னை (Chennai)',
      address: b.address,
      area: b.area,
      pincode: b.pincode,
      bookingStatus: b.booking_status,
      remuneration,
      advancePaid,
      additionalPayments,
      totalPaid,
      pendingRemuneration,
      settlementStatus: calculatedStatus,
    });
  }

  // 5. Aggregate Summary Totals
  const totalBookings = processedBookings.length;
  const completedBookings = processedBookings.filter(b => b.bookingStatus === 'completed').length;
  const totalRemuneration = Number(processedBookings.reduce((sum, b) => sum + b.remuneration, 0).toFixed(2));
  const totalRemunerationPaid = Number(processedBookings.reduce((sum, b) => sum + b.totalPaid, 0).toFixed(2));
  const totalPendingRemuneration = Number(processedBookings.reduce((sum, b) => sum + b.pendingRemuneration, 0).toFixed(2));

  return {
    staff: {
      id: String(staff.id),
      staffId: staff.staff_id,
      nameEnglish: staff.name_english,
      nameTamil: staff.name_tamil,
      phone: staff.phone,
      role: staff.staff_role,
      designation: staff.designation,
    },
    dateRange: { fromDate, toDate },
    bookings: processedBookings,
    summary: {
      totalBookings,
      completedBookings,
      totalRemuneration,
      totalRemunerationPaid,
      totalPendingRemuneration,
    }
  };
};

/**
 * Retrieves consolidated remuneration summary for all staff members across a date range.
 *
 * @param {object} params
 * @param {string} params.fromDate - Start date (YYYY-MM-DD)
 * @param {string} params.toDate - End date (YYYY-MM-DD)
 * @param {string} [params.staffRole] - Optional filter ('all', 'priest', 'assistant')
 * @returns {Promise<object>} Consolidated report payload
 */
const getAllStaffSummaryReportData = async ({ fromDate, toDate, staffRole }) => {
  // 1. Fetch Staff Members
  const staffWhere = ["status = 'ACTIVE'"];
  const staffParams = [];

  if (staffRole && staffRole !== 'all') {
    staffWhere.push('staff_role = ?');
    staffParams.push(staffRole);
  }

  const [staffList] = await pool.query(
    `SELECT id, staff_id, name_english, name_tamil, phone, staff_role, designation
     FROM staff
     WHERE ${staffWhere.join(' AND ')}
     ORDER BY staff_role ASC, id ASC`,
    staffParams
  );

  if (!staffList || staffList.length === 0) {
    return {
      dateRange: { fromDate, toDate },
      staffSummaries: [],
      consolidatedTotals: {
        totalStaff: 0,
        totalBookings: 0,
        totalCompleted: 0,
        grandTotalRemuneration: 0,
        grandTotalPaid: 0,
        grandTotalPending: 0,
      }
    };
  }

  const staffSummaries = [];
  let grandTotalBookings = 0;
  let grandTotalCompleted = 0;
  let grandTotalRemuneration = 0;
  let grandTotalPaid = 0;
  let grandTotalPending = 0;

  // 2. Compute Metrics for Each Staff Member
  for (const staff of staffList) {
    const reportData = await getStaffBookingsReportData({
      staffId: staff.id,
      fromDate,
      toDate,
      status: 'all',
      remunerationStatus: 'all'
    });

    const sum = reportData.summary;

    staffSummaries.push({
      id: String(staff.id),
      staffId: staff.staff_id,
      nameEnglish: staff.name_english,
      nameTamil: staff.name_tamil,
      role: staff.staff_role,
      designation: staff.designation,
      phone: staff.phone,
      assignedBookingsCount: sum.totalBookings,
      completedBookingsCount: sum.completedBookings,
      totalRemuneration: sum.totalRemuneration,
      totalRemunerationPaid: sum.totalRemunerationPaid,
      totalPendingRemuneration: sum.totalPendingRemuneration,
    });

    grandTotalBookings += sum.totalBookings;
    grandTotalCompleted += sum.completedBookings;
    grandTotalRemuneration += sum.totalRemuneration;
    grandTotalPaid += sum.totalRemunerationPaid;
    grandTotalPending += sum.totalPendingRemuneration;
  }

  return {
    dateRange: { fromDate, toDate },
    staffSummaries,
    consolidatedTotals: {
      totalStaff: staffList.length,
      totalBookings: grandTotalBookings,
      totalCompleted: grandTotalCompleted,
      grandTotalRemuneration: Number(grandTotalRemuneration.toFixed(2)),
      grandTotalPaid: Number(grandTotalPaid.toFixed(2)),
      grandTotalPending: Number(grandTotalPending.toFixed(2)),
    }
  };
};

module.exports = {
  getStaffBookingsReportData,
  getAllStaffSummaryReportData,
};
