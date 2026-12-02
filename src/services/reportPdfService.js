/**
 * Report PDF Generation Service for Mandhiragiri Jothidam
 *
 * Generates clean, paginated, language-consistent PDF reports using pdfmake
 * and static Noto Sans Tamil Regular + Bold Unicode TrueType fonts:
 * 1. Individual Staff Booking & Remuneration Report (A4 Landscape)
 * 2. All Staff Remuneration Summary Report (A4 Landscape)
 */

const path = require('path');
const fs = require('fs');
const pdfmake = require('pdfmake');

const { registerPdfFonts } = require('./pdf/pdfFontRegistry');
const {
  normalizeLanguage,
  getPdfTranslations,
  getStatusLabel,
  getVenueTypeLabel,
} = require('./pdf/pdfTranslations');
const {
  formatINR,
  formatDate,
  formatPeriodRange,
  formatGeneratedTimestamp,
  wrapLongAsciiTokens,
  formatTimeSlotMultiline,
} = require('./pdf/pdfFormatters');
const {
  selectPageOrientation,
  getPageConfig,
  buildReportBanner,
  buildMetadataBox,
  buildSectionHeading,
  buildDataTable,
  buildSummaryCard,
  createBaseDocDefinition,
} = require('./pdf/pdfLayoutEngine');

// Register static Regular + Bold fonts once
registerPdfFonts(pdfmake);

// Ensure Output Reports Directory Exists
const reportsDirectory = path.resolve(__dirname, '..', '..', 'uploads', 'reports');
if (!fs.existsSync(reportsDirectory)) {
  fs.mkdirSync(reportsDirectory, { recursive: true });
}

/**
 * Generates Individual Staff Booking & Remuneration PDF Report
 *
 * @param {object} reportData
 * @param {{ language?: 'en' | 'ta' }} [options]
 * @returns {Promise<{ filePath: string, filename: string, relativeUrl: string, language: 'en' | 'ta' }>}
 */
