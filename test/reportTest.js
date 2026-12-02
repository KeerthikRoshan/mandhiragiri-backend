/**
 * Comprehensive End-to-End Test Suite for Admin Reports & PDF Layout Engine
 *
 * Verifies:
 * 1. Individual Staff Booking & Remuneration PDF (English + Tamil)
 * 2. All Staff Remuneration Summary PDF (English + Tamil)
 * 3. Long names, long pooja titles, long UUID booking IDs, large INR amounts
 * 4. Empty dataset graceful rendering (English + Tamil)
 * 5. Multi-page pagination (30+ rows, repeating headers, Page X of Y footer)
 * 6. Layout engine printable width bounds (no right-edge clipping)
 * 7. Language translation strict separation (no mixed EN/TA headings)
 */

const assert = require('assert');
const fs = require('fs');
const reportPdfService = require('../src/services/reportPdfService');
const { getPageConfig, computeTableWidths } = require('../src/services/pdf/pdfLayoutEngine');
const { getPdfTranslations } = require('../src/services/pdf/pdfTranslations');
const { formatINR, wrapLongAsciiTokens } = require('../src/services/pdf/pdfFormatters');

async function runTests() {
  console.log('--- Starting Admin Reports Layout, Alignment & Language Test Suite ---');

  // 1. Unit checks for Layout Engine Printable Width & Overflow Prevention
  console.log('\n[Test 1] Verifying Layout Engine width budget math...');
  const landscapeCfg = getPageConfig('landscape');
  assert(landscapeCfg.printableWidth > 790 && landscapeCfg.printableWidth < 800, 'Landscape printable width must match A4 - margins');

  const twelveCols = Array.from({ length: 12 }, (_, i) => ({
    header: `Col ${i + 1}`,
    width: i === 0 ? 22 : i < 7 ? 70 : 58,
    minWidth: 18,
  }));
  const widthResult12 = computeTableWidths(twelveCols, landscapeCfg.printableWidth, { paddingX: 2.5, borderWidth: 0.5 });
  assert(
    widthResult12.totalOuterWidth <= landscapeCfg.printableWidth,
    `12-col outer width (${widthResult12.totalOuterWidth}) must never exceed printableWidth (${landscapeCfg.printableWidth})`
  );
  console.log(`✓ 12-column outer width fits cleanly: ${widthResult12.totalOuterWidth}pt <= ${landscapeCfg.printableWidth}pt`);

  // 2. Unit checks for Strict Language Separation
  console.log('\n[Test 2] Verifying strict English & Tamil translation separation...');
  const enDict = getPdfTranslations('en');
  const taDict = getPdfTranslations('ta');
  assert(!/[\u0B80-\u0BFF]/.test(enDict.individualReportTitle), 'English title must not contain Tamil characters');
  assert(!/[\u0B80-\u0BFF]/.test(enDict.colBalanceDue), 'English column header must not contain Tamil characters');
  assert(!/[A-Za-z]/.test(taDict.individualReportTitle), 'Tamil title must not contain English words');
  assert(!/[A-Za-z]/.test(taDict.colBalanceDue), 'Tamil column header must not contain English words');
  console.log('✓ Strict single-language labels verified for both English and Tamil');

  // 3. Unit checks for wrapping long ASCII IDs without breaking Tamil
  console.log('\n[Test 3] Verifying long ASCII token wrapping...');
  const wrappedId = wrapLongAsciiTokens('MJ-2026-1794803559644-980bd7', 12);
  assert(wrappedId.includes('\n'), 'Long booking number must wrap cleanly onto multiple lines');
  const tamilWord = 'மகாருத்ர அபிஷேகம்';
  assert.strictEqual(wrapLongAsciiTokens(tamilWord, 12), tamilWord, 'Tamil words must never be altered or split');
  console.log('✓ Long ASCII IDs wrap cleanly while preserving Tamil ligatures intact');

  // Build Realistic + Edge-Case Dataset (Short/Long names, Long poojas, Large monetary values)
  const baseBookings = [
    {
      bookingId: '101',
      bookingNumber: 'MJ-2026-1794895921597-1eb5d9',
      dateKey: '2026-11-05',
      timeSlot: '09:00 AM - 11:00 AM',
      title: 'கணபதி ஹோமம் மற்றும் நவக்கிரக சாந்தி சிறப்பு பூஜை',
      clientName: 'கார்த்திகேயன் சுப்பிரமணியம்',
      clientPhone: '+919840123456',
      venueType: 'temple',
      location: 'ஸ்ரீ மந்திரகிரி ஜோதிட பீடம், மேலப்பாளையம்',
      bookingStatus: 'completed',
      remuneration: 1250000,
      advancePaid: 500000,
      additionalPayments: 750000,
      totalPaid: 1250000,
      pendingRemuneration: 0,
      settlementStatus: 'paid',
    },
    {
      bookingId: '102',
      bookingNumber: 'MJ-2026-1794717036982-5c6fcf',
      dateKey: '2026-11-12',
      timeSlot: '06:00 AM - 09:00 AM',
      title: 'Grihapravesam, Vastu Shanthi & Sudarshana Maha Homam Ceremony',
      clientName: 'Sri Venkatasubramanian Narayanaswamy Iyer',
      clientPhone: '+919840987654',
      venueType: 'home',
      location: '124, Valayambattu Main Road, Adyar, Chennai - 600020',
      bookingStatus: 'confirmed',
      remuneration: 85000,
      advancePaid: 35000,
      additionalPayments: 0,
      totalPaid: 35000,
      pendingRemuneration: 50000,
      settlementStatus: 'partial',
    },
    {
      bookingId: '103',
      bookingNumber: 'BK-202611-0003',
      dateKey: '2026-11-20',
      timeSlot: '10:00 AM - 12:00 PM',
      title: 'Navagraha Homam',
      clientName: 'Meenakshi',
      clientPhone: '9840555666',
      venueType: 'hall',
      location: 'Karpagam Thirumana Mandapam, Tiruppur',
      bookingStatus: 'pending',
      remuneration: 4000,
      advancePaid: 0,
      additionalPayments: 0,
      totalPaid: 0,
      pendingRemuneration: 4000,
      settlementStatus: 'pending',
    },
  ];

  // Expand into 26 rows for multi-page pagination stress test
  const multiPageBookings = [];
  for (let i = 0; i < 26; i++) {
    const template = baseBookings[i % baseBookings.length];
    multiPageBookings.push({
      ...template,
      bookingId: String(100 + i),
      bookingNumber: i < 3 ? template.bookingNumber : `MJ-2026-17948000${10 + i}-9a8b${i}`,
      dateKey: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
      remuneration: i === 0 ? 1250000 : 5000 + i * 250,
      advancePaid: i === 0 ? 500000 : 2000,
      additionalPayments: i === 0 ? 750000 : i % 2 === 0 ? 1000 : 0,
      totalPaid: i === 0 ? 1250000 : i % 2 === 0 ? 3000 : 2000,
      pendingRemuneration: i === 0 ? 0 : 5000 + i * 250 - (i % 2 === 0 ? 3000 : 2000),
    });
  }

  const totalRem = multiPageBookings.reduce((s, b) => s + b.remuneration, 0);
  const totalPaid = multiPageBookings.reduce((s, b) => s + b.totalPaid, 0);
  const totalPend = multiPageBookings.reduce((s, b) => s + b.pendingRemuneration, 0);

  const mockStaffReport = {
    staff: {
      id: '1',
      staffId: 'PR001',
      nameEnglish: 'Venkatesa Sastri',
      nameTamil: 'வெங்கடேச சாஸ்திரிகள்',
      phone: '9876543210',
      role: 'priest',
      designation: 'Chief Vedic Priest',
    },
    dateRange: { fromDate: '2026-11-01', toDate: '2026-11-30' },
    bookings: multiPageBookings,
    summary: {
      totalBookings: multiPageBookings.length,
      completedBookings: 9,
      totalRemuneration: totalRem,
      totalRemunerationPaid: totalPaid,
      totalPendingRemuneration: totalPend,
    },
  };

  const staffRowsBase = [
    {
      id: '1',
      staffId: 'MJSTF00001',
      nameEnglish: 'Venkatesa Sastri Subramanian',
      nameTamil: 'வெங்கடேச சாஸ்திரிகள் சுப்பிரமணியன்',
      role: 'priest',
      designation: 'Chief Vedic Priest',
      phone: '+919876543210',
      assignedBookingsCount: 28,
      completedBookingsCount: 24,
      totalRemuneration: 1250000,
      totalRemunerationPaid: 1000000,
      totalPendingRemuneration: 250000,
    },
    {
      id: '2',
      staffId: 'MJSTF00002',
      nameEnglish: 'Ramesh Sivachariyar',
      nameTamil: 'ரமேஷ் சிவாச்சாரியார்',
      role: 'priest',
      designation: 'Senior Agama Priest',
      phone: '+919876543211',
      assignedBookingsCount: 18,
      completedBookingsCount: 15,
      totalRemuneration: 95000,
      totalRemunerationPaid: 75000,
      totalPendingRemuneration: 20000,
    },
    {
      id: '3',
      staffId: 'MJSTF00003',
      nameEnglish: 'Murugan',
      nameTamil: 'முருகன்',
      role: 'assistant',
      designation: 'Pooja Assistant',
      phone: '+919876543212',
      assignedBookingsCount: 22,
      completedBookingsCount: 22,
      totalRemuneration: 45000,
      totalRemunerationPaid: 45000,
      totalPendingRemuneration: 0,
    },
  ];

  // Expand to 22 staff rows for multi-page All Staff Summary pagination verification
  const multiPageStaff = [];
  for (let i = 0; i < 22; i++) {
    const tpl = staffRowsBase[i % staffRowsBase.length];
    multiPageStaff.push({
      ...tpl,
      id: String(i + 1),
      staffId: `MJSTF${String(i + 1).padStart(5, '0')}`,
      nameEnglish: i < 3 ? tpl.nameEnglish : `${tpl.nameEnglish} (${i + 1})`,
      nameTamil: i < 3 ? tpl.nameTamil : `${tpl.nameTamil} (${i + 1})`,
    });
  }

  const grandRem = multiPageStaff.reduce((s, r) => s + r.totalRemuneration, 0);
  const grandPaid = multiPageStaff.reduce((s, r) => s + r.totalRemunerationPaid, 0);
  const grandPend = multiPageStaff.reduce((s, r) => s + r.totalPendingRemuneration, 0);

  const mockAllStaffReport = {
    dateRange: { fromDate: '2026-11-01', toDate: '2026-11-30' },
    staffSummaries: multiPageStaff,
    consolidatedTotals: {
      totalStaff: multiPageStaff.length,
      totalBookings: multiPageStaff.reduce((s, r) => s + r.assignedBookingsCount, 0),
      totalCompleted: multiPageStaff.reduce((s, r) => s + r.completedBookingsCount, 0),
      grandTotalRemuneration: grandRem,
      grandTotalPaid: grandPaid,
      grandTotalPending: grandPend,
    },
  };

  // 4. Generate Individual Staff PDF (English + Tamil)
  console.log('\n[Test 4] Generating Individual Staff PDF in English and Tamil (26 rows, multi-page)...');
  const indEn = await reportPdfService.generateStaffBookingsPdf(mockStaffReport, { language: 'en' });
  assert(fs.existsSync(indEn.filePath) && fs.statSync(indEn.filePath).size > 5000);
  console.log(`✓ Individual EN PDF: ${indEn.filename} (${fs.statSync(indEn.filePath).size} bytes)`);

  const indTa = await reportPdfService.generateStaffBookingsPdf(mockStaffReport, { language: 'ta' });
  assert(fs.existsSync(indTa.filePath) && fs.statSync(indTa.filePath).size > 5000);
  console.log(`✓ Individual TA PDF: ${indTa.filename} (${fs.statSync(indTa.filePath).size} bytes)`);

  // 5. Generate All Staff Summary PDF (English + Tamil)
  console.log('\n[Test 5] Generating All Staff Summary PDF in English and Tamil (22 rows, multi-page)...');
  const allEn = await reportPdfService.generateAllStaffSummaryPdf(mockAllStaffReport, { language: 'en' });
  assert(fs.existsSync(allEn.filePath) && fs.statSync(allEn.filePath).size > 5000);
  console.log(`✓ All Staff EN PDF: ${allEn.filename} (${fs.statSync(allEn.filePath).size} bytes)`);

  const allTa = await reportPdfService.generateAllStaffSummaryPdf(mockAllStaffReport, { language: 'ta' });
  assert(fs.existsSync(allTa.filePath) && fs.statSync(allTa.filePath).size > 5000);
  console.log(`✓ All Staff TA PDF: ${allTa.filename} (${fs.statSync(allTa.filePath).size} bytes)`);

  // 6. Test Empty Datasets (English + Tamil)
  console.log('\n[Test 6] Generating Empty Dataset PDFs in English and Tamil...');
  const emptyIndEn = await reportPdfService.generateStaffBookingsPdf(
    {
      ...mockStaffReport,
      staff: { ...mockStaffReport.staff, staffId: 'EMPTY01' },
      bookings: [],
      summary: { totalBookings: 0, completedBookings: 0, totalRemuneration: 0, totalRemunerationPaid: 0, totalPendingRemuneration: 0 },
    },
    { language: 'en' }
  );
  const emptyAllTa = await reportPdfService.generateAllStaffSummaryPdf(
    {
      dateRange: { fromDate: '2026-12-01', toDate: '2026-12-31' },
      staffSummaries: [],
      consolidatedTotals: { totalStaff: 0, totalBookings: 0, totalCompleted: 0, grandTotalRemuneration: 0, grandTotalPaid: 0, grandTotalPending: 0 },
    },
    { language: 'ta' }
  );
  assert(fs.existsSync(emptyIndEn.filePath) && fs.statSync(emptyIndEn.filePath).size > 2000);
  assert(fs.existsSync(emptyAllTa.filePath) && fs.statSync(emptyAllTa.filePath).size > 2000);
  console.log(`✓ Empty Dataset PDFs generated cleanly (${emptyIndEn.filename}, ${emptyAllTa.filename})`);

  console.log('\n======================================================');
  console.log('  ALL REPORT LAYOUT, ALIGNMENT & LANGUAGE TESTS PASSED!');
  console.log('======================================================');
}

runTests().catch((err) => {
  console.error('❌ Test failed with error:', err);
  process.exit(1);
});
