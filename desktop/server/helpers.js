'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DIRS } = require('./paths');
const { getDb } = require('./db');

const sessions = new Map(); // token -> { userId, businessId, role, createdAt }

const ROLE_LABELS = {
  admin: 'Administrator',
  manager: 'Manager',
  cashier: 'Cashier',
  waiter: 'Waiter',
  kitchen: 'Kitchen Staff',
};

function formatRole(role) {
  const key = String(role || 'cashier').toLowerCase();
  return ROLE_LABELS[key] || String(role || 'Staff').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function formatUser(row) {
  const role = String(row.role || 'cashier');
  return {
    id: Number(row.id),
    business_id: Number(row.business_id),
    username: String(row.username),
    first_name: String(row.first_name),
    last_name: String(row.last_name),
    full_name: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    info: row.info != null ? String(row.info) : '',
    role,
    role_label: formatRole(role),
    is_active: row.is_active !== undefined ? Boolean(row.is_active) : true,
    last_login_at: row.last_login_at || null,
  };
}

function formatBusiness(row) {
  return {
    id: Number(row.id),
    business_name: String(row.business_name),
    reg_number: String(row.reg_number),
    phone: String(row.phone),
    email: row.email != null ? String(row.email) : '',
    address: String(row.address),
    logo_path: String(row.logo_path),
  };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${key}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function createSession(res, userRow) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, {
    userId: Number(userRow.id),
    businessId: Number(userRow.business_id),
    role: String(userRow.role),
    createdAt: Date.now(),
  });
  res.setHeader('Set-Cookie', `POS_SID=${token}; Path=/; HttpOnly; SameSite=Lax`);
  return token;
}

