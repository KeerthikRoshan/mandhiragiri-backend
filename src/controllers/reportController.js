/**
 * Report Controller for Mandhiragiri Jothidam
 *
 * Handles admin reporting endpoints:
 * 1. GET  /api/v1/reports/staff-bookings
 * 2. POST /api/v1/reports/staff-bookings/pdf
 * 3. GET  /api/v1/reports/all-staff-summary
 * 4. POST /api/v1/reports/all-staff-summary/pdf
 * 5. GET  /api/v1/reports/download/:filename
 */

const path = require('path');
const fs = require('fs');
const reportModel = require('../models/reportModel');
const reportPdfService = require('../services/reportPdfService');
const { sendSuccess, sendError } = require('../utils/response');

const reportsDirectory = path.resolve(__dirname, '..', '..', 'uploads', 'reports');

/**
 * Validates YYYY-MM-DD date string
 */
const isValidDateString = (dateStr) => {
  if (!dateStr || typeof dateStr !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr) && !isNaN(new Date(dateStr).getTime());
};

/**
 * GET /api/v1/reports/staff-bookings
 * Retrieves JSON data preview for individual staff booking & remuneration report
 */
const getStaffBookingsReport = async (req, res, next) => {
  try {
    const { staffId, fromDate, toDate, status, remunerationStatus } = req.query;

    if (!staffId) {
      return sendError(res, 'பணியாளர் ஐடி அவசியம் (Staff ID is required)', 400);
    }

    if (!isValidDateString(fromDate) || !isValidDateString(toDate)) {
      return sendError(res, 'செல்லுபடியாகும் தொடக்க மற்றும் இறுதி தேதியை உள்ளிடவும் (Valid fromDate and toDate required in YYYY-MM-DD format)', 400);
    }

    if (fromDate > toDate) {
      return sendError(res, 'தொடக்க தேதி இறுதி தேதியை விட அதிகமாக இருக்கக்கூடாது (From Date must not be later than To Date)', 400);
    }

    const reportData = await reportModel.getStaffBookingsReportData({
      staffId,
      fromDate,
      toDate,
      status: status || 'all',
      remunerationStatus: remunerationStatus || 'all'
    });

    if (reportData.notFound) {
      return sendError(res, 'பணியாளர் விவரம் கிடைக்கவில்லை (Staff member not found)', 404);
    }

    return sendSuccess(res, 'Staff bookings report data retrieved', reportData);
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/v1/reports/staff-bookings/pdf
 * Generates and provides download URL for individual staff booking & remuneration report
 */
const generateStaffBookingsPdf = async (req, res, next) => {
  try {
    const { staffId, fromDate, toDate, status, remunerationStatus, language } = req.body;
    const reportLanguage = String(language || req.query?.language || 'en').toLowerCase().startsWith('ta')
      ? 'ta'
      : 'en';

    if (!staffId) {
      return sendError(res, 'பணியாளர் ஐடி அவசியம் (Staff ID is required)', 400);
    }

    if (!isValidDateString(fromDate) || !isValidDateString(toDate)) {
      return sendError(res, 'செல்லுபடியாகும் தொடக்க மற்றும் இறுதி தேதியை உள்ளிடவும் (Valid fromDate and toDate required)', 400);
    }

    if (fromDate > toDate) {
      return sendError(res, 'தொடக்க தேதி இறுதி தேதியை விட அதிகமாக இருக்கக்கூடாது (From Date must not be later than To Date)', 400);
    }

    const reportData = await reportModel.getStaffBookingsReportData({
      staffId,
      fromDate,
      toDate,
      status: status || 'all',
      remunerationStatus: remunerationStatus || 'all'
    });

    if (reportData.notFound) {
      return sendError(res, 'பணியாளர் விவரம் கிடைக்கவில்லை (Staff member not found)', 404);
    }

    const { filename, filePath, relativeUrl } = await reportPdfService.generateStaffBookingsPdf(
      reportData,
      { language: reportLanguage }
    );

    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.get('host') || 'localhost:5000';
    const directDownloadUrl = `${protocol}://${host}/api/v1/reports/download/${encodeURIComponent(filename)}`;
    const staticUrl = `${protocol}://${host}${relativeUrl}`;

    return sendSuccess(res, 'PDF அறிக்கை வெற்றிகரமாக உருவாக்கப்பட்டது (Staff report PDF generated successfully)', {
      filename,
      language: reportLanguage,
      downloadUrl: directDownloadUrl,
      staticUrl,
      summary: reportData.summary,
      staff: reportData.staff,
      dateRange: reportData.dateRange,
      bookingCount: reportData.bookings.length
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/v1/reports/all-staff-summary
 * Retrieves JSON data preview for all staff remuneration summary
 */
const getAllStaffSummaryReport = async (req, res, next) => {
  try {
    const { fromDate, toDate, staffRole } = req.query;

    if (!isValidDateString(fromDate) || !isValidDateString(toDate)) {
      return sendError(res, 'செல்லுபடியாகும் தொடக்க மற்றும் இறுதி தேதியை உள்ளிடவும் (Valid fromDate and toDate required in YYYY-MM-DD format)', 400);
    }

    if (fromDate > toDate) {
      return sendError(res, 'தொடக்க தேதி இறுதி தேதியை விட அதிகமாக இருக்கக்கூடாது (From Date must not be later than To Date)', 400);
    }

    const reportData = await reportModel.getAllStaffSummaryReportData({
      fromDate,
      toDate,
      staffRole: staffRole || 'all'
    });

    return sendSuccess(res, 'All staff remuneration summary retrieved', reportData);
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/v1/reports/all-staff-summary/pdf
 * Generates and provides download URL for all staff remuneration summary
 */
const generateAllStaffSummaryPdf = async (req, res, next) => {
  try {
    const { fromDate, toDate, staffRole, language } = req.body;
    const reportLanguage = String(language || req.query?.language || 'en').toLowerCase().startsWith('ta')
      ? 'ta'
      : 'en';

    if (!isValidDateString(fromDate) || !isValidDateString(toDate)) {
      return sendError(res, 'செல்லுபடியாகும் தொடக்க மற்றும் இறுதி தேதியை உள்ளிடவும் (Valid fromDate and toDate required in YYYY-MM-DD format)', 400);
    }

    if (fromDate > toDate) {
      return sendError(res, 'தொடக்க தேதி இறுதி தேதியை விட அதிகமாக இருக்கக்கூடாது (From Date must not be later than To Date)', 400);
    }

    const reportData = await reportModel.getAllStaffSummaryReportData({
      fromDate,
      toDate,
      staffRole: staffRole || 'all'
    });

    const { filename, filePath, relativeUrl } = await reportPdfService.generateAllStaffSummaryPdf(
      reportData,
      { language: reportLanguage }
    );

    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.get('host') || 'localhost:5000';
    const directDownloadUrl = `${protocol}://${host}/api/v1/reports/download/${encodeURIComponent(filename)}`;
    const staticUrl = `${protocol}://${host}${relativeUrl}`;

    return sendSuccess(res, 'அனைத்து பணியாளர் சுருக்க அறிக்கை PDF உருவாக்கப்பட்டது (All staff summary PDF generated successfully)', {
      filename,
      language: reportLanguage,
      downloadUrl: directDownloadUrl,
      staticUrl,
      consolidatedTotals: reportData.consolidatedTotals,
      staffCount: reportData.staffSummaries.length,
      dateRange: reportData.dateRange
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/v1/reports/download/:filename
 * Public/authenticated file stream with proper Content-Disposition header
 */
const downloadReportFile = async (req, res, next) => {
  try {
    const rawFilename = req.params.filename;
    const safeFilename = path.basename(rawFilename);
    const filePath = path.join(reportsDirectory, safeFilename);

    if (!fs.existsSync(filePath)) {
      return sendError(res, 'கோப்பு கிடைக்கவில்லை அல்லது காலாவதியானது (Report file not found or expired)', 404);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getStaffBookingsReport,
  generateStaffBookingsPdf,
  getAllStaffSummaryReport,
  generateAllStaffSummaryPdf,
  downloadReportFile,
};
