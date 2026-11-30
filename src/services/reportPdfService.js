/**
 * Report PDF Generation Service for Mandhiragiri Jothidam
 *
 * Generates professional, branded PDF reports using pdfmake and Noto Sans Tamil:
 * 1. Individual Staff Booking & Remuneration Report (Landscape A4)
 * 2. All Staff Remuneration Summary Report (Landscape A4)
 */

const path = require('path');
const fs = require('fs');
const pdfmake = require('pdfmake');

// 1. Configure Unicode TrueType Fonts with Tamil Support
const fontsDirectory = path.resolve(__dirname, '..', '..', 'assets', 'fonts');
const regularFontPath = path.join(fontsDirectory, 'NotoSansTamil-Regular.ttf');
const boldFontPath = path.join(fontsDirectory, 'NotoSansTamil-Bold.ttf');

const fonts = {
  NotoSansTamil: {
    normal: regularFontPath,
    bold: boldFontPath,
    italics: regularFontPath,
    bolditalics: boldFontPath
  }
};

pdfmake.setFonts(fonts);

// 2. Ensure Output Reports Directory Exists
const reportsDirectory = path.resolve(__dirname, '..', '..', 'uploads', 'reports');
if (!fs.existsSync(reportsDirectory)) {
  fs.mkdirSync(reportsDirectory, { recursive: true });
}

/**
 * Formats a number as Indian Currency (e.g. ₹ 5,000.00)
 */