function destroySession(req, res) {
  const cookies = parseCookies(req);
  if (cookies.POS_SID) sessions.delete(cookies.POS_SID);
  res.setHeader('Set-Cookie', 'POS_SID=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
}

function fetchPrimaryBusiness() {
  const row = getDb().prepare(
    'SELECT id, business_name, reg_number, phone, email, address, logo_path FROM businesses ORDER BY id ASC LIMIT 1'
  ).get();
  return row || null;
}

function fetchActiveSession(req) {
  const cookies = parseCookies(req);
  const token = cookies.POS_SID;
  if (!token || !sessions.has(token)) return null;
  const sess = sessions.get(token);

  const row = getDb().prepare(
    `SELECT u.id, u.business_id, u.username, u.first_name, u.last_name,
            u.phone, u.email, u.info, u.role, u.is_active, u.last_login_at,
            b.business_name, b.reg_number, b.phone AS business_phone,
            b.email AS business_email, b.address AS business_address, b.logo_path
     FROM users u
     INNER JOIN businesses b ON b.id = u.business_id
     WHERE u.id = ? AND u.is_active = 1
     LIMIT 1`
  ).get(sess.userId);

  if (!row) {
    sessions.delete(token);
    return null;
  }

  return {
    user: formatUser(row),
    business: formatBusiness({
      id: row.business_id,
      business_name: row.business_name,
      reg_number: row.reg_number,
      phone: row.business_phone,
      email: row.business_email,
      address: row.business_address,
      logo_path: row.logo_path,
    }),
  };
}

function defaultReceiptTitles() {
  return {
    receipt_title: 'Receipt',
    receipt_label: 'Receipt #',
    order_label: 'Order #',
    cashier_label: 'Cashier',
    customer_label: 'Customer',
    date_label: 'Date',
    subtotal_label: 'Subtotal',
    discount_label: 'Discount',
    service_label: 'Service Charge',
    total_label: 'TOTAL',
    paid_label: 'Paid',
    change_label: 'Change',
  };
}

function parsePaymentMethods(csv) {
  const raw = String(csv || '').split(',');
  const list = [];
  const seen = new Set();
  for (const part of raw) {
    const label = part.trim().slice(0, 60);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(label);
  }
  return list.length ? list : ['CASH', 'POS', 'TRANSFER'];
}

function resolvePaymentMethod(method, allowedList) {
  const needle = String(method || '').trim().toLowerCase();
  if (!needle) return null;
  for (const m of allowedList) {
    if (m.toLowerCase() === needle) return m;
  }
  return null;
}

function getBusinessSettings(businessId) {
  const db = getDb();
  let row = db.prepare('SELECT * FROM pos_settings WHERE business_id = ? LIMIT 1').get(businessId);
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO pos_settings (business_id) VALUES (?)').run(businessId);
    row = db.prepare('SELECT * FROM pos_settings WHERE business_id = ? LIMIT 1').get(businessId) || {};
  }

  const titles = defaultReceiptTitles();
  if (row.receipt_titles) {
    try {
      const dec = JSON.parse(String(row.receipt_titles));
      if (dec && typeof dec === 'object') {
        for (const k of Object.keys(titles)) {
          if (typeof dec[k] === 'string' && dec[k].trim() !== '') {
            titles[k] = dec[k].trim().slice(0, 80);
          }
        }
      }
    } catch (_) {}
  }

  const methodsList = parsePaymentMethods(row.payment_methods || 'CASH,POS,TRANSFER');
  const validAlign = ['left', 'center', 'right'];
  const validSize = ['small', 'normal', 'large'];

  return {
    business_id: Number(businessId),
    currency_symbol: row.currency_symbol ? String(row.currency_symbol) : '\u20A6',
    currency_code: String(row.currency_code || 'NGN'),
    tax_name: String(row.tax_name || 'VAT'),
    tax_rate: Number(row.tax_rate ?? 7.5),
    tax_inclusive: Boolean(row.tax_inclusive),
    service_charge_rate: Number(row.service_charge_rate ?? 0),
    receipt_header: String(row.receipt_header || ''),
    receipt_titles: titles,
    receipt_note_comment: String(row.receipt_note_comment || ''),
    receipt_note_align: validAlign.includes(row.receipt_note_align) ? row.receipt_note_align : 'left',
    receipt_note_size: validSize.includes(row.receipt_note_size) ? row.receipt_note_size : 'normal',
    receipt_footer: String(row.receipt_footer || 'Thank you for dining with us!'),
    receipt_foot_align: validAlign.includes(row.receipt_foot_align) ? row.receipt_foot_align : 'center',
    receipt_foot_size: validSize.includes(row.receipt_foot_size) ? row.receipt_foot_size : 'normal',
    printer_name: String(row.printer_name || ''),
    paper_width: row.paper_width === '58mm' ? '58mm' : '80mm',
    auto_print_receipt: Boolean(row.auto_print_receipt),
    kitchen_printer_enabled: Boolean(row.kitchen_printer_enabled),
    payment_methods: methodsList.join(','),
    payment_methods_list: methodsList,
  };
}

function sendJson(res, payload, status = 200) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

class ApiError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function requireAuth(req) {
  const sess = fetchActiveSession(req);
  if (!sess) {
    throw new ApiError(401, 'Authentication required.', { authenticated: false });
  }
  return sess;
}

function requireRole(session, allowedRoles) {
  const role = String(session.user.role || '').toLowerCase();
  if (!allowedRoles.map(r => r.toLowerCase()).includes(role)) {
    throw new ApiError(403, 'You do not have permission to perform this action.');
  }
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function toBool(v, fallback = false) {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  const s = String(v).toLowerCase().trim();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

function round2(n) {
  if (!Number.isFinite(Number(n)) || Math.abs(Number(n)) >= 1e12) throw new ApiError(422, 'Invalid amount.');
  return require('./money').cents(n) / 100;
}

function localTimestamp(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function localDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function validDateOrDefault(dateStr, fallback) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr).trim())) return fallback;
  return String(dateStr).trim();
}

