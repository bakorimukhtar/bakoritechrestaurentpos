'use strict';

const { getDb, runInTransaction } = require('../db');
const h = require('../helpers');

const VALID_ROLES = ['admin', 'manager', 'cashier', 'waiter', 'kitchen'];

function fetchStaffUsers(businessId) {
  const rows = getDb().prepare(
    `SELECT id, business_id, username, first_name, last_name, phone, email, info, role, is_active, last_login_at
     FROM users
     WHERE business_id = ?
     ORDER BY CASE role
       WHEN 'admin' THEN 1
       WHEN 'manager' THEN 2
       WHEN 'cashier' THEN 3
       WHEN 'waiter' THEN 4
       ELSE 5 END, first_name COLLATE NOCASE ASC`
  ).all(businessId);
  return rows.map(h.formatUser);
}

function handleSettings(req, res, method, query, fields, files) {
  const session = h.requireAuth(req);
  const businessId = session.business.id;
  const currentUid = session.user.id;
  const currentRole = String(session.user.role || '').toLowerCase();
  const action = String(fields.action || query.action || '').trim().toLowerCase();
  const db = getDb();

  if (method === 'GET') {
    const isManager = ['admin', 'manager'].includes(currentRole);
    if (action === 'users') {
      h.requireRole(session, ['admin', 'manager']);
      return h.sendJson(res, { success: true, users: fetchStaffUsers(businessId) });
    }
    return h.sendJson(res, {
      success: true,
      business: session.business,
      settings: h.getBusinessSettings(businessId),
      users: isManager ? fetchStaffUsers(businessId) : [session.user],
    });
  }

  if (method === 'POST') {
    if (action === 'change_password') {
      const currentPassword = String(fields.current_password || '');
      const newPassword = String(fields.new_password || '');
      const verifyPassword = String(fields.verify_password || '');
      if (!currentPassword || newPassword.length < 8 || newPassword.length > 72) {
        throw new h.ApiError(422, 'Enter your current password and a new password (8-72 characters).');
      }
      if (newPassword !== verifyPassword) throw new h.ApiError(422, "The new passwords don't match.");
      const row = db.prepare('SELECT password_hash FROM users WHERE id = ? AND business_id = ? LIMIT 1').get(currentUid, businessId);
      if (!row || !h.verifyPassword(currentPassword, row.password_hash)) {
        throw new h.ApiError(401, 'Current password is incorrect.');
      }
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND business_id = ?')
        .run(h.hashPassword(newPassword), h.localTimestamp(), currentUid, businessId);
      return h.sendJson(res, { success: true, message: 'Password updated.' });
    }

    h.requireRole(session, ['admin', 'manager']);

    if (action === 'update_business') {
      const businessName = String(fields.business_name || '').trim();
      const regNumber = String(fields.reg_number || '').trim();
      const phone = String(fields.phone || fields.business_phone || '').trim();
      const email = String(fields.email || fields.business_email || '').trim();
      const address = String(fields.address || '').trim();

      if (!businessName || businessName.length > 150) throw new h.ApiError(422, 'Enter a valid business name.');
      if (!regNumber || regNumber.length > 50) throw new h.ApiError(422, 'Enter a valid registration number.');
      if (!phone || phone.length > 30) throw new h.ApiError(422, 'Enter a valid phone number.');
      if (email && !h.isValidEmail(email)) throw new h.ApiError(422, 'Enter a valid email address.');
      if (!address || address.length > 300) throw new h.ApiError(422, 'Enter a valid address.');

      let logoPath = session.business.logo_path;
      if (files.logo) {
        const nextLogo = h.saveUploadedImage(files.logo, 'logos', 'logo');
        h.deleteUploadedFile(logoPath);
        logoPath = nextLogo;
      }

      db.prepare(
        'UPDATE businesses SET business_name = ?, reg_number = ?, phone = ?, email = ?, address = ?, logo_path = ?, updated_at = ? WHERE id = ?'
      ).run(businessName, regNumber, phone, email || null, address, logoPath, h.localTimestamp(), businessId);

      return h.sendJson(res, {
        success: true,
        message: 'Business profile updated.',
        business: { id: businessId, business_name: businessName, reg_number: regNumber, phone, email, address, logo_path: logoPath },
      });
    }

    if (action === 'update_pos') {
      const cur = h.getBusinessSettings(businessId);
      const currencySymbol = String(fields.currency_symbol !== undefined ? fields.currency_symbol : cur.currency_symbol).trim().slice(0, 10) || '\u20A6';
      const currencyCode = String(fields.currency_code !== undefined ? fields.currency_code : cur.currency_code).trim().toUpperCase().slice(0, 10) || 'NGN';
      const taxName = String(fields.tax_name !== undefined ? fields.tax_name : cur.tax_name).trim().slice(0, 40) || 'VAT';
      const taxRate = fields.tax_rate !== undefined ? Number(fields.tax_rate) : cur.tax_rate;
      const taxInclusive = fields.tax_inclusive !== undefined ? (h.toBool(fields.tax_inclusive) ? 1 : 0) : (cur.tax_inclusive ? 1 : 0);
      const serviceRate = fields.service_charge_rate !== undefined ? Number(fields.service_charge_rate) : cur.service_charge_rate;
      const receiptHeader = String(fields.receipt_header !== undefined ? fields.receipt_header : cur.receipt_header).trim().slice(0, 300);
      const receiptNote = String(fields.receipt_note_comment !== undefined ? fields.receipt_note_comment : cur.receipt_note_comment).trim().slice(0, 500);
      const receiptFooter = String(fields.receipt_footer !== undefined ? fields.receipt_footer : cur.receipt_footer).trim().slice(0, 500);
      const printerName = String(fields.printer_name !== undefined ? fields.printer_name : cur.printer_name).trim().slice(0, 120);
      const paperWidth = (fields.paper_width === '58mm' || fields.paper_width === '80mm') ? fields.paper_width : cur.paper_width;
      const autoPrint = fields.auto_print_receipt !== undefined ? (h.toBool(fields.auto_print_receipt) ? 1 : 0) : (cur.auto_print_receipt ? 1 : 0);
      const kitchenPrinter = fields.kitchen_printer_enabled !== undefined ? (h.toBool(fields.kitchen_printer_enabled) ? 1 : 0) : (cur.kitchen_printer_enabled ? 1 : 0);

      const validAlign = ['left', 'center', 'right'];
      const validSize = ['small', 'normal', 'large'];
      const noteAlign = validAlign.includes(String(fields.receipt_note_align || '').toLowerCase()) ? String(fields.receipt_note_align).toLowerCase() : cur.receipt_note_align;
      const noteSize = validSize.includes(String(fields.receipt_note_size || '').toLowerCase()) ? String(fields.receipt_note_size).toLowerCase() : cur.receipt_note_size;
      const footAlign = validAlign.includes(String(fields.receipt_foot_align || '').toLowerCase()) ? String(fields.receipt_foot_align).toLowerCase() : cur.receipt_foot_align;
      const footSize = validSize.includes(String(fields.receipt_foot_size || '').toLowerCase()) ? String(fields.receipt_foot_size).toLowerCase() : cur.receipt_foot_size;

      const titles = { ...cur.receipt_titles };
      if (fields.receipt_titles && typeof fields.receipt_titles === 'object') {
        const defaults = h.defaultReceiptTitles();
        for (const [k, defVal] of Object.entries(defaults)) {
          if (k in fields.receipt_titles) {
            const v = String(fields.receipt_titles[k] || '').trim().slice(0, 80);
            titles[k] = v || defVal;
          }
        }
      }

      const rawMethods = fields.payment_methods !== undefined ? String(fields.payment_methods) : cur.payment_methods;
      const parsedMethods = h.parsePaymentMethods(rawMethods);
      const methodsCsv = parsedMethods.join(',').slice(0, 500);

      if (isNaN(taxRate) || taxRate < 0 || taxRate > 100 || isNaN(serviceRate) || serviceRate < 0 || serviceRate > 100) {
        throw new h.ApiError(422, 'Tax rate and service charge must be between 0% and 100%.');
      }

      db.prepare(
        `INSERT INTO pos_settings
         (business_id, currency_symbol, currency_code, tax_name, tax_rate, tax_inclusive,
          service_charge_rate, receipt_header, receipt_titles, receipt_note_comment,
          receipt_note_align, receipt_note_size, receipt_footer, receipt_foot_align,
          receipt_foot_size, printer_name, paper_width, auto_print_receipt,
          kitchen_printer_enabled, payment_methods, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(business_id) DO UPDATE SET
           currency_symbol = excluded.currency_symbol,
           currency_code = excluded.currency_code,
           tax_name = excluded.tax_name,
           tax_rate = excluded.tax_rate,
           tax_inclusive = excluded.tax_inclusive,
           service_charge_rate = excluded.service_charge_rate,
           receipt_header = excluded.receipt_header,
           receipt_titles = excluded.receipt_titles,
           receipt_note_comment = excluded.receipt_note_comment,
           receipt_note_align = excluded.receipt_note_align,
           receipt_note_size = excluded.receipt_note_size,
           receipt_footer = excluded.receipt_footer,
           receipt_foot_align = excluded.receipt_foot_align,
           receipt_foot_size = excluded.receipt_foot_size,
           printer_name = excluded.printer_name,
           paper_width = excluded.paper_width,
           auto_print_receipt = excluded.auto_print_receipt,
           kitchen_printer_enabled = excluded.kitchen_printer_enabled,
           payment_methods = excluded.payment_methods,
           updated_at = excluded.updated_at`
      ).run(
        businessId, currencySymbol, currencyCode, taxName, h.round2(taxRate), taxInclusive,
        h.round2(serviceRate), receiptHeader || null, JSON.stringify(titles), receiptNote || null,
        noteAlign, noteSize, receiptFooter || 'Thank you for dining with us!', footAlign, footSize,
        printerName || null, paperWidth, autoPrint, kitchenPrinter, methodsCsv, h.localTimestamp()
      );

      return h.sendJson(res, { success: true, message: 'POS settings saved.', settings: h.getBusinessSettings(businessId) });
    }

    if (action === 'create_user') {
      const username = String(fields.username || '').trim();
      const firstName = String(fields.first_name || '').trim();
      const lastName = String(fields.last_name || '').trim();
      const phone = String(fields.phone || '').trim();
      const email = String(fields.email || '').trim();
      const info = String(fields.info || '').trim();
      const role = String(fields.role || 'cashier').trim().toLowerCase();
      const password = String(fields.password || '');

      if (username.length < 3 || username.length > 50 || !/^[A-Za-z0-9._-]+$/.test(username)) {
        throw new h.ApiError(422, 'Username must be 3-50 characters (letters, numbers, ., _, -).');
      }
      if (!firstName || !lastName || !phone || !h.isValidEmail(email)) {
        throw new h.ApiError(422, 'Enter valid first name, last name, phone, and email.');
      }
      if (!VALID_ROLES.includes(role)) throw new h.ApiError(422, 'Invalid staff role.');
      if (role === 'admin' && currentRole !== 'admin') throw new h.ApiError(403, 'Only an Administrator can create another Administrator.');
      if (password.length < 8 || password.length > 72) throw new h.ApiError(422, 'Password must be between 8 and 72 characters.');

      try {
        const out = db.prepare(
          'INSERT INTO users (business_id, username, first_name, last_name, phone, email, info, role, password_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(businessId, username, firstName, lastName, phone, email, info || null, role, h.hashPassword(password));
        return h.sendJson(res, { success: true, message: 'Staff account created.', id: Number(out.lastInsertRowid) }, 201);
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new h.ApiError(409, 'Username or email is already in use.');
        throw err;
      }
    }

    if (action === 'update_user') {
      const id = Number(fields.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid user ID is required.');
      const target = db.prepare('SELECT * FROM users WHERE id = ? AND business_id = ? LIMIT 1').get(id, businessId);
      if (!target) throw new h.ApiError(404, 'User not found.');
      if (String(target.role).toLowerCase() === 'admin' && currentRole !== 'admin') {
        throw new h.ApiError(403, 'Only an Administrator can modify an Administrator account.');
      }

      const username = String(fields.username !== undefined ? fields.username : target.username).trim();
      const firstName = String(fields.first_name !== undefined ? fields.first_name : target.first_name).trim();
      const lastName = String(fields.last_name !== undefined ? fields.last_name : target.last_name).trim();
      const phone = String(fields.phone !== undefined ? fields.phone : target.phone).trim();
      const email = String(fields.email !== undefined ? fields.email : target.email).trim();
      const info = String(fields.info !== undefined ? fields.info : (target.info || '')).trim();
      const role = String(fields.role !== undefined ? fields.role : target.role).trim().toLowerCase();
      const isActive = fields.is_active !== undefined ? (h.toBool(fields.is_active) ? 1 : 0) : Number(target.is_active);
      const password = String(fields.password || '');

      if (username.length < 3 || username.length > 50 || !/^[A-Za-z0-9._-]+$/.test(username)) {
        throw new h.ApiError(422, 'Username must be 3-50 characters (letters, numbers, ., _, -).');
      }
      if (!firstName || !lastName || !phone || !h.isValidEmail(email)) throw new h.ApiError(422, 'Enter valid name, phone, and email.');
      if (!VALID_ROLES.includes(role)) throw new h.ApiError(422, 'Invalid role.');
      if (role === 'admin' && currentRole !== 'admin') throw new h.ApiError(403, 'Only an Administrator can assign the Administrator role.');
      if (id === currentUid && isActive === 0) throw new h.ApiError(409, 'You cannot deactivate your own active account.');

      if (String(target.role).toLowerCase() === 'admin' && (role !== 'admin' || isActive === 0)) {
        const cnt = db.prepare("SELECT COUNT(*) AS c FROM users WHERE business_id = ? AND role = 'admin' AND is_active = 1").get(businessId);
        if (Number(cnt.c) <= 1) throw new h.ApiError(409, 'At least one active Administrator must remain.');
      }
      if (password && (password.length < 8 || password.length > 72)) {
        throw new h.ApiError(422, 'New password must be between 8 and 72 characters.');
      }

      try {
        if (password) {
          db.prepare(
            'UPDATE users SET username = ?, first_name = ?, last_name = ?, phone = ?, email = ?, info = ?, role = ?, is_active = ?, password_hash = ?, updated_at = ? WHERE id = ? AND business_id = ?'
          ).run(username, firstName, lastName, phone, email, info || null, role, isActive, h.hashPassword(password), h.localTimestamp(), id, businessId);
        } else {
          db.prepare(
            'UPDATE users SET username = ?, first_name = ?, last_name = ?, phone = ?, email = ?, info = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ? AND business_id = ?'
          ).run(username, firstName, lastName, phone, email, info || null, role, isActive, h.localTimestamp(), id, businessId);
        }
        return h.sendJson(res, { success: true, message: 'Staff account updated.' });
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new h.ApiError(409, 'That username or email is already in use.');
        throw err;
      }
    }

    if (action === 'toggle_user_status') {
      const id = Number(fields.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid user ID is required.');
      const target = db.prepare('SELECT id, role, is_active FROM users WHERE id = ? AND business_id = ? LIMIT 1').get(id, businessId);
      if (!target) throw new h.ApiError(404, 'User not found.');
      if (String(target.role).toLowerCase() === 'admin' && currentRole !== 'admin') {
        throw new h.ApiError(403, 'Only an Administrator can change an Administrator status.');
      }
      const nextActive = fields.is_active !== undefined ? (h.toBool(fields.is_active) ? 1 : 0) : (Number(target.is_active) ? 0 : 1);
      if (id === currentUid && nextActive === 0) throw new h.ApiError(409, 'You cannot deactivate your own active account.');
      if (String(target.role).toLowerCase() === 'admin' && nextActive === 0) {
        const cnt = db.prepare("SELECT COUNT(*) AS c FROM users WHERE business_id = ? AND role = 'admin' AND is_active = 1").get(businessId);
        if (Number(cnt.c) <= 1) throw new h.ApiError(409, 'At least one active Administrator must remain.');
      }
      db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ? AND business_id = ?')
        .run(nextActive, h.localTimestamp(), id, businessId);
      return h.sendJson(res, {
        success: true,
        is_active: Boolean(nextActive),
        message: nextActive ? 'Staff account activated.' : 'Staff account marked inactive.',
      });
    }

    if (action === 'delete_user') {
      h.requireRole(session, ['admin']);
      const id = Number(fields.id || 0);
      const force = h.toBool(fields.force, false);
      if (id <= 0) throw new h.ApiError(422, 'Valid user ID is required.');
      if (id === currentUid) throw new h.ApiError(409, 'You cannot delete your own account.');
      const target = db.prepare('SELECT id, role FROM users WHERE id = ? AND business_id = ? LIMIT 1').get(id, businessId);
      if (!target) throw new h.ApiError(404, 'User not found.');
      if (String(target.role).toLowerCase() === 'admin') {
        const cnt = db.prepare("SELECT COUNT(*) AS c FROM users WHERE business_id = ? AND role = 'admin' AND is_active = 1").get(businessId);
        if (Number(cnt.c) <= 1) throw new h.ApiError(409, 'Cannot delete the last active Administrator.');
      }
      try {
        runInTransaction(conn => {
          if (force) {
            conn.prepare('UPDATE orders SET cashier_id = ? WHERE cashier_id = ? AND business_id = ?').run(currentUid, id, businessId);
            conn.prepare('UPDATE order_payments SET processed_by = ? WHERE processed_by = ? AND business_id = ?').run(currentUid, id, businessId);
            conn.prepare('UPDATE refunds SET processed_by = ? WHERE processed_by = ? AND business_id = ?').run(currentUid, id, businessId);
          }
          conn.prepare('DELETE FROM users WHERE id = ? AND business_id = ?').run(id, businessId);
        });
        return h.sendJson(res, { success: true, message: 'Staff account deleted.' });
      } catch (err) {
        if (String(err.message).includes('FOREIGN KEY')) {
          throw new h.ApiError(409, 'This user has recorded sales or refunds. Deactivate the account instead.');
        }
        throw err;
      }
    }
  }

  throw new h.ApiError(400, 'Unsupported action or request method.');
}

module.exports = handleSettings;