const generateStaffBookingsPdf = async (reportData, options = {}) => {
  const { staff, dateRange, bookings = [], summary = {} } = reportData;
  const lang = normalizeLanguage(options.language || reportData.language || 'en');
  const t = getPdfTranslations(lang);

  const sanitizedStaffName = (staff.nameEnglish || 'Staff').replace(/[^a-zA-Z0-9]/g, '_');
  const filename = `Mandhiragiri_Staff_Report_${staff.staffId || sanitizedStaffName}_${dateRange.fromDate}_to_${dateRange.toDate}_${lang}.pdf`;
  const filePath = path.join(reportsDirectory, filename);

  const generatedAt = formatGeneratedTimestamp(lang);
  const periodText = formatPeriodRange(dateRange.fromDate, dateRange.toDate, t);

  // Use staff name matching selected language without modifying original database text
  const staffDisplayName =
    lang === 'ta'
      ? staff.nameTamil || staff.nameEnglish || '--'
      : staff.nameEnglish || staff.nameTamil || '--';

  const designationDisplay =
    staff.designation ||
    staff.role ||
    t.defaultPriestRole;

  // Define 12 columns sized cleanly to fit A4 Landscape printable width (793.89pt)
  const columns = [
    { header: t.colSNo, width: 22, minWidth: 20, alignment: 'center' },
    { header: t.colBookingNo, width: 68, minWidth: 56, alignment: 'center' },
    { header: t.colDateTime, width: 64, minWidth: 56, alignment: 'center' },
    { header: t.colDevoteePhone, width: 72, minWidth: 62, alignment: 'left', flexible: true },
    { header: t.colService, width: 74, minWidth: 64, alignment: 'left', flexible: true },
    { header: t.colVenue, width: 76, minWidth: 64, alignment: 'left', flexible: true },
    { header: t.colStatus, width: 66, minWidth: 56, alignment: 'center' },
    { header: t.colRemuneration, width: 58, minWidth: 50, alignment: 'right' },
    { header: t.colAdvance, width: 53, minWidth: 48, alignment: 'right' },
    { header: t.colAdditional, width: 53, minWidth: 48, alignment: 'right' },
    { header: t.colTotalPaid, width: 59, minWidth: 50, alignment: 'right' },
    { header: t.colBalanceDue, width: 59, minWidth: 50, alignment: 'right' },
  ];

  const orientation = selectPageOrientation(columns.length, 'landscape');
  const pageConfig = getPageConfig(orientation);

  const rows = bookings.map((b, idx) => {
    const venueLabel = getVenueTypeLabel(b.venueType, t);
    const locationBase = b.location || b.address || b.area || '--';
    const locationText = venueLabel ? `${locationBase}\n(${venueLabel})` : locationBase;

    const pendingAmount = Number(b.pendingRemuneration || 0);
    const bookingNoText = wrapLongAsciiTokens(b.bookingNumber || '--', 14);
    const timeText = formatTimeSlotMultiline(b.timeSlot);

    return [
      { text: String(idx + 1), style: 'tableCell', alignment: 'center' },
      { text: bookingNoText, style: 'tableCellBold', alignment: 'center' },
      { text: `${formatDate(b.dateKey, lang)}\n${timeText}`, style: 'tableCell', alignment: 'center' },
      {
        text: `${wrapLongAsciiTokens(b.clientName || '--', 16)}\n${b.clientPhone || ''}`,
        style: 'tableCell',
        alignment: 'left',
      },
      {
        text: wrapLongAsciiTokens(b.title || '--', 16),
        style: 'tableCell',
        alignment: 'left',
      },
      {
        text: wrapLongAsciiTokens(locationText, 18),
        style: 'tableCell',
        alignment: 'left',
      },
      { text: getStatusLabel(b.bookingStatus, t), style: 'tableCell', alignment: 'center' },
      { text: formatINR(b.remuneration), style: 'tableCell', alignment: 'right' },
      { text: formatINR(b.advancePaid), style: 'tableCell', alignment: 'right' },
      { text: formatINR(b.additionalPayments), style: 'tableCell', alignment: 'right' },
      { text: formatINR(b.totalPaid), style: 'tableCellGreen', alignment: 'right' },
      {
        text: formatINR(pendingAmount),
        style: pendingAmount > 0 ? 'tableCellRed' : 'tableCellBold',
        alignment: 'right',
      },
    ];
  });

  const content = [
    ...buildReportBanner({
      reportTitle: t.individualReportTitle,
      printableWidth: pageConfig.printableWidth,
      t,
    }),

    buildMetadataBox(
      [
        [t.metaStaffName, staffDisplayName, t.metaPeriod, periodText],
        [t.metaStaffId, staff.staffId || '--', t.metaDesignation, designationDisplay],
        [t.metaPhone, staff.phone || '--', t.metaGeneratedOn, generatedAt],
      ],
      pageConfig.printableWidth
    ),

    buildSectionHeading(t.sectionBookingLedger),

    buildDataTable({
      columns,
      rows,
      printableWidth: pageConfig.printableWidth,
      emptyMessage: t.emptyIndividualBookings,
      paddingX: 2.5,
      paddingY: 4,
    }),

    buildSectionHeading(t.sectionSummaryTotals),

    buildSummaryCard(
      [
        { label: t.sumTotalBookings, value: String(summary.totalBookings || 0), valueStyle: 'summaryValue' },
        { label: t.sumCompleted, value: String(summary.completedBookings || 0), valueStyle: 'summaryValueGold' },
        { label: t.sumTotalRemuneration, value: formatINR(summary.totalRemuneration), valueStyle: 'summaryValue' },
        { label: t.sumTotalPaid, value: formatINR(summary.totalRemunerationPaid), valueStyle: 'summaryValueGreen' },
        {
          label: t.sumTotalPending,
          value: formatINR(summary.totalPendingRemuneration),
          valueStyle: Number(summary.totalPendingRemuneration || 0) > 0 ? 'summaryValueRed' : 'summaryValueGreen',
        },
      ],
      pageConfig.printableWidth
    ),
  ];

  const docDefinition = createBaseDocDefinition({
    orientation,
    tableFontSize: 7.5,
    reportTitle: t.individualReportTitle,
    periodText,
    generatedAt,
    content,
    t,
  });

  const pdfDoc = pdfmake.createPdf(docDefinition);
  await pdfDoc.write(filePath);

  return {
    filePath,
    filename,
    relativeUrl: `/uploads/reports/${filename}`,
    language: lang,
  };
};

/**
 * Generates All Staff Remuneration Summary PDF Report
 *
 * @param {object} reportData
 * @param {{ language?: 'en' | 'ta' }} [options]
 * @returns {Promise<{ filePath: string, filename: string, relativeUrl: string, language: 'en' | 'ta' }>}
 */