function generateDocumentNumber(prefix) {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  const ymd = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  return `${prefix.toUpperCase()}-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/**
 * Reads full request body and parses JSON, urlencoded, or multipart/form-data.
 */
function parseRequestBody(req, maxBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new ApiError(413, 'Upload exceeds maximum allowed size.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      const ct = String(req.headers['content-type'] || '');

      if (ct.toLowerCase().includes('application/json')) {
        try {
          const parsed = buf.length ? JSON.parse(buf.toString('utf8')) : {};
          resolve({ fields: parsed && typeof parsed === 'object' ? parsed : {}, files: {} });
        } catch (_) {
          resolve({ fields: {}, files: {} });
        }
        return;
      }

      if (ct.toLowerCase().includes('multipart/form-data')) {
        const m = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
        if (!m) {
          resolve({ fields: {}, files: {} });
          return;
        }
        const boundary = m[1] || m[2];
        resolve(parseMultipartBuffer(buf, boundary));
        return;
      }

      if (ct.toLowerCase().includes('application/x-www-form-urlencoded')) {
        const params = new URLSearchParams(buf.toString('utf8'));
        const fields = {};
        for (const [k, v] of params.entries()) fields[k] = v;
        resolve({ fields, files: {} });
        return;
      }

      resolve({ fields: {}, files: {} });
    });
  });
}

function parseMultipartBuffer(buffer, boundary) {
  const fields = {};
  const files = {};
  const sep = Buffer.from(`--${boundary}`);
  let pos = buffer.indexOf(sep);

  while (pos !== -1) {
    pos += sep.length;
    if (buffer.slice(pos, pos + 2).equals(Buffer.from('--'))) break;
    if (buffer.slice(pos, pos + 2).equals(Buffer.from('\r\n'))) pos += 2;

    const next = buffer.indexOf(sep, pos);
    if (next === -1) break;

    let part = buffer.slice(pos, next);
    if (part.slice(-2).equals(Buffer.from('\r\n'))) part = part.slice(0, -2);

    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd !== -1) {
      const headerStr = part.slice(0, headerEnd).toString('utf8');
      const body = part.slice(headerEnd + 4);

      const dispMatch = headerStr.match(/Content-Disposition:\s*form-data;\s*name="([^"]+)"(?:;\s*filename="([^"]*)")?/i);
      if (dispMatch) {
        const fieldName = dispMatch[1];
        const filename = dispMatch[2];
        if (filename !== undefined) {
          const ctMatch = headerStr.match(/Content-Type:\s*([^\r\n]+)/i);
          if (body.length > 0) {
            files[fieldName] = {
              filename,
              contentType: ctMatch ? ctMatch[1].trim() : 'application/octet-stream',
              buffer: body,
              size: body.length,
            };
          }
        } else {
          fields[fieldName] = body.toString('utf8');
        }
      }
    }
    pos = next;
  }

  return { fields, files };
}

function detectImageExtension(buf) {
  if (!buf || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'png';
  // JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  // WEBP: RIFF....WEBP
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function saveUploadedImage(file, subDir, prefix = 'img', maxBytes = 2 * 1024 * 1024) {
  if (!file || !file.buffer || file.size <= 0) {
    throw new ApiError(422, 'Please upload a valid image file.');
  }
  if (file.size > maxBytes) {
    throw new ApiError(422, 'Image must be 2 MB or smaller.');
  }
  const ext = detectImageExtension(file.buffer);
  if (!ext) {
    throw new ApiError(422, 'Image must be a valid PNG, JPG, or WEBP file.');
  }

  const cleanSub = subDir === 'logos' ? 'logos' : 'menu';
  const targetDir = cleanSub === 'logos' ? DIRS.logos : DIRS.menuUploads;
  fs.mkdirSync(targetDir, { recursive: true });

  const fileName = `${prefix}_${crypto.randomBytes(8).toString('hex')}.${ext}`;
  const fullPath = path.join(targetDir, fileName);
  fs.writeFileSync(fullPath, file.buffer);
  return `uploads/${cleanSub}/${fileName}`;
}

function deleteUploadedFile(relPath) {
  if (!relPath || !String(relPath).startsWith('uploads/')) return;
  const fullPath = path.join(DIRS.root, relPath);
  try {
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  } catch (_) {}
}

module.exports = {
  ApiError,
  formatRole,
  formatUser,
  formatBusiness,
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  fetchPrimaryBusiness,
  fetchActiveSession,
  defaultReceiptTitles,
  parsePaymentMethods,
  resolvePaymentMethod,
  getBusinessSettings,
  sendJson,
  requireAuth,
  requireRole,
  isValidEmail,
  toBool,
  round2,
  localTimestamp,
  localDate,
  validDateOrDefault,
  generateDocumentNumber,
  parseRequestBody,
  saveUploadedImage,
  deleteUploadedFile,
};
