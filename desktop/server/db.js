'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DIRS, DB_PATH, ensureDirectories, appendLog } = require('./paths');

let db = null;

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA cache_size = -16000;
PRAGMA temp_store = MEMORY;
PRAGMA mmap_size = 134217728;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS businesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_name TEXT NOT NULL,
  reg_number TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT DEFAULT NULL,
  address TEXT NOT NULL,
  logo_path TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  info TEXT DEFAULT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_users_business ON users(business_id);

CREATE TABLE IF NOT EXISTS pos_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL UNIQUE,
  currency_symbol TEXT NOT NULL DEFAULT '₦',
  currency_code TEXT NOT NULL DEFAULT 'NGN',
  tax_name TEXT NOT NULL DEFAULT 'VAT',
  tax_rate REAL NOT NULL DEFAULT 7.5,
  tax_inclusive INTEGER NOT NULL DEFAULT 0,
  service_charge_rate REAL NOT NULL DEFAULT 0.0,
  receipt_header TEXT DEFAULT NULL,
  receipt_titles TEXT DEFAULT NULL,
  receipt_note_comment TEXT DEFAULT NULL,
  receipt_note_align TEXT NOT NULL DEFAULT 'left',
  receipt_note_size TEXT NOT NULL DEFAULT 'normal',
  receipt_footer TEXT NOT NULL DEFAULT 'Thank you for dining with us!',
  receipt_foot_align TEXT NOT NULL DEFAULT 'center',
  receipt_foot_size TEXT NOT NULL DEFAULT 'normal',
  printer_name TEXT DEFAULT NULL,
  paper_width TEXT NOT NULL DEFAULT '80mm',
  auto_print_receipt INTEGER NOT NULL DEFAULT 0,
  kitchen_printer_enabled INTEGER NOT NULL DEFAULT 0,
  payment_methods TEXT NOT NULL DEFAULT 'CASH,POS,TRANSFER',
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS menu_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(business_id, name),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_menu_cat_sort ON menu_categories(business_id, sort_order);

CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  category_id INTEGER DEFAULT NULL,
  name TEXT NOT NULL,
  sku TEXT DEFAULT NULL,
  description TEXT DEFAULT NULL,
  price REAL NOT NULL DEFAULT 0.0,
  cost_price REAL NOT NULL DEFAULT 0.0,
  image_path TEXT DEFAULT NULL,
  is_available INTEGER NOT NULL DEFAULT 1,
  is_taxable INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_menu_items_biz ON menu_items(business_id, is_available);
CREATE INDEX IF NOT EXISTS idx_menu_items_cat ON menu_items(category_id);