const generateAllStaffSummaryPdf = async (reportData, options = {}) => {
  const { dateRange, staffSummaries = [], consolidatedTotals = {} } = reportData;
  const lang = normalizeLanguage(options.language || reportData.language || 'en');
  const t = getPdfTranslations(lang);

  const filename = `Mandhiragiri_All_Staff_Summary_${dateRange.fromDate}_to_${dateRange.toDate}_${lang}.pdf`;
  const filePath = path.join(reportsDirectory, filename);

  const generatedAt = formatGeneratedTimestamp(lang);
  const periodText = formatPeriodRange(dateRange.fromDate, dateRange.toDate, t);

  // Define 10 columns sized cleanly to fit A4 Landscape printable width (793.89pt)
  const columns = [
    { header: t.colSNo, width: 25, minWidth: 22, alignment: 'center' },
    { header: t.colStaffId, width: 62, minWidth: 52, alignment: 'center' },
    { header: t.colStaffName, width: 126, minWidth: 96, alignment: 'left', flexible: true },
    { header: t.colRoleDesignation, width: 102, minWidth: 80, alignment: 'left', flexible: true },
    { header: t.colPhone, width: 69, minWidth: 60, alignment: 'center' },
    { header: t.colAssigned, width: 46, minWidth: 42, alignment: 'center' },
    { header: t.colCompleted, width: 48, minWidth: 44, alignment: 'center' },
    { header: t.colTotalRemuneration, width: 83, minWidth: 68, alignment: 'right' },
    { header: t.colTotalPaidSummary, width: 82, minWidth: 68, alignment: 'right' },
    { header: t.colPendingBalance, width: 83, minWidth: 68, alignment: 'right' },
  ];

  const orientation = selectPageOrientation(columns.length, 'landscape');
  const pageConfig = getPageConfig(orientation);

  const rows = staffSummaries.map((s, idx) => {
    const staffName =
      lang === 'ta'
        ? s.nameTamil || s.nameEnglish || '--'
        : s.nameEnglish || s.nameTamil || '--';
    const roleDesignation = s.designation || s.role || t.defaultStaffRole;
    const pendingVal = Number(s.totalPendingRemuneration || 0);

    return [
      { text: String(idx + 1), style: 'tableCell', alignment: 'center' },
      { text: wrapLongAsciiTokens(s.staffId || '--', 14), style: 'tableCellBold', alignment: 'center' },
      { text: wrapLongAsciiTokens(staffName, 22), style: 'tableCell', alignment: 'left' },
      { text: wrapLongAsciiTokens(roleDesignation, 20), style: 'tableCell', alignment: 'left' },
      { text: s.phone || '--', style: 'tableCell', alignment: 'center' },
      { text: String(s.assignedBookingsCount || 0), style: 'tableCellBold', alignment: 'center' },
      { text: String(s.completedBookingsCount || 0), style: 'tableCellBold', alignment: 'center' },
      { text: formatINR(s.totalRemuneration), style: 'tableCell', alignment: 'right' },
      { text: formatINR(s.totalRemunerationPaid), style: 'tableCellGreen', alignment: 'right' },
      {
        text: formatINR(pendingVal),
        style: pendingVal > 0 ? 'tableCellRed' : 'tableCellBold',
        alignment: 'right',
      },
    ];
  });

  const content = [
    ...buildReportBanner({
      reportTitle: t.allStaffReportTitle,
      printableWidth: pageConfig.printableWidth,
      t,
    }),

    buildMetadataBox(
      [
        [t.metaPeriod, periodText, t.metaGeneratedOn, generatedAt],
        [
          t.metaStaffCount,
          `${consolidatedTotals.totalStaff || 0} ${t.staffMembersUnit}`,
          t.metaOrganization,
          t.organizationName,
        ],
      ],
      pageConfig.printableWidth
    ),

    buildSectionHeading(t.sectionStaffSummaryTable),

    buildDataTable({
      columns,
      rows,
      printableWidth: pageConfig.printableWidth,
      emptyMessage: t.emptyAllStaff,
      paddingX: 3,
      paddingY: 4.5,
    }),

    buildSectionHeading(t.sectionConsolidatedTotals),

    buildSummaryCard(
      [
        { label: t.sumTotalStaff, value: String(consolidatedTotals.totalStaff || 0), valueStyle: 'summaryValue' },
        { label: t.sumTotalBookings, value: String(consolidatedTotals.totalBookings || 0), valueStyle: 'summaryValue' },
        { label: t.sumCompleted, value: String(consolidatedTotals.totalCompleted || 0), valueStyle: 'summaryValueGold' },
        { label: t.sumGrandRemuneration, value: formatINR(consolidatedTotals.grandTotalRemuneration), valueStyle: 'summaryValue' },
        { label: t.sumGrandPaid, value: formatINR(consolidatedTotals.grandTotalPaid), valueStyle: 'summaryValueGreen' },
        {
          label: t.sumGrandPending,
          value: formatINR(consolidatedTotals.grandTotalPending),
          valueStyle: Number(consolidatedTotals.grandTotalPending || 0) > 0 ? 'summaryValueRed' : 'summaryValueGreen',
        },
      ],
      pageConfig.printableWidth
    ),
  ];

  const docDefinition = createBaseDocDefinition({
    orientation,
    tableFontSize: 8,
    reportTitle: t.allStaffReportTitle,
    periodText,
    generatedAt,
    content,
    t,
  });

  const pdfDoc = pdfmake.createPdf(docDefinition);
  await pdfDoc.write(filePath);

  return {
    filePath,
    filename,
    relativeUrl: `/uploads/reports/${filename}`,
    language: lang,
  };
};

module.exports = {
  generateStaffBookingsPdf,
  generateAllStaffSummaryPdf,
};
