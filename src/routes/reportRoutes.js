/**
 * Report Routes for Mandhiragiri Jothidam
 */

const express = require('express');
const reportController = require('../controllers/reportController');
const { authenticate, authorizeRoles } = require('../middleware/authMiddleware');

const router = express.Router();
const adminOnly = [authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN')];

// 1. Report 1: Individual Staff Booking & Remuneration Report
router.get('/staff-bookings', ...adminOnly, reportController.getStaffBookingsReport);
router.post('/staff-bookings/pdf', ...adminOnly, reportController.generateStaffBookingsPdf);

// 2. Report 2: All Staff Remuneration Summary
router.get('/all-staff-summary', ...adminOnly, reportController.getAllStaffSummaryReport);
router.post('/all-staff-summary/pdf', ...adminOnly, reportController.generateAllStaffSummaryPdf);

// 3. Direct PDF Download / Stream Endpoint
router.get('/download/:filename', reportController.downloadReportFile);

module.exports = router;
