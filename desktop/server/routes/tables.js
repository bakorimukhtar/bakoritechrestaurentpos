'use strict';

const { getDb } = require('../db');
const h = require('../helpers');

const VALID_STATUSES = ['available', 'occupied', 'reserved', 'cleaning'];

function handleTables(req, res, method, query, fields) {
  const session = h.requireAuth(req);
  const businessId = session.business.id;
  const action = String(fields.action || query.action || '').trim().toLowerCase();
  const db = getDb();

  if (method === 'GET') {
    const where = ['t.business_id = ?'];
    const params = [businessId];
    if (!query.include_inactive) where.push('t.is_active = 1');
    if (query.section) { where.push('t.section = ?'); params.push(String(query.section).trim()); }
    if (query.status && VALID_STATUSES.includes(String(query.status))) {
      where.push('t.status = ?');
      params.push(String(query.status));
    }

    const rows = db.prepare(
      `SELECT t.id, t.table_number, t.name, t.section, t.capacity, t.status, t.is_active,
              o.id AS open_order_id, o.order_number AS open_order_number,
              o.total_amount AS open_order_total, o.status AS open_order_status,
              o.opened_at AS open_order_time,
              (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled') AS open_item_count
       FROM dining_tables t
       LEFT JOIN orders o ON o.id = (
         SELECT o2.id FROM orders o2
         WHERE o2.table_id = t.id
           AND o2.business_id = t.business_id
           AND o2.payment_status = 'unpaid'
           AND o2.status NOT IN ('completed','cancelled','refunded')
         ORDER BY o2.id DESC LIMIT 1
       )
       WHERE ${where.join(' AND ')}
       ORDER BY t.section ASC, LENGTH(t.table_number) ASC, t.table_number ASC`
    ).all(...params);

    const sections = [];
    const counts = { total: 0, available: 0, occupied: 0, reserved: 0, cleaning: 0 };
    const tables = rows.map(r => {
      const sec = String(r.section);
      if (!sections.includes(sec)) sections.push(sec);
      if (Number(r.is_active) === 1) {
        counts.total++;
        if (counts[r.status] !== undefined) counts[r.status]++;
      }
      return {
        id: Number(r.id),
        table_number: String(r.table_number),
        name: String(r.name || ''),
        section: sec,
        capacity: Number(r.capacity),
        status: String(r.status),
        is_active: Boolean(r.is_active),
        open_order: r.open_order_id != null ? {
          id: Number(r.open_order_id),
          order_number: String(r.open_order_number),
          total_amount: Number(r.open_order_total),
          status: String(r.open_order_status),
          item_count: Number(r.open_item_count),
          opened_at: String(r.open_order_time),
        } : null,
      };
    });

    return h.sendJson(res, { success: true, summary: counts, sections, tables });
  }

  if (method === 'POST') {
    if (action === 'set_status') {
      const id = Number(fields.id || 0);
      const status = String(fields.status || '').trim().toLowerCase();
      if (id <= 0 || !VALID_STATUSES.includes(status)) throw new h.ApiError(422, 'Valid table ID and status are required.');
      const chk = db.prepare('SELECT id FROM dining_tables WHERE id = ? AND business_id = ?').get(id, businessId);
      if (!chk) throw new h.ApiError(404, 'Table not found.');
      db.prepare('UPDATE dining_tables SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?')
        .run(status, h.localTimestamp(), id, businessId);
      return h.sendJson(res, { success: true, message: 'Table status updated.' });
    }

    h.requireRole(session, ['admin', 'manager']);

    if (action === 'create') {
      const tableNumber = String(fields.table_number || '').trim();
      const name = String(fields.name || '').trim();
      const section = String(fields.section || '').trim() || 'Main Hall';
      const capacity = Number(fields.capacity || 4);
      const status = VALID_STATUSES.includes(String(fields.status || '').toLowerCase())
        ? String(fields.status).toLowerCase()
        : 'available';

      if (!tableNumber || tableNumber.length > 30) throw new h.ApiError(422, 'Table number/code is required (up to 30 characters).');
      if (capacity < 1 || capacity > 100) throw new h.ApiError(422, 'Capacity must be between 1 and 100 seats.');

      try {
        const out = db.prepare(
          'INSERT INTO dining_tables (business_id, table_number, name, section, capacity, status) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(businessId, tableNumber, name || null, section, capacity, status);
        return h.sendJson(res, { success: true, message: 'Table created.', id: Number(out.lastInsertRowid) }, 201);
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new h.ApiError(409, 'A table with that number already exists.');
        throw err;
      }
    }

    if (action === 'update') {
      const id = Number(fields.id || 0);
      const tableNumber = String(fields.table_number || '').trim();
      const name = String(fields.name || '').trim();
      const section = String(fields.section || '').trim() || 'Main Hall';
      const capacity = Number(fields.capacity || 4);
      const status = String(fields.status || 'available').trim().toLowerCase();
      const isActive = fields.is_active !== undefined ? (h.toBool(fields.is_active) ? 1 : 0) : 1;

      if (id <= 0 || !tableNumber || capacity < 1 || capacity > 100) throw new h.ApiError(422, 'Enter valid table details.');
      if (!VALID_STATUSES.includes(status)) throw new h.ApiError(422, 'Invalid table status.');

      try {
        db.prepare(
          'UPDATE dining_tables SET table_number = ?, name = ?, section = ?, capacity = ?, status = ?, is_active = ?, updated_at = ? WHERE id = ? AND business_id = ?'
        ).run(tableNumber, name || null, section, capacity, status, isActive, h.localTimestamp(), id, businessId);
        return h.sendJson(res, { success: true, message: 'Table updated.' });
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new h.ApiError(409, 'Another table already uses that number.');
        throw err;
      }
    }

    if (action === 'delete') {
      const id = Number(fields.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid table ID is required.');
      const openOrd = db.prepare(
        "SELECT id FROM orders WHERE table_id = ? AND business_id = ? AND payment_status = 'unpaid' AND status NOT IN ('completed','cancelled','refunded') LIMIT 1"
      ).get(id, businessId);
      if (openOrd) throw new h.ApiError(409, 'Cannot delete a table with an active unpaid order.');
      db.prepare('DELETE FROM dining_tables WHERE id = ? AND business_id = ?').run(id, businessId);
      return h.sendJson(res, { success: true, message: 'Table deleted.' });
    }
  }

  throw new h.ApiError(400, 'Unsupported action or request method.');
}

module.exports = handleTables;
