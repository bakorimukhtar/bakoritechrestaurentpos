'use strict';

const { getDb, runInTransaction } = require('../db');
const h = require('../helpers');

function handleAuth(req, res, method, query, fields, files) {
  const action = String(fields.action || query.action || '').trim().toLowerCase();
  const db = getDb();

  // GET ?action=status
  if (method === 'GET' && (action === 'status' || action === '')) {
    const bizRow = h.fetchPrimaryBusiness();
    const sess = h.fetchActiveSession(req);
    const business = sess ? sess.business : (bizRow ? h.formatBusiness(bizRow) : null);
    return h.sendJson(res, {
      success: true,
      setup_complete: bizRow !== null,
      authenticated: sess !== null,
      business,
      user: sess ? sess.user : null,
      settings: business ? h.getBusinessSettings(business.id) : null,
    });
  }

  // GET ?action=session
  if (method === 'GET' && action === 'session') {
    const sess = h.requireAuth(req);
    return h.sendJson(res, {
      success: true,
      authenticated: true,
      user: sess.user,
      business: sess.business,
      settings: h.getBusinessSettings(sess.business.id),
    });
  }

  // POST action=setup
  if (method === 'POST' && action === 'setup') {
    if (h.fetchPrimaryBusiness() !== null) {
      throw new h.ApiError(409, 'This POS is already registered. Please sign in.');
    }

    const businessName = String(fields.business_name || '').trim();
    const regNumber = String(fields.reg_number || '').trim();
    const businessPhone = String(fields.business_phone || '').trim();
    const businessEmail = String(fields.business_email || '').trim();
    const address = String(fields.address || '').trim();

    const username = String(fields.username || '').trim();
    const firstName = String(fields.first_name || '').trim();
    const lastName = String(fields.last_name || '').trim();
    const phone = String(fields.phone || '').trim();
    const email = String(fields.email || '').trim();
    const info = String(fields.info || '').trim();
    const password = String(fields.password || '');
    const verify = String(fields.verify || '');

    if (!businessName || businessName.length > 150) throw new h.ApiError(422, 'Enter a valid business name (up to 150 characters).');
    if (!regNumber || regNumber.length > 50) throw new h.ApiError(422, 'Enter a valid registered number.');
    if (!businessPhone || businessPhone.length > 30) throw new h.ApiError(422, 'Enter a valid business phone number.');
    if (businessEmail && !h.isValidEmail(businessEmail)) throw new h.ApiError(422, 'Enter a valid business email address.');
    if (!address || address.length > 300) throw new h.ApiError(422, 'Enter a valid business address.');

    if (username.length < 3 || username.length > 50 || !/^[A-Za-z0-9._-]+$/.test(username)) {
      throw new h.ApiError(422, 'Username must be 3-50 characters (letters, numbers, ., _, -).');
    }
    if (!firstName || firstName.length > 60) throw new h.ApiError(422, 'Enter a valid first name.');
    if (!lastName || lastName.length > 60) throw new h.ApiError(422, 'Enter a valid last name.');
    if (!phone || phone.length > 30) throw new h.ApiError(422, 'Enter a valid administrator phone number.');
    if (!h.isValidEmail(email) || email.length > 150) throw new h.ApiError(422, 'Enter a valid administrator email address.');
    if (info.length > 500) throw new h.ApiError(422, 'Additional info must be 500 characters or fewer.');
    if (password.length < 8 || password.length > 72) throw new h.ApiError(422, 'Password must be between 8 and 72 characters.');
    if (password !== verify) throw new h.ApiError(422, "The passwords don't match.");
    if (!files.logo) throw new h.ApiError(422, 'Please upload a business logo image.');

    const relPath = h.saveUploadedImage(files.logo, 'logos', 'logo');

    try {
      const businessId = runInTransaction(conn => {
        const bizRes = conn.prepare(
          'INSERT INTO businesses (business_name, reg_number, phone, email, address, logo_path) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(businessName, regNumber, businessPhone, businessEmail || null, address, relPath);
        const bid = Number(bizRes.lastInsertRowid);

        conn.prepare('INSERT INTO pos_settings (business_id) VALUES (?)').run(bid);

        conn.prepare(
          'INSERT INTO users (business_id, username, first_name, last_name, phone, email, info, role, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(bid, username, firstName, lastName, phone, email, info || null, 'admin', h.hashPassword(password));

        return bid;
      });

      return h.sendJson(res, {
        success: true,
        message: 'Setup complete. Sign in with your new account.',
        business: {
          id: businessId,
          business_name: businessName,
          reg_number: regNumber,
          phone: businessPhone,
          email: businessEmail,
          address,
          logo_path: relPath,
        },
      }, 201);
    } catch (err) {
      h.deleteUploadedFile(relPath);
      throw new h.ApiError(500, 'Could not complete setup. Please check your details and try again.');
    }
  }

  // POST action=login
  if (method === 'POST' && action === 'login') {
    const bizRow = h.fetchPrimaryBusiness();
    if (!bizRow) {
      throw new h.ApiError(400, 'No account yet. Register your business first.');
    }
    const username = String(fields.username || '').trim();
    const password = String(fields.password || '');
    if (!username || !password) {
      throw new h.ApiError(422, 'Enter both username and password.');
    }

    const userRow = db.prepare(
      'SELECT id, business_id, username, first_name, last_name, phone, email, info, role, password_hash, is_active, last_login_at FROM users WHERE username = ? LIMIT 1'
    ).get(username);

    if (!userRow || !Number(userRow.is_active) || !h.verifyPassword(password, userRow.password_hash)) {
      throw new h.ApiError(401, 'Wrong username or password.');
    }

    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(h.localTimestamp(), userRow.id);
    h.createSession(res, userRow);

    return h.sendJson(res, {
      success: true,
      message: 'Signed in.',
      user: h.formatUser(userRow),
      business: h.formatBusiness(bizRow),
      settings: h.getBusinessSettings(bizRow.id),
      redirect: 'pos/pages/dashboard.html',
    });
  }

  // POST action=logout
  if (method === 'POST' && action === 'logout') {
    h.destroySession(req, res);
    return h.sendJson(res, { success: true, message: 'Signed out.' });
  }

  throw new h.ApiError(400, 'Unsupported action or request method.');
}

module.exports = handleAuth;