CREATE TABLE IF NOT EXISTS dining_tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  table_number TEXT NOT NULL,
  name TEXT DEFAULT NULL,
  section TEXT NOT NULL DEFAULT 'Main Hall',
  capacity INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'available',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(business_id, table_number),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_dining_tables_status ON dining_tables(business_id, status);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  order_number TEXT NOT NULL,
  receipt_number TEXT DEFAULT NULL,
  order_type TEXT NOT NULL DEFAULT 'dine_in',
  table_id INTEGER DEFAULT NULL,
  customer_name TEXT DEFAULT NULL,
  customer_phone TEXT DEFAULT NULL,
  cashier_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  subtotal REAL NOT NULL DEFAULT 0.0,
  discount_type TEXT NOT NULL DEFAULT 'none',
  discount_value REAL NOT NULL DEFAULT 0.0,
  discount_amount REAL NOT NULL DEFAULT 0.0,
  tax_rate REAL NOT NULL DEFAULT 0.0,
  tax_amount REAL NOT NULL DEFAULT 0.0,
  service_charge REAL NOT NULL DEFAULT 0.0,
  total_amount REAL NOT NULL DEFAULT 0.0,
  paid_amount REAL NOT NULL DEFAULT 0.0,
  change_amount REAL NOT NULL DEFAULT 0.0,
  notes TEXT DEFAULT NULL,
  opened_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  paid_at TEXT DEFAULT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(business_id, order_number),
  UNIQUE(business_id, receipt_number),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
  FOREIGN KEY (table_id) REFERENCES dining_tables(id) ON DELETE SET NULL,
  FOREIGN KEY (cashier_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(business_id, status, payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_paid_at ON orders(business_id, paid_at);
CREATE INDEX IF NOT EXISTS idx_orders_biz_pay_date ON orders(business_id, payment_status, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_biz_open_date ON orders(business_id, payment_status, opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_cashier_date ON orders(business_id, cashier_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_table ON orders(table_id);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  menu_item_id INTEGER DEFAULT NULL,
  item_name TEXT NOT NULL,
  unit_price REAL NOT NULL DEFAULT 0.0,
  quantity INTEGER NOT NULL DEFAULT 1,
  is_taxable INTEGER NOT NULL DEFAULT 1,
  line_total REAL NOT NULL DEFAULT 0.0,
  notes TEXT DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_status ON order_items(order_id, status);

CREATE TABLE IF NOT EXISTS order_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'CASH',
  amount REAL NOT NULL DEFAULT 0.0,
  reference TEXT DEFAULT NULL,
  processed_by INTEGER NOT NULL,
  paid_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (processed_by) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON order_payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_order_method ON order_payments(order_id, method);
CREATE INDEX IF NOT EXISTS idx_payments_biz_date ON order_payments(business_id, paid_at);

CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  refund_number TEXT NOT NULL,
  order_id INTEGER NOT NULL,
  amount REAL NOT NULL DEFAULT 0.0,
  method TEXT NOT NULL DEFAULT 'CASH',
  reason TEXT NOT NULL,
  processed_by INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(business_id, refund_number),
  FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (processed_by) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_biz_date ON refunds(business_id, created_at);

CREATE TABLE IF NOT EXISTS refund_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  refund_id INTEGER NOT NULL,
  order_item_id INTEGER DEFAULT NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0.0,
  amount REAL NOT NULL DEFAULT 0.0,
  FOREIGN KEY (refund_id) REFERENCES refunds(id) ON DELETE CASCADE,
  FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_refund_items_refund ON refund_items(refund_id);
`;

function initDb() {
  if (db) return db;
  ensureDirectories();
  db = new DatabaseSync(DB_PATH);
  const oldColumns = db.prepare('PRAGMA table_info(orders)').all();
  const marker = path.join(DIRS.backups, 'upgrade.pending');
  const upgrading = oldColumns.length && !oldColumns.some(c => c.name === 'revision');
  if (oldColumns.length && (upgrading || fs.existsSync(marker))) {
    createBackup('pre-upgrade');
  }
  if (fs.existsSync(marker)) fs.unlinkSync(marker);
  db.exec(SCHEMA_SQL);
  // Upgrade existing installations without rebuilding orders or rewriting receipts.
  runInTransaction(conn => {
    const columns = conn.prepare('PRAGMA table_info(orders)').all().map(c => c.name);
    for (const [name, type] of Object.entries({
      revision: 'INTEGER NOT NULL DEFAULT 1', checkout_key: 'TEXT', checkout_hash: 'TEXT',
    })) {
      if (!columns.includes(name)) conn.exec(`ALTER TABLE orders ADD COLUMN ${name} ${type}`);
    }
    conn.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_checkout ON orders(business_id, checkout_key)');
  });
  appendLog('INFO', `SQLite initialized at ${DB_PATH}`);
  autoDailyBackup();
  dailyTimer = setInterval(autoDailyBackup, 60 * 60 * 1000);
  dailyTimer.unref();
  return db;
}

function getDb() {
  return db || initDb();
}

function runInTransaction(fn) {
  const conn = getDb();
  conn.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(conn);
    conn.exec('COMMIT');
    return result;
  } catch (err) {
    try { conn.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

// VACUUM INTO reads the committed SQLite snapshot, including WAL pages.
// Only replace a known-good backup after the new file passes validation.
function snapshot(destination) {
  const staging = destination + '.' + require('node:crypto').randomUUID() + '.tmp';
  try {
    getDb().prepare('VACUUM INTO ?').run(staging);
    const copy = new DatabaseSync(staging, { readOnly: true });
    try {
      if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
        throw new Error('SQLite backup failed its integrity check.');
      }
      const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
      for (const [, name] of SCHEMA_SQL.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)) {
        if (!tables.includes(name)) throw new Error('Missing backup table: ' + name);
      }
    } finally {
      copy.close();
    }
    fs.renameSync(staging, destination);
    return destination;
  } finally {
    if (fs.existsSync(staging)) fs.unlinkSync(staging);
  }
}

function createBackup(tag = 'manual') {
  ensureDirectories();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return snapshot(path.join(DIRS.backups, `restaurant_${tag}_${stamp}.db`));
}

let dailyTimer, lastSnapshot;
function autoDailyBackup() {
  try {
    if (!db || !fs.existsSync(DB_PATH)) return;
    const day = db.prepare("SELECT date('now', 'localtime') AS day, total_changes() AS changes").get();
    const dest = path.join(DIRS.backups, `restaurant_daily_${day.day}.db`);
    const signature = day.day + '/' + day.changes;
    if (lastSnapshot === signature && fs.existsSync(dest)) return;
    snapshot(dest);
    lastSnapshot = signature;
    const dailies = fs.readdirSync(DIRS.backups)
      .filter(f => /^restaurant_daily_\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse();
    for (const old of dailies.slice(14)) fs.unlinkSync(path.join(DIRS.backups, old));
  } catch (err) {
    appendLog('WARN', `Daily backup failed, will retry: ${err.message}`);
  }
}

function closeDb() {
  if (db) {
    clearInterval(dailyTimer);
    autoDailyBackup();
    lastSnapshot = null;
    try { db.exec('PRAGMA optimize'); } catch (_) {}
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (_) {}
    try { db.close(); } catch (_) {}
    db = null;
  }
}

module.exports = {
  initDb,
  getDb,
  runInTransaction,
  createBackup,
  closeDb,
};