const formatINR = (amount = 0) => {
  const num = Number(amount || 0);
  return `₹ ${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * Formats a date string (YYYY-MM-DD) to DD/MM/YYYY
 */
const formatDate = (dateStr) => {
  if (!dateStr) return '--';
  const parts = String(dateStr).split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return dateStr;
};

/**
 * Translates booking status to clean Tamil/English label
 */
const getStatusLabel = (status) => {
  switch (String(status).toLowerCase()) {
    case 'completed': return 'நிறைவடைந்தது (Completed)';
    case 'confirmed': return 'உறுதியானது (Confirmed)';
    case 'cancelled': return 'ரத்தானது (Cancelled)';
    case 'pending': return 'நிலுவை (Pending)';
    default: return status || '--';
  }
};

/**
 * Translates settlement status to clean Tamil/English label
 */
const getSettlementLabel = (status) => {
  switch (String(status).toLowerCase()) {
    case 'paid': return 'முழுதும் தீர்க்கப்பட்டது (Paid)';
    case 'partial': return 'பகுதி தீர்க்கப்பட்டது (Partial)';
    case 'pending': return 'நிலுவை (Pending)';
    default: return status || '--';
  }
};

/**
 * Generates Individual Staff Booking & Remuneration PDF Report
 *
 * @param {object} reportData
 * @returns {Promise<{ filePath: string, filename: string, relativeUrl: string }>}
 */
const generateStaffBookingsPdf = async (reportData) => {
  const { staff, dateRange, bookings, summary } = reportData;

  const sanitizedStaffName = (staff.nameEnglish || 'Staff').replace(/[^a-zA-Z0-9]/g, '_');
  const filename = `Mandhiragiri_Staff_Report_${staff.staffId || sanitizedStaffName}_${dateRange.fromDate}_to_${dateRange.toDate}.pdf`;
  const filePath = path.join(reportsDirectory, filename);

  const generatedDateStr = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });

  // Build Table Body
  const tableBody = [
    [
      { text: 'வ.எண்\nS.No', style: 'tableHeader', alignment: 'center' },
      { text: 'முன்பதிவு எண்\nBooking No', style: 'tableHeader', alignment: 'center' },
      { text: 'தேதி & நேரம்\nDate & Time', style: 'tableHeader', alignment: 'center' },
      { text: 'பக்தர் விவரம்\nDevotee & Phone', style: 'tableHeader' },
      { text: 'பூஜை / சேவை\nService Name', style: 'tableHeader' },
      { text: 'இடம்\nVenue / Location', style: 'tableHeader' },
      { text: 'முன்பதிவு நிலை\nStatus', style: 'tableHeader', alignment: 'center' },
      { text: 'ஒப்புக்கொண்ட ஊதியம்\nRemuneration', style: 'tableHeader', alignment: 'right' },
      { text: 'முன்பணம்\nAdvance', style: 'tableHeader', alignment: 'right' },
      { text: 'கூடுதல் பணம்\nAdditional', style: 'tableHeader', alignment: 'right' },
      { text: 'மொத்த வழங்கல்\nTotal Paid', style: 'tableHeader', alignment: 'right' },
      { text: 'நிலுவை தொகை\nBalance Due', style: 'tableHeader', alignment: 'right' }
    ]
  ];

  if (bookings.length === 0) {
    tableBody.push([
      {
        text: 'தேர்ந்தெடுக்கப்பட்ட காலத்தில் முன்பதிவுகள் ஏதுமில்லை (No bookings found for the selected period)',
        colSpan: 12,
        alignment: 'center',
        style: 'emptyRow'
      },
      {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}
    ]);
  } else {
    bookings.forEach((b, idx) => {
      const isEven = idx % 2 === 0;
      const rowFill = isEven ? '#FFFFFF' : '#F8FAFC';

      tableBody.push([
        { text: String(idx + 1), alignment: 'center', style: 'tableCell', fillColor: rowFill },
        { text: b.bookingNumber, style: 'tableCellBold', alignment: 'center', fillColor: rowFill },
        { text: `${formatDate(b.dateKey)}\n${b.timeSlot || '--'}`, style: 'tableCell', alignment: 'center', fillColor: rowFill },
        { text: `${b.clientName || '--'}\n${b.clientPhone || ''}`, style: 'tableCell', fillColor: rowFill },
        { text: b.title || '--', style: 'tableCell', fillColor: rowFill },
        { text: `${b.location || b.area || '--'} (${b.venueType || 'home'})`, style: 'tableCell', fillColor: rowFill },
        { text: getStatusLabel(b.bookingStatus), style: 'tableCellSmall', alignment: 'center', fillColor: rowFill },
        { text: formatINR(b.remuneration), alignment: 'right', style: 'tableCell', fillColor: rowFill },
        { text: formatINR(b.advancePaid), alignment: 'right', style: 'tableCell', fillColor: rowFill },
        { text: formatINR(b.additionalPayments), alignment: 'right', style: 'tableCell', fillColor: rowFill },
        { text: formatINR(b.totalPaid), alignment: 'right', style: 'tableCellBoldGreen', fillColor: rowFill },
        {
          text: formatINR(b.pendingRemuneration),
          alignment: 'right',
          style: b.pendingRemuneration > 0 ? 'tableCellBoldRed' : 'tableCellBold',
          fillColor: rowFill
        }
      ]);
    });
  }

  // Document Definition
  const docDefinition = {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [28, 28, 28, 36],
    defaultStyle: {
      font: 'NotoSansTamil',
      fontSize: 8.5,
      color: '#1E293B',
      lineHeight: 1.2
    },
    styles: {
      brandHeader: { fontSize: 18, bold: true, color: '#074735', alignment: 'center' },
      brandSub: { fontSize: 10, color: '#B08D43', bold: true, alignment: 'center' },
      reportTitle: { fontSize: 13, bold: true, color: '#074735', alignment: 'center', margin: [0, 8, 0, 4] },
      reportSubTitle: { fontSize: 9, color: '#64748B', alignment: 'center', margin: [0, 0, 0, 8] },
      metaBox: { margin: [0, 4, 0, 10] },
      metaLabel: { fontSize: 8.5, bold: true, color: '#074735' },
      metaValue: { fontSize: 8.5, color: '#1E293B' },
      tableHeader: { fontSize: 8, bold: true, color: '#FFFFFF', fillColor: '#074735', margin: [2, 4, 2, 4] },
      tableCell: { fontSize: 8, margin: [2, 3, 2, 3] },
      tableCellSmall: { fontSize: 7, margin: [2, 3, 2, 3] },
      tableCellBold: { fontSize: 8, bold: true, margin: [2, 3, 2, 3] },
      tableCellBoldGreen: { fontSize: 8, bold: true, color: '#059669', margin: [2, 3, 2, 3] },
      tableCellBoldRed: { fontSize: 8, bold: true, color: '#DC2626', margin: [2, 3, 2, 3] },
      emptyRow: { fontSize: 9, color: '#64748B', margin: [4, 12, 4, 12] },
      summaryTitle: { fontSize: 10, bold: true, color: '#074735', margin: [0, 10, 0, 4] },
      summaryLabel: { fontSize: 8.5, bold: true, color: '#334155' },
      summaryValue: { fontSize: 10, bold: true, color: '#074735' },
      summaryValueGold: { fontSize: 10, bold: true, color: '#B08D43' },
      summaryValueRed: { fontSize: 10, bold: true, color: '#DC2626' },
      summaryValueGreen: { fontSize: 10, bold: true, color: '#059669' },
      footerText: { fontSize: 7.5, color: '#94A3B8' }
    },
    header: null,
    footer: (currentPage, pageCount) => ({
      margin: [28, 10, 28, 0],
      columns: [
        { text: `மந்திரகிரி ஜோதிடம் - ரகசிய நிதி ஆவணம் (Confidential)`, style: 'footerText', alignment: 'left' },
        { text: `அறிக்கை உருவாக்கப்பட்ட தேதி: ${generatedDateStr}`, style: 'footerText', alignment: 'center' },
        { text: `பக்கம் ${currentPage} / ${pageCount}`, style: 'footerText', alignment: 'right' }
      ]
    }),
    content: [
      // 1. Branding Header
      { text: 'மந்திரகிரி ஜோதிடம்', style: 'brandHeader' },
      { text: 'MANDHIRAGIRI JOTHIDAM - VEDIC CONSULTANCY & POOJA SERVICES', style: 'brandSub' },
      { text: 'பணியாளர் முன்பதிவு & ஊதிய அறிக்கை (Individual Staff Booking & Remuneration Report)', style: 'reportTitle' },
      {
        canvas: [{ type: 'line', x1: 0, y1: 0, x2: 786, y2: 0, lineWidth: 1.5, lineColor: '#B08D43' }]
      },

      // 2. Metadata Information Box
      {
        style: 'metaBox',
        table: {
          widths: ['16%', '34%', '18%', '32%'],
          body: [
            [
              { text: 'பணியாளர் பெயர் (Staff):', style: 'metaLabel', border: [false, false, false, false] },
              { text: `${staff.nameTamil || staff.nameEnglish} (${staff.nameEnglish || ''})`, style: 'metaValue', border: [false, false, false, false] },
              { text: 'அறிக்கை காலம் (Period):', style: 'metaLabel', border: [false, false, false, false] },
              { text: `${formatDate(dateRange.fromDate)} முதல் ${formatDate(dateRange.toDate)} வரை`, style: 'metaValue', border: [false, false, false, false] }
            ],
            [
              { text: 'பணியாளர் எண் (Staff ID):', style: 'metaLabel', border: [false, false, false, false] },
              { text: staff.staffId || '--', style: 'metaValue', border: [false, false, false, false] },
              { text: 'பதவி (Designation / Role):', style: 'metaLabel', border: [false, false, false, false] },
              { text: `${staff.designation || staff.role || 'Priest'}`, style: 'metaValue', border: [false, false, false, false] }
            ],
            [
              { text: 'தொடர்பு எண் (Phone):', style: 'metaLabel', border: [false, false, false, false] },
              { text: staff.phone || '--', style: 'metaValue', border: [false, false, false, false] },
              { text: 'உருவாக்கப்பட்ட தேதி (Generated):', style: 'metaLabel', border: [false, false, false, false] },
              { text: generatedDateStr, style: 'metaValue', border: [false, false, false, false] }
            ]
          ]
        },
        layout: 'noBorders'
      },

      // 3. Bookings and Remuneration Table
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: [24, 62, 68, 86, 92, 84, 58, 62, 54, 54, 66, 66],
          body: tableBody
        },
        layout: {
          hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length) ? 1 : 0.5,
          vLineWidth: () => 0.5,
          hLineColor: (i, node) => (i === 0 || i === 1 || i === node.table.body.length) ? '#074735' : '#E2E8F0',
          vLineColor: () => '#E2E8F0'
        }
      },

      // 4. Summary Totals Card at Bottom
      {
        unbreakable: true,
        margin: [0, 12, 0, 0],
        table: {
          widths: ['20%', '20%', '20%', '20%', '20%'],
          body: [
            [
              { text: 'மொத்த முன்பதிவுகள்\nTotal Bookings', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' },
              { text: 'நிறைவடைந்தவை\nCompleted', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' },
              { text: 'ஒப்புக்கொண்ட ஊதியம்\nTotal Remuneration', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' },
              { text: 'வழங்கப்பட்ட ஊதியம்\nTotal Paid', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' },
              { text: 'மீதமுள்ள நிலுவை\nTotal Pending', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' }
            ],
            [
              { text: String(summary.totalBookings), style: 'summaryValue', alignment: 'center', fillColor: '#FAF8F5' },
              { text: String(summary.completedBookings), style: 'summaryValueGold', alignment: 'center', fillColor: '#FAF8F5' },
              { text: formatINR(summary.totalRemuneration), style: 'summaryValue', alignment: 'center', fillColor: '#FAF8F5' },
              { text: formatINR(summary.totalRemunerationPaid), style: 'summaryValueGreen', alignment: 'center', fillColor: '#FAF8F5' },
              { text: formatINR(summary.totalPendingRemuneration), style: 'summaryValueRed', alignment: 'center', fillColor: '#FAF8F5' }
            ]
          ]
        },
        layout: {
          hLineWidth: () => 1,
          vLineWidth: () => 1,
          hLineColor: () => '#B08D43',
          vLineColor: () => '#B08D43'
        }
      }
    ]
  };

  const pdfDoc = pdfmake.createPdf(docDefinition);
  await pdfDoc.write(filePath);

  return {
    filePath,
    filename,
    relativeUrl: `/uploads/reports/${filename}`
  };
};

/**
 * Generates All Staff Remuneration Summary PDF Report
 *
 * @param {object} reportData
 * @returns {Promise<{ filePath: string, filename: string, relativeUrl: string }>}
 */
const generateAllStaffSummaryPdf = async (reportData) => {
  const { dateRange, staffSummaries, consolidatedTotals } = reportData;

  const filename = `Mandhiragiri_All_Staff_Summary_${dateRange.fromDate}_to_${dateRange.toDate}.pdf`;
  const filePath = path.join(reportsDirectory, filename);

  const generatedDateStr = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });

  // Build Table Body
  const tableBody = [
    [
      { text: 'வ.எண்\nS.No', style: 'tableHeader', alignment: 'center' },
      { text: 'பணியாளர் எண்\nStaff ID', style: 'tableHeader', alignment: 'center' },
      { text: 'பணியாளர் பெயர்\nStaff Name', style: 'tableHeader' },
      { text: 'பொறுப்பு / பதவி\nRole & Designation', style: 'tableHeader' },
      { text: 'தொடர்பு எண்\nPhone', style: 'tableHeader', alignment: 'center' },
      { text: 'ஒதுக்கப்பட்டவை\nAssigned', style: 'tableHeader', alignment: 'center' },
      { text: 'நிறைவடைந்தவை\nCompleted', style: 'tableHeader', alignment: 'center' },
      { text: 'ஒப்புக்கொண்ட ஊதியம்\nTotal Remuneration', style: 'tableHeader', alignment: 'right' },
      { text: 'வழங்கப்பட்ட தொகை\nTotal Paid', style: 'tableHeader', alignment: 'right' },
      { text: 'நிலுவை தொகை\nPending Balance', style: 'tableHeader', alignment: 'right' }
    ]
  ];

  if (staffSummaries.length === 0) {
    tableBody.push([
      {
        text: 'பணியாளர்கள் விவரங்கள் ஏதுமில்லை (No staff summaries available for this period)',
        colSpan: 10,
        alignment: 'center',
        style: 'emptyRow'
      },
      {}, {}, {}, {}, {}, {}, {}, {}, {}
    ]);
  } else {
    staffSummaries.forEach((s, idx) => {
      const isEven = idx % 2 === 0;
      const rowFill = isEven ? '#FFFFFF' : '#F8FAFC';

      tableBody.push([
        { text: String(idx + 1), alignment: 'center', style: 'tableCell', fillColor: rowFill },
        { text: s.staffId || '--', style: 'tableCellBold', alignment: 'center', fillColor: rowFill },
        { text: `${s.nameTamil || s.nameEnglish}\n(${s.nameEnglish || ''})`, style: 'tableCell', fillColor: rowFill },
        { text: `${s.designation || s.role || 'Staff'}`, style: 'tableCell', fillColor: rowFill },
        { text: s.phone || '--', alignment: 'center', style: 'tableCell', fillColor: rowFill },
        { text: String(s.assignedBookingsCount), alignment: 'center', style: 'tableCellBold', fillColor: rowFill },
        { text: String(s.completedBookingsCount), alignment: 'center', style: 'tableCellBold', fillColor: rowFill },
        { text: formatINR(s.totalRemuneration), alignment: 'right', style: 'tableCell', fillColor: rowFill },
        { text: formatINR(s.totalRemunerationPaid), alignment: 'right', style: 'tableCellBoldGreen', fillColor: rowFill },
        {
          text: formatINR(s.totalPendingRemuneration),
          alignment: 'right',
          style: s.totalPendingRemuneration > 0 ? 'tableCellBoldRed' : 'tableCellBold',
          fillColor: rowFill
        }
      ]);
    });
  }

  const docDefinition = {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [28, 28, 28, 36],
    defaultStyle: {
      font: 'NotoSansTamil',
      fontSize: 8.5,
      color: '#1E293B',
      lineHeight: 1.2
    },
    styles: {
      brandHeader: { fontSize: 18, bold: true, color: '#074735', alignment: 'center' },
      brandSub: { fontSize: 10, color: '#B08D43', bold: true, alignment: 'center' },
      reportTitle: { fontSize: 13, bold: true, color: '#074735', alignment: 'center', margin: [0, 8, 0, 4] },
      metaBox: { margin: [0, 6, 0, 10] },
      metaLabel: { fontSize: 8.5, bold: true, color: '#074735' },
      metaValue: { fontSize: 8.5, color: '#1E293B' },
      tableHeader: { fontSize: 8.5, bold: true, color: '#FFFFFF', fillColor: '#074735', margin: [2, 4, 2, 4] },
      tableCell: { fontSize: 8.5, margin: [2, 4, 2, 4] },
      tableCellBold: { fontSize: 8.5, bold: true, margin: [2, 4, 2, 4] },
      tableCellBoldGreen: { fontSize: 8.5, bold: true, color: '#059669', margin: [2, 4, 2, 4] },
      tableCellBoldRed: { fontSize: 8.5, bold: true, color: '#DC2626', margin: [2, 4, 2, 4] },
      emptyRow: { fontSize: 9, color: '#64748B', margin: [4, 12, 4, 12] },
      summaryLabel: { fontSize: 8.5, bold: true, color: '#334155' },
      summaryValue: { fontSize: 10, bold: true, color: '#074735' },
      summaryValueGold: { fontSize: 10, bold: true, color: '#B08D43' },
      summaryValueRed: { fontSize: 10, bold: true, color: '#DC2626' },
      summaryValueGreen: { fontSize: 10, bold: true, color: '#059669' },
      footerText: { fontSize: 7.5, color: '#94A3B8' }
    },
    footer: (currentPage, pageCount) => ({
      margin: [28, 10, 28, 0],
      columns: [
        { text: `மந்திரகிரி ஜோதிடம் - ரகசிய நிதி ஆவணம் (Confidential)`, style: 'footerText', alignment: 'left' },
        { text: `அறிக்கை உருவாக்கப்பட்ட தேதி: ${generatedDateStr}`, style: 'footerText', alignment: 'center' },
        { text: `பக்கம் ${currentPage} / ${pageCount}`, style: 'footerText', alignment: 'right' }
      ]
    }),
    content: [
      { text: 'மந்திரகிரி ஜோதிடம்', style: 'brandHeader' },
      { text: 'MANDHIRAGIRI JOTHIDAM - VEDIC CONSULTANCY & POOJA SERVICES', style: 'brandSub' },
      { text: 'அனைத்து பணியாளர் ஊதிய சுருக்க அறிக்கை (All Staff Remuneration Summary Report)', style: 'reportTitle' },
      {
        canvas: [{ type: 'line', x1: 0, y1: 0, x2: 786, y2: 0, lineWidth: 1.5, lineColor: '#B08D43' }]
      },

      {
        style: 'metaBox',
        table: {
          widths: ['18%', '32%', '18%', '32%'],
          body: [
            [
              { text: 'அறிக்கை காலம் (Period):', style: 'metaLabel', border: [false, false, false, false] },
              { text: `${formatDate(dateRange.fromDate)} முதல் ${formatDate(dateRange.toDate)} வரை`, style: 'metaValue', border: [false, false, false, false] },
              { text: 'உருவாக்கப்பட்ட தேதி (Generated):', style: 'metaLabel', border: [false, false, false, false] },
              { text: generatedDateStr, style: 'metaValue', border: [false, false, false, false] }
            ],
            [
              { text: 'பணியாளர்கள் எண்ணிக்கை:', style: 'metaLabel', border: [false, false, false, false] },
              { text: `${consolidatedTotals.totalStaff} நபர்கள் (Staff Members)`, style: 'metaValue', border: [false, false, false, false] },
              { text: 'நிறுவனம் (Organization):', style: 'metaLabel', border: [false, false, false, false] },
              { text: 'மந்திரகிரி ஜோதிட பீடம் (Mandhiragiri Peedam)', style: 'metaValue', border: [false, false, false, false] }
            ]
          ]
        },
        layout: 'noBorders'
      },

      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          widths: [28, 56, 120, 100, 75, 50, 50, 95, 95, 95],
          body: tableBody
        },
        layout: {
          hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length) ? 1 : 0.5,
          vLineWidth: () => 0.5,
          hLineColor: (i, node) => (i === 0 || i === 1 || i === node.table.body.length) ? '#074735' : '#E2E8F0',
          vLineColor: () => '#E2E8F0'
        }
      },

      // Consolidated Summary Totals Card
      {
        unbreakable: true,
        margin: [0, 14, 0, 0],
        table: {
          widths: ['15%', '15%', '23%', '23%', '24%'],
          body: [
            [
              { text: 'மொத்த பணியாளர்கள்\nTotal Staff', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' },
              { text: 'மொத்த முன்பதிவுகள்\nTotal Bookings', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' },
              { text: 'மொத்த ஊதியப் பொறுப்பு\nTotal Remuneration', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' },
              { text: 'வழங்கப்பட்ட தொகை\nTotal Paid', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' },
              { text: 'மொத்த நிலுவைத் தொகை\nTotal Pending Due', style: 'summaryLabel', alignment: 'center', fillColor: '#FAF8F5' }
            ],
            [
              { text: String(consolidatedTotals.totalStaff), style: 'summaryValue', alignment: 'center', fillColor: '#FAF8F5' },
              { text: String(consolidatedTotals.totalBookings), style: 'summaryValue', alignment: 'center', fillColor: '#FAF8F5' },
              { text: formatINR(consolidatedTotals.grandTotalRemuneration), style: 'summaryValue', alignment: 'center', fillColor: '#FAF8F5' },
              { text: formatINR(consolidatedTotals.grandTotalPaid), style: 'summaryValueGreen', alignment: 'center', fillColor: '#FAF8F5' },
              { text: formatINR(consolidatedTotals.grandTotalPending), style: 'summaryValueRed', alignment: 'center', fillColor: '#FAF8F5' }
            ]
          ]
        },
        layout: {
          hLineWidth: () => 1,
          vLineWidth: () => 1,
          hLineColor: () => '#B08D43',
          vLineColor: () => '#B08D43'
        }
      }
    ]
  };

  const pdfDoc = pdfmake.createPdf(docDefinition);
  await pdfDoc.write(filePath);

  return {
    filePath,
    filename,
    relativeUrl: `/uploads/reports/${filename}`
  };
};

module.exports = {
  generateStaffBookingsPdf,
  generateAllStaffSummaryPdf,
};
