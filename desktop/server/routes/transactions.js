'use strict';

const { getDb } = require('../db');
const h = require('../helpers');

function handleTransactions(req, res, method, query) {
  const session = h.requireAuth(req);
  h.requireRole(session, ['admin', 'manager', 'cashier']);
  const businessId = session.business.id;
  const isManager = ['admin', 'manager'].includes(String(session.user.role || '').toLowerCase());
  if (method !== 'GET') throw new h.ApiError(405, 'Only GET requests are supported on transactions.');

  const action = String(query.action || '').trim().toLowerCase();
  const db = getDb();

  if (action === 'receipt') {
    const id = Number(query.id || 0);
    const receiptNumber = String(query.receipt_number || '').trim();
    if (id <= 0 && !receiptNumber) throw new h.ApiError(422, 'Provide a transaction id or receipt_number.');

    const o = id > 0
      ? db.prepare(
          `SELECT o.*, t.table_number, t.name AS table_name,
                  (u.first_name || ' ' || u.last_name) AS cashier_name, u.username AS cashier_username
           FROM orders o
           LEFT JOIN dining_tables t ON t.id = o.table_id
           INNER JOIN users u ON u.id = o.cashier_id
           WHERE o.id = ? AND o.business_id = ? LIMIT 1`
        ).get(id, businessId)
      : db.prepare(
          `SELECT o.*, t.table_number, t.name AS table_name,
                  (u.first_name || ' ' || u.last_name) AS cashier_name, u.username AS cashier_username
           FROM orders o
           LEFT JOIN dining_tables t ON t.id = o.table_id
           INNER JOIN users u ON u.id = o.cashier_id
           WHERE (o.receipt_number = ? OR o.order_number = ?) AND o.business_id = ? LIMIT 1`
        ).get(receiptNumber, receiptNumber, businessId);

    if (!o) throw new h.ApiError(404, 'Receipt not found.');
    if (!isManager && Number(o.cashier_id) !== session.user.id) {
      throw new h.ApiError(403, 'You can only view receipts you processed.');
    }
    const orderId = Number(o.id);

    const items = db.prepare(
      'SELECT id, menu_item_id, item_name, unit_price, quantity, line_total, notes, status FROM order_items WHERE order_id = ? ORDER BY id ASC'
    ).all(orderId).map(r => ({
      id: Number(r.id),
      menu_item_id: r.menu_item_id != null ? Number(r.menu_item_id) : null,
      item_name: String(r.item_name),
      unit_price: Number(r.unit_price),
      quantity: Number(r.quantity),
      line_total: Number(r.line_total),
      notes: String(r.notes || ''),
      status: String(r.status),
    }));

    const payments = db.prepare(
      `SELECT p.id, p.method, p.amount, p.reference, p.paid_at,
              (u.first_name || ' ' || u.last_name) AS processed_by_name
       FROM order_payments p
       INNER JOIN users u ON u.id = p.processed_by
       WHERE p.order_id = ? ORDER BY p.id ASC`
    ).all(orderId).map(r => ({
      id: Number(r.id),
      method: String(r.method),
      amount: Number(r.amount),
      reference: String(r.reference || ''),
      paid_at: String(r.paid_at),
      processed_by_name: String(r.processed_by_name).trim(),
    }));

    const refunds = db.prepare(
      `SELECT r.id, r.refund_number, r.amount, r.method, r.reason, r.created_at,
              (u.first_name || ' ' || u.last_name) AS processed_by_name
       FROM refunds r
       INNER JOIN users u ON u.id = r.processed_by
       WHERE r.order_id = ? ORDER BY r.id ASC`
    ).all(orderId).map(r => ({
      id: Number(r.id),
      refund_number: String(r.refund_number),
      amount: Number(r.amount),
      method: String(r.method),
      reason: String(r.reason),
      created_at: String(r.created_at),
      processed_by_name: String(r.processed_by_name).trim(),
    }));

    const refundedAmount = refunds.reduce((s, r) => s + r.amount, 0);

    return h.sendJson(res, {
      success: true,
      business: session.business,
      settings: h.getBusinessSettings(businessId),
      receipt: {
        id: orderId,
        order_number: String(o.order_number),
        receipt_number: String(o.receipt_number || ''),
        order_type: String(o.order_type),
        table_number: String(o.table_number || ''),
        table_name: String(o.table_name || ''),
        customer_name: String(o.customer_name || ''),
        customer_phone: String(o.customer_phone || ''),
        cashier_name: String(o.cashier_name || '').trim() || String(o.cashier_username),
        status: String(o.status),
        payment_status: String(o.payment_status),
        subtotal: Number(o.subtotal),
        discount_amount: Number(o.discount_amount),
        tax_rate: Number(o.tax_rate),
        tax_amount: Number(o.tax_amount),
        service_charge: Number(o.service_charge),
        total_amount: Number(o.total_amount),
        paid_amount: Number(o.paid_amount),
        change_amount: Number(o.change_amount),
        refunded_amount: h.round2(refundedAmount),
        net_amount: h.round2(Number(o.total_amount) - refundedAmount),
        notes: String(o.notes || ''),
        opened_at: String(o.opened_at),
        paid_at: o.paid_at,
        items,
        payments,
        refunds,
      },
    });
  }

  const dateFrom = h.validDateOrDefault(query.date_from, h.localDate(-29));
  const dateTo = h.validDateOrDefault(query.date_to, h.localDate(0));
  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(100, Math.max(5, Number(query.limit || 25)));
  const offset = (page - 1) * limit;

  const where = [
    'o.business_id = ?',
    "o.payment_status IN ('paid','partially_refunded','refunded')",
    'o.paid_at >= ?',
    'o.paid_at <= ?',
  ];
  const params = [businessId, `${dateFrom} 00:00:00`, `${dateTo} 23:59:59`];

  if (!isManager) {
    where.push('o.cashier_id = ?');
    params.push(session.user.id);
  }

  const orderType = String(query.order_type || '').trim().toLowerCase();
  if (['dine_in', 'takeaway', 'delivery'].includes(orderType)) {
    where.push('o.order_type = ?');
    params.push(orderType);
  }
  const status = String(query.status || '').trim().toLowerCase();
  if (['paid', 'partially_refunded', 'refunded'].includes(status)) {
    where.push('o.payment_status = ?');
    params.push(status);
  }
  if (isManager && query.cashier_id) {
    where.push('o.cashier_id = ?');
    params.push(Number(query.cashier_id));
  }
  const pm = String(query.payment_method || '').trim();
  if (pm) {
    where.push('EXISTS (SELECT 1 FROM order_payments op WHERE op.order_id = o.id AND LOWER(op.method) = LOWER(?))');
    params.push(pm);
  }
  const search = String(query.search || '').trim();
  if (search) {
    where.push('(o.receipt_number LIKE ? OR o.order_number LIKE ? OR o.customer_name LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like);
  }

  const whereSql = where.join(' AND ');
  const sumRow = db.prepare(
    `SELECT COUNT(*) AS total_count,
            COALESCE(SUM(o.total_amount), 0) AS gross_total
     FROM orders o WHERE ${whereSql}`
  ).get(...params) || { total_count: 0, gross_total: 0 };

  const refSumRow = db.prepare(
    `SELECT COALESCE(SUM(r.amount), 0) AS refunded_total
     FROM refunds r
     INNER JOIN orders o ON o.id = r.order_id
     WHERE ${whereSql}`
  ).get(...params) || { refunded_total: 0 };
  sumRow.refunded_total = refSumRow.refunded_total;

  const rows = db.prepare(
    `SELECT o.id, o.order_number, o.receipt_number, o.order_type, t.table_number,
            o.customer_name, o.status, o.payment_status, o.subtotal, o.discount_amount,
            o.tax_amount, o.service_charge, o.total_amount, o.paid_amount, o.change_amount,
            o.paid_at, o.opened_at,
            (u.first_name || ' ' || u.last_name) AS cashier_name,
            (SELECT GROUP_CONCAT(DISTINCT op.method) FROM order_payments op WHERE op.order_id = o.id) AS payment_methods,
            (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled') AS item_count,
            (SELECT COALESCE(SUM(r.amount), 0) FROM refunds r WHERE r.order_id = o.id) AS refunded_amount
     FROM orders o
     LEFT JOIN dining_tables t ON t.id = o.table_id
     INNER JOIN users u ON u.id = o.cashier_id
     WHERE ${whereSql}
     ORDER BY o.paid_at DESC, o.id DESC
     LIMIT ? OFFSET ?`
  ).all(...params, limit, offset);

  const transactions = rows.map(r => ({
    id: Number(r.id),
    order_number: String(r.order_number),
    receipt_number: String(r.receipt_number || ''),
    order_type: String(r.order_type),
    table_number: String(r.table_number || ''),
    customer_name: String(r.customer_name || ''),
    cashier_name: String(r.cashier_name || '').trim(),
    status: String(r.status),
    payment_status: String(r.payment_status),
    payment_methods: String(r.payment_methods || '').replace(/,/g, ', '),
    item_count: Number(r.item_count),
    subtotal: Number(r.subtotal),
    discount_amount: Number(r.discount_amount),
    tax_amount: Number(r.tax_amount),
    service_charge: Number(r.service_charge),
    total_amount: Number(r.total_amount),
    paid_amount: Number(r.paid_amount),
    change_amount: Number(r.change_amount),
    refunded_amount: Number(r.refunded_amount),
    net_amount: h.round2(Number(r.total_amount) - Number(r.refunded_amount)),
    paid_at: String(r.paid_at || r.opened_at),
  }));

  const totalCount = Number(sumRow.total_count);
  return h.sendJson(res, {
    success: true,
    filters: { date_from: dateFrom, date_to: dateTo },
    summary: {
      total_count: totalCount,
      gross_total: h.round2(sumRow.gross_total),
      refunded_total: h.round2(sumRow.refunded_total),
      net_total: h.round2(Number(sumRow.gross_total) - Number(sumRow.refunded_total)),
    },
    pagination: {
      page,
      limit,
      total: totalCount,
      total_pages: Math.ceil(totalCount / limit),
    },
    transactions,
  });
}

module.exports = handleTransactions;
