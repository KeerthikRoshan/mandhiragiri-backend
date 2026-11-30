/**
 * QA Authorization Test Suite for Admin Reports
 * Verifies that ordinary staff accounts (PRIEST, ASSISTANT, STAFF) cannot access Admin Reports APIs.
 */

const assert = require('assert');
const app = require('../src/app');
const { generateAccessToken } = require('../src/utils/token');

// Real User 7 is a Priest staff member
const staffToken = generateAccessToken({ id: 7, role: 'STAFF' });

// Real User 1 is Super Admin
const adminToken = generateAccessToken({ id: 1, role: 'SUPER_ADMIN' });

async function testAuth() {
  console.log('--- Running Authorization Verification Suite ---');

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated Request -> Expect 401
    console.log('\n[Auth Test 1] Unauthenticated request to /api/v1/reports/staff-bookings...');
    const res1 = await fetch(`${baseUrl}/api/v1/reports/staff-bookings?staffId=6&fromDate=2026-11-01&toDate=2026-11-30`);
    console.log(`Response Status: ${res1.status}`);
    assert.strictEqual(res1.status, 401, 'Unauthenticated request must be rejected with 401');
    console.log('✓ Unauthenticated request rejected (401 Unauthorized)');

    // 2. Staff Account (Role: STAFF / PRIEST) Request -> Expect 403 Forbidden
    console.log('\n[Auth Test 2] Staff account request to /api/v1/reports/staff-bookings...');
    const res2 = await fetch(`${baseUrl}/api/v1/reports/staff-bookings?staffId=6&fromDate=2026-11-01&toDate=2026-11-30`, {
      headers: { Authorization: `Bearer ${staffToken}` }
    });
    console.log(`Response Status: ${res2.status}`);
    assert.strictEqual(res2.status, 403, 'Ordinary staff must be rejected with 403 Forbidden');
    console.log('✓ Staff account rejected (403 Forbidden - Role unauthorized)');

    // 3. Staff Account Request to /api/v1/reports/all-staff-summary -> Expect 403 Forbidden
    console.log('\n[Auth Test 3] Staff account request to /api/v1/reports/all-staff-summary...');
    const res3 = await fetch(`${baseUrl}/api/v1/reports/all-staff-summary?fromDate=2026-11-01&toDate=2026-11-30`, {
      headers: { Authorization: `Bearer ${staffToken}` }
    });
    console.log(`Response Status: ${res3.status}`);
    assert.strictEqual(res3.status, 403, 'Staff account must be rejected with 403 Forbidden');
    console.log('✓ Staff account rejected (403 Forbidden - Role unauthorized)');

    // 4. Staff Account POST to PDF generation -> Expect 403 Forbidden
    console.log('\n[Auth Test 4] Staff account POST to /api/v1/reports/staff-bookings/pdf...');
    const res4 = await fetch(`${baseUrl}/api/v1/reports/staff-bookings/pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`
      },
      body: JSON.stringify({ staffId: '6', fromDate: '2026-11-01', toDate: '2026-11-30' })
    });
    console.log(`Response Status: ${res4.status}`);
    assert.strictEqual(res4.status, 403, 'Staff cannot trigger PDF generation');
    console.log('✓ Staff PDF generation rejected (403 Forbidden)');

    // 5. Admin Account Request -> Expect 200 OK
    console.log('\n[Auth Test 5] Admin account request to /api/v1/reports/staff-bookings...');
    const res5 = await fetch(`${baseUrl}/api/v1/reports/staff-bookings?staffId=6&fromDate=2026-11-01&toDate=2026-11-30`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    console.log(`Response Status: ${res5.status}`);
    assert.strictEqual(res5.status, 200, 'Admin request must succeed with 200 OK');
    const json5 = await res5.json();
    assert(json5.success, 'Admin response must be success: true');
    console.log(`✓ Admin request succeeded (200 OK): Found ${json5.data.bookings.length} bookings for staff 6`);

    // 6. Admin Account POST PDF generation -> Expect 200 OK
    console.log('\n[Auth Test 6] Admin account POST to /api/v1/reports/staff-bookings/pdf...');
    const res6 = await fetch(`${baseUrl}/api/v1/reports/staff-bookings/pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({ staffId: '6', fromDate: '2026-11-01', toDate: '2026-11-30' })
    });
    console.log(`Response Status: ${res6.status}`);
    assert.strictEqual(res6.status, 200, 'Admin PDF generation must succeed with 200 OK');
    const json6 = await res6.json();
    assert(json6.success && json6.data?.downloadUrl, 'Admin PDF response must return downloadUrl');
    console.log(`✓ Admin PDF generation succeeded (200 OK): ${json6.data.filename}`);

    console.log('\n======================================================');
    console.log('  ALL AUTHORIZATION SECURITY TESTS PASSED (100%)       ');
    console.log('======================================================');
  } finally {
    server.close();
  }
}

testAuth().catch(err => {
  console.error('❌ Auth test failed:', err);
  process.exit(1);
});
