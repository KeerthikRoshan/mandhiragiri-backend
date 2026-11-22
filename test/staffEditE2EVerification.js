/**
 * End-to-End Live Integration Verification for Staff Edit Feature
 * Tests directly against the Express app and real MySQL database.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcrypt');
const app = require('../src/app');
const { pool } = require('../src/config/database');
const { generateAccessToken } = require('../src/utils/token');

// Helper to run HTTP requests against Express app without external network
const makeRequest = async (server, method, endpoint, { headers = {}, body = null } = {}) => {
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}${endpoint}`;
  
  const options = {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  };

  if (body) {
    options.body = typeof body === 'string' ? body : JSON.stringify(body);
  }

  const res = await fetch(url, options);
  let json = null;
  const text = await res.text();
  try {
    json = JSON.parse(text);
  } catch (e) {
    json = { raw: text };
  }
  return { status: res.status, body: json };
};

test('Live E2E Verification: Staff Edit Feature', async (t) => {
  let server;
  let adminToken;
  let testStaffId;
  let originalStaff;
  let originalUser;

  // 1. Setup server and admin token
  server = app.listen(0);
  const [adminUsers] = await pool.execute(`
    SELECT u.*, r.name as role_name
    FROM users u
    INNER JOIN roles r ON r.id = u.role_id
    WHERE r.name = 'SUPER_ADMIN' AND u.status = 'ACTIVE'
    LIMIT 1
  `);
  assert.ok(adminUsers.length > 0, 'Active SUPER_ADMIN user must exist');
  adminToken = generateAccessToken({ id: adminUsers[0].id, role: adminUsers[0].role_name });

  // 2. Fetch existing staff for testing
  const [existingStaff] = await pool.execute(`
    SELECT s.*, u.id as user_pk, u.mobile, u.email as user_email, u.password_hash
    FROM staff s
    INNER JOIN users u ON u.id = s.user_id
    WHERE s.status = 'Active' AND u.status = 'ACTIVE'
    LIMIT 1
  `);
  assert.ok(existingStaff.length > 0, 'At least one active staff member must exist in database');
  originalStaff = existingStaff[0];
  testStaffId = originalStaff.id;
  const originalPasswordHash = originalStaff.password_hash;

  console.log(`[TEST] Using Staff ID ${testStaffId} (${originalStaff.name_english}) for end-to-end verification.`);

  try {
    // -------------------------------------------------------------------------
    // Item 8 & 2: GET /api/v1/staff/:id fetches all details correctly
    // -------------------------------------------------------------------------
    await t.test('Item 2 & 8: GET /api/v1/staff/:id fetches full prefill data with valid staff ID', async () => {
      const res = await makeRequest(server, 'GET', `/api/v1/staff/${testStaffId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(res.status, 200, 'GET staff profile should return 200');
      assert.ok(res.body.success, 'Response should indicate success');
      const data = res.body.data;
      assert.equal(String(data.id), String(testStaffId));
      assert.equal(data.nameEnglish, originalStaff.name_english);
      assert.equal(data.nameTamil, originalStaff.name_tamil);
      assert.equal(data.phone, originalStaff.phone);
      assert.equal(data.staffRole, originalStaff.staff_role);
      assert.equal(data.designation, originalStaff.designation);
      assert.equal(data.email, originalStaff.user_email);
      console.log('✓ Item 2 & 8 PASS: GET staff profile returns all prefill details accurately.');
    });

    // -------------------------------------------------------------------------
    // Item 4 & 5: PUT /api/v1/staff/:id updates all fields while preserving password if blank
    // -------------------------------------------------------------------------
    await t.test('Item 4 & 5: PUT /api/v1/staff/:id updates fields and preserves existing password when blank', async () => {
      const updatePayload = {
        nameEnglish: 'Updated Priest Name',
        nameTamil: 'புதுப்பிக்கப்பட்ட புரோகிதர்',
        staffRole: 'Priest',
        designation: 'முதன்மை தலைமை குருக்கள்',
        phone: '9840112345',
        tradition: 'சைவ சித்தாந்த ஆகமம்',
        expertise: 'மகா ருத்ர ஹோமம் & விவாஹம்',
        certification: 'ஆகம ரத்னா விருது',
        languagesSpoken: 'தமிழ், சமஸ்கிருதம், ஆங்கிலம்',
        email: 'updated.priest@mandhiragiri.com',
        // password intentionally omitted / blank
      };

      const res = await makeRequest(server, 'PUT', `/api/v1/staff/${testStaffId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: updatePayload,
      });

      assert.equal(res.status, 200, `PUT staff should return 200. Got: ${JSON.stringify(res.body)}`);
      assert.ok(res.body.success);

      // Verify directly from live MySQL database
      const [dbStaffRows] = await pool.execute('SELECT * FROM staff WHERE id = ?', [testStaffId]);
      assert.equal(dbStaffRows.length, 1);
      const dbStaff = dbStaffRows[0];

      assert.equal(dbStaff.name_english, 'Updated Priest Name');
      assert.equal(dbStaff.name_tamil, 'புதுப்பிக்கப்பட்ட புரோகிதர்');
      assert.equal(dbStaff.staff_role, 'Priest');
      assert.equal(dbStaff.designation, 'முதன்மை தலைமை குருக்கள்');
      assert.equal(dbStaff.phone, '9840112345');
      assert.equal(dbStaff.tradition, 'சைவ சித்தாந்த ஆகமம்');
      assert.equal(dbStaff.expertise, 'மகா ருத்ர ஹோமம் & விவாஹம்');
      assert.equal(dbStaff.certification, 'ஆகம ரத்னா விருது');
      assert.equal(dbStaff.languages_spoken, 'தமிழ், சமஸ்கிருதம், ஆங்கிலம்');

      const [dbUserRows] = await pool.execute('SELECT * FROM users WHERE id = ?', [dbStaff.user_id]);
      const dbUser = dbUserRows[0];
      assert.equal(dbUser.mobile, '9840112345');
      assert.equal(dbUser.email, 'updated.priest@mandhiragiri.com');

      // Password must remain exactly identical to original hash
      assert.equal(dbUser.password_hash, originalPasswordHash, 'Password hash must NOT change when blank');
      console.log('✓ Item 4 & 5 PASS: All fields persisted in DB and password remained unchanged.');
    });

    // -------------------------------------------------------------------------
    // Item 6: Enter a new password and verify it is updated securely
    // -------------------------------------------------------------------------
    await t.test('Item 6: New password is securely hashed and verified with bcrypt', async () => {
      const newPassword = 'NewSecretPass@2026';
      const res = await makeRequest(server, 'PUT', `/api/v1/staff/${testStaffId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { password: newPassword },
      });

      assert.equal(res.status, 200);

      // Query database and verify bcrypt hash
      const [dbUserRows] = await pool.execute('SELECT password_hash FROM users WHERE id = ?', [originalStaff.user_id]);
      const newHash = dbUserRows[0].password_hash;

      assert.notEqual(newHash, originalPasswordHash, 'Password hash must have changed');
      const isMatch = await bcrypt.compare(newPassword, newHash);
      assert.equal(isMatch, true, 'bcrypt.compare must validate the new password against database hash');
      console.log('✓ Item 6 PASS: New password securely hashed with bcrypt and verified.');
    });

    // -------------------------------------------------------------------------
    // Item 3: Edit an Assistant staff record
    // -------------------------------------------------------------------------
    await t.test('Item 3: Supports editing Assistant staff role and persisting in DB', async () => {
      const res = await makeRequest(server, 'PUT', `/api/v1/staff/${testStaffId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: {
          staffRole: 'Assistant',
          designation: 'உதவி அர்ச்சகர்',
        },
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.data.staffRole, 'Assistant');

      // Verify in database
      const [dbStaffRows] = await pool.execute('SELECT staff_role, designation FROM staff WHERE id = ?', [testStaffId]);
      assert.equal(dbStaffRows[0].staff_role, 'Assistant');
      assert.equal(dbStaffRows[0].designation, 'உதவி அர்ச்சகர்');
      console.log('✓ Item 3 PASS: Assistant staff role successfully updated and persisted.');
    });

    // -------------------------------------------------------------------------
    // Item 7: Upload and change profile photo
    // -------------------------------------------------------------------------
    await t.test('Item 7: Profile photo upload and update avatar URL in DB', async () => {
      // Create a temporary valid image buffer
      const boundary = '----WebKitFormBoundaryTest123456';
      const samplePng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      );

      const postData = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="staff_test.png"\r\nContent-Type: image/png\r\n\r\n`),
        samplePng,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

      const address = server.address();
      const uploadRes = await fetch(`http://127.0.0.1:${address.port}/api/v1/admin/staff/${testStaffId}/image`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body: postData,
      });

      assert.equal(uploadRes.status, 200, 'Image upload should return 200');
      const uploadJson = await uploadRes.json();
      assert.ok(uploadJson.success);
      assert.ok(uploadJson.data.imageUrl.includes('/uploads/staff/'));

      // Check database
      const [dbStaffRows] = await pool.execute('SELECT avatar_url FROM staff WHERE id = ?', [testStaffId]);
      assert.ok(dbStaffRows[0].avatar_url.includes('/uploads/staff/'), 'avatar_url must be updated in DB');

      // Check physical file on disk
      const filePath = path.resolve(__dirname, '..', dbStaffRows[0].avatar_url.replace(/^\//, ''));
      assert.ok(fs.existsSync(filePath), `Uploaded image file must exist on disk: ${filePath}`);
      console.log('✓ Item 7 PASS: Image uploaded, avatar_url stored in DB, and file exists on disk.');
    });

    // -------------------------------------------------------------------------
    // Item 9: Backend handles validation, missing fields, and invalid staff IDs
    // -------------------------------------------------------------------------
    await t.test('Item 9: Backend validation properly handles invalid inputs and IDs', async () => {
      // 9a: Non-existent staff ID -> 404
      const res404 = await makeRequest(server, 'PUT', '/api/v1/staff/9999999', {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { nameEnglish: 'Ghost' },
      });
      assert.equal(res404.status, 404, 'Non-existent ID must return 404');

      // 9b: Invalid phone number -> 400
      const resPhone = await makeRequest(server, 'PUT', `/api/v1/staff/${testStaffId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { phone: '123' },
      });
      assert.equal(resPhone.status, 400, 'Short phone must return 400 validation error');

      // 9c: Password shorter than 6 characters -> 400
      const resPass = await makeRequest(server, 'PUT', `/api/v1/staff/${testStaffId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { password: '123' },
      });
      assert.equal(resPass.status, 400, 'Password < 6 chars must return 400');

      // 9d: Invalid email -> 400
      const resEmail = await makeRequest(server, 'PUT', `/api/v1/staff/${testStaffId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { email: 'not-an-email' },
      });
      assert.equal(resEmail.status, 400, 'Invalid email format must return 400');

      console.log('✓ Item 9 PASS: 404 and 400 validation errors accurately handled.');
    });

    // -------------------------------------------------------------------------
    // Item 10: GET /api/v1/staff list reflects the latest information
    // -------------------------------------------------------------------------
    await t.test('Item 10: GET /api/v1/staff reflects the updated staff details in directory', async () => {
      const res = await makeRequest(server, 'GET', '/api/v1/staff?status=all', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(res.status, 200);
      const staffList = res.body.data.staff;
      const target = staffList.find((s) => String(s.id) === String(testStaffId));
      assert.ok(target, 'Updated staff must be in staff directory list');
      assert.equal(target.nameEnglish, 'Updated Priest Name');
      assert.equal(target.staffRole, 'Assistant');
      console.log('✓ Item 10 PASS: Staff directory list includes updated staff information.');
    });

  } finally {
    // Restore original staff details in database to prevent unintended changes
    console.log('[CLEANUP] Restoring original staff row in database...');
    await pool.execute(
      `UPDATE staff SET
        name_english = ?,
        name_tamil = ?,
        staff_role = ?,
        designation = ?,
        phone = ?,
        tradition = ?,
        expertise = ?,
        certification = ?,
        languages_spoken = ?,
        avatar_url = ?
       WHERE id = ?`,
      [
        originalStaff.name_english,
        originalStaff.name_tamil,
        originalStaff.staff_role,
        originalStaff.designation,
        originalStaff.phone,
        originalStaff.tradition,
        originalStaff.expertise,
        originalStaff.certification,
        originalStaff.languages_spoken,
        originalStaff.avatar_url,
        originalStaff.id,
      ]
    );

    await pool.execute(
      `UPDATE users SET
        name = ?,
        mobile = ?,
        email = ?,
        password_hash = ?
       WHERE id = ?`,
      [
        originalStaff.name_english,
        originalStaff.phone,
        originalStaff.user_email,
        originalPasswordHash,
        originalStaff.user_id,
      ]
    );

    console.log('[CLEANUP] Original staff and user records restored.');
    server.close();
    await pool.end();
  }
});
