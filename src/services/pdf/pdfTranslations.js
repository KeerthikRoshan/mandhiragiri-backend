/**
 * PDF Report Translations Helper
 *
 * Strict language separation:
 * - 'en': Pure English headings, labels, statuses, dates, and footers.
 * - 'ta': Pure natural Tamil headings, labels, statuses, dates, and footers.
 *
 * Original database names (devotee names, pooja titles, staff names, venues)
 * are preserved as stored in the database without machine translation.
 */

const normalizeLanguage = (lang) => {
  if (!lang) return 'en';
  const normalized = String(lang).trim().toLowerCase();
  return normalized.startsWith('ta') ? 'ta' : 'en';
};

const TRANSLATIONS = {
  en: {
    lang: 'en',
    brandName: 'MANDHIRAGIRI JOTHIDAM',
    brandSub: 'VEDIC CONSULTANCY & POOJA SERVICES',
    organizationName: 'Mandhiragiri Peedam',
    confidentialFooter: 'Mandhiragiri Jothidam - Confidential Financial Report',
    generatedLabel: 'Generated',
    pageOf: (current, total) => `Page ${current} of ${total}`,
    periodSeparator: 'to',

    // Report Titles
    individualReportTitle: 'Individual Staff Booking & Remuneration Report',
    allStaffReportTitle: 'All Staff Remuneration Summary Report',

    // Section Headings
    sectionStaffDetails: 'Staff & Reporting Period Details',
    sectionPeriodSummary: 'Reporting Overview',
    sectionBookingLedger: 'Booking & Remuneration Details',
    sectionStaffSummaryTable: 'Staff Remuneration Breakdown',
    sectionSummaryTotals: 'Remuneration Summary',
    sectionConsolidatedTotals: 'Consolidated Totals',

    // Metadata Labels
    metaStaffName: 'Staff Name:',
    metaStaffId: 'Staff ID:',
    metaDesignation: 'Designation / Role:',
    metaPhone: 'Phone:',
    metaPeriod: 'Report Period:',
    metaGeneratedOn: 'Generated On:',
    metaStaffCount: 'Staff Members:',
    metaOrganization: 'Organization:',
    metaCurrency: 'Currency:',
    currencyLabel: 'INR (₹)',
    staffMembersUnit: 'Members',
    defaultStaffRole: 'Staff',
    defaultPriestRole: 'Priest',

    // Individual Staff Table Headers
    colSNo: 'S.No',
    colBookingNo: 'Booking\nNo',
    colDateTime: 'Date &\nTime',
    colDevoteePhone: 'Devotee &\nPhone',
    colService: 'Pooja /\nService',
    colVenue: 'Venue /\nLocation',
    colStatus: 'Status',
    colRemuneration: 'Agreed\nPay',
    colAdvance: 'Advance',
    colAdditional: 'Additional',
    colTotalPaid: 'Total\nPaid',
    colBalanceDue: 'Balance\nDue',

    // All Staff Summary Table Headers
    colStaffId: 'Staff ID',
    colStaffName: 'Staff Name',
    colRoleDesignation: 'Role & Designation',
    colPhone: 'Phone',
    colAssigned: 'Assigned',
    colCompleted: 'Completed',
    colTotalRemuneration: 'Total\nRemuneration',
    colTotalPaidSummary: 'Total Paid',
    colPendingBalance: 'Pending\nBalance',

    // Empty States
    emptyIndividualBookings: 'No bookings found for the selected staff member and period.',
    emptyAllStaff: 'No staff records available for the selected reporting period.',

    // Summary Cards Labels
    sumTotalBookings: 'Total Bookings',
    sumCompleted: 'Completed',
    sumTotalRemuneration: 'Total Remuneration',
    sumTotalPaid: 'Total Paid',
    sumTotalPending: 'Total Pending',
    sumTotalStaff: 'Total Staff',
    sumGrandRemuneration: 'Total Remuneration',
    sumGrandPaid: 'Total Paid',
    sumGrandPending: 'Total Pending Due',

    // Booking Statuses
    statusCompleted: 'Completed',
    statusConfirmed: 'Confirmed',
    statusCancelled: 'Cancelled',
    statusPending: 'Pending',

    // Venue Types
    venueHome: 'Home',
    venueTemple: 'Temple',
    venueHall: 'Hall',
    venueOther: 'Other',

    // Settlement Statuses
    settlementPaid: 'Paid',
    settlementPartial: 'Partial',
    settlementPending: 'Pending',
  },

  ta: {
    lang: 'ta',
    brandName: 'மந்திரகிரி ஜோதிடம்',
    brandSub: 'வேத ஆலோசனை மற்றும் பூஜை சேவைகள்',
    organizationName: 'ஸ்ரீ மந்திரகிரி ஜோதிட பீடம்',
    confidentialFooter: 'மந்திரகிரி ஜோதிடம் - ரகசிய நிதி அறிக்கை',
    generatedLabel: 'உருவாக்கிய தேதி',
    pageOf: (current, total) => `பக்கம் ${current} / ${total}`,
    periodSeparator: 'முதல்',
    periodSuffix: 'வரை',

    // Report Titles
    individualReportTitle: 'பணியாளர் முன்பதிவு மற்றும் ஊதிய அறிக்கை',
    allStaffReportTitle: 'அனைத்துப் பணியாளர்கள் ஊதிய சுருக்க அறிக்கை',

    // Section Headings
    sectionStaffDetails: 'பணியாளர் மற்றும் அறிக்கை விவரங்கள்',
    sectionPeriodSummary: 'அறிக்கை விவரம்',
    sectionBookingLedger: 'முன்பதிவு மற்றும் ஊதியப் பட்டியல்',
    sectionStaffSummaryTable: 'பணியாளர் வாரியான ஊதிய விவரம்',
    sectionSummaryTotals: 'மொத்த ஊதியச் சுருக்கம்',
    sectionConsolidatedTotals: 'ஒருங்கிணைந்த மொத்தத் தொகை',

    // Metadata Labels
    metaStaffName: 'பணியாளர் பெயர்:',
    metaStaffId: 'பணியாளர் எண்:',
    metaDesignation: 'பதவி / பொறுப்பு:',
    metaPhone: 'தொடர்பு எண்:',
    metaPeriod: 'அறிக்கை காலம்:',
    metaGeneratedOn: 'உருவாக்கிய தேதி:',
    metaStaffCount: 'பணியாளர்கள்:',
    metaOrganization: 'நிறுவனம்:',
    metaCurrency: 'நாணயம்:',
    currencyLabel: 'ரூபாய் (₹)',
    staffMembersUnit: 'நபர்கள்',
    defaultStaffRole: 'பணியாளர்',
    defaultPriestRole: 'புரோகிதர்',

    // Individual Staff Table Headers (sized cleanly for table widths without mid-word breaks)
    colSNo: 'எண்',
    colBookingNo: 'முன்பதிவு\nஎண்',
    colDateTime: 'தேதி &\nநேரம்',
    colDevoteePhone: 'பக்தர் &\nஅலைபேசி',
    colService: 'பூஜை /\nசேவை',
    colVenue: 'நடைபெறும்\nஇடம்',
    colStatus: 'நிலை',
    colRemuneration: 'நிர்ணய\nஊதியம்',
    colAdvance: 'முன்பணம்',
    colAdditional: 'கூடுதல்\nபணம்',
    colTotalPaid: 'மொத்த\nவழங்கல்',
    colBalanceDue: 'நிலுவை\nதொகை',

    // All Staff Summary Table Headers
    colStaffId: 'பணியாளர்\nஎண்',
    colStaffName: 'பணியாளர் பெயர்',
    colRoleDesignation: 'பதவி / பொறுப்பு',
    colPhone: 'தொடர்பு எண்',
    colAssigned: 'ஒதுக்கீடு',
    colCompleted: 'நிறைவு',
    colTotalRemuneration: 'மொத்த\nஊதியம்',
    colTotalPaidSummary: 'வழங்கிய\nதொகை',
    colPendingBalance: 'நிலுவை\nதொகை',

    // Empty States
    emptyIndividualBookings: 'தேர்ந்தெடுக்கப்பட்ட கால அளவில் முன்பதிவுகள் ஏதுமில்லை.',
    emptyAllStaff: 'தேர்ந்தெடுக்கப்பட்ட கால அளவில் பணியாளர் விவரங்கள் ஏதுமில்லை.',

    // Summary Cards Labels
    sumTotalBookings: 'மொத்த முன்பதிவுகள்',
    sumCompleted: 'நிறைவடைந்தவை',
    sumTotalRemuneration: 'நிர்ணய ஊதியம்',
    sumTotalPaid: 'வழங்கிய ஊதியம்',
    sumTotalPending: 'நிலுவை ஊதியம்',
    sumTotalStaff: 'மொத்த பணியாளர்கள்',
    sumGrandRemuneration: 'மொத்த ஊதியப் பொறுப்பு',
    sumGrandPaid: 'மொத்த வழங்கிய தொகை',
    sumGrandPending: 'மொத்த நிலுவை தொகை',

    // Booking Statuses
    statusCompleted: 'நிறைவடைந்தது',
    statusConfirmed: 'உறுதியானது',
    statusCancelled: 'ரத்தானது',
    statusPending: 'நிலுவை',

    // Venue Types
    venueHome: 'இல்லம்',
    venueTemple: 'கோவில்',
    venueHall: 'மண்டபம்',
    venueOther: 'மற்றவை',

    // Settlement Statuses
    settlementPaid: 'தீர்க்கப்பட்டது',
    settlementPartial: 'பகுதி வழங்கல்',
    settlementPending: 'நிலுவை',
  },
};

const getPdfTranslations = (lang) => {
  const key = normalizeLanguage(lang);
  return TRANSLATIONS[key];
};

const getStatusLabel = (status, t) => {
  switch (String(status || '').toLowerCase()) {
    case 'completed': return t.statusCompleted;
    case 'confirmed': return t.statusConfirmed;
    case 'cancelled': return t.statusCancelled;
    case 'pending': return t.statusPending;
    default: return status || '--';
  }
};

const getVenueTypeLabel = (venueType, t) => {
  switch (String(venueType || '').toLowerCase()) {
    case 'home': return t.venueHome;
    case 'temple': return t.venueTemple;
    case 'hall': return t.venueHall;
    case 'other': return t.venueOther;
    default: return venueType || '';
  }
};

const getSettlementLabel = (status, t) => {
  switch (String(status || '').toLowerCase()) {
    case 'paid': return t.settlementPaid;
    case 'partial': return t.settlementPartial;
    case 'pending': return t.settlementPending;
    default: return status || '--';
  }
};

module.exports = {
  normalizeLanguage,
  getPdfTranslations,
  getStatusLabel,
  getVenueTypeLabel,
  getSettlementLabel,
};
