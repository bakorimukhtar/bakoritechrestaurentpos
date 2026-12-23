'use strict';

const { getDb, runInTransaction } = require('../db');
const h = require('../helpers');

function handleRefunds(req, res, method, query, fields) {
  const session = h.requireAuth(req);
  h.requireRole(session, ['admin', 'manager']);
  const businessId = session.business.id;
  const userId = session.user.id;
  const action = String(fields.action || query.action || '').trim().toLowerCase();
  const db = getDb();
  const settings = h.getBusinessSettings(businessId);
  const allowedMethods = settings.payment_methods_list;

  if (method === 'GET') {
    if (action === 'lookup') {
      const q = String(query.query || query.receipt_number || query.id || '').trim();
      if (!q) throw new h.ApiError(422, 'Enter a receipt number, order number, or ID.');

      const o = db.prepare(
        `SELECT o.*, (u.first_name || ' ' || u.last_name) AS cashier_name
         FROM orders o
         INNER JOIN users u ON u.id = o.cashier_id
         WHERE o.business_id = ?
           AND o.payment_status IN ('paid','partially_refunded','refunded')
           AND (o.receipt_number = ? OR o.order_number = ? OR o.id = ?)
         LIMIT 1`
      ).get(businessId, q, q, /^\d+$/.test(q) ? Number(q) : 0);

      if (!o) throw new h.ApiError(404, 'No paid order found for that receipt or order number.');
      const orderId = Number(o.id);

      const refSum = db.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE order_id = ?').get(orderId);
      const refundedAmount = h.round2(refSum ? refSum.s : 0);
      const refundable = Math.max(0, h.round2(Number(o.total_amount) - refundedAmount));

      const items = db.prepare(
        `SELECT oi.id, oi.item_name, oi.unit_price, oi.quantity, oi.line_total,
                COALESCE((SELECT SUM(ri.quantity) FROM refund_items ri WHERE ri.order_item_id = oi.id), 0) AS refunded_qty
         FROM order_items oi
         WHERE oi.order_id = ? ORDER BY oi.id ASC`
      ).all(orderId).map(r => ({
        id: Number(r.id),
        item_name: String(r.item_name),
        unit_price: Number(r.unit_price),
        quantity: Number(r.quantity),
        line_total: Number(r.line_total),
        refunded_qty: Number(r.refunded_qty),
        remaining_qty: Math.max(0, Number(r.quantity) - Number(r.refunded_qty)),
      }));

      const payments = db.prepare('SELECT method, amount, reference FROM order_payments WHERE order_id = ? ORDER BY id ASC').all(orderId);

      return h.sendJson(res, {
        success: true,
        order: {
          id: orderId,
          order_number: String(o.order_number),
          receipt_number: String(o.receipt_number || ''),
          customer_name: String(o.customer_name || ''),
          cashier_name: String(o.cashier_name || '').trim(),
          payment_status: String(o.payment_status),
          total_amount: Number(o.total_amount),
          refunded_amount: refundedAmount,
          refundable_amount: refundable,
          paid_at: o.paid_at,
          items,
          payments,
        },
      });
    }

    const dateFrom = h.validDateOrDefault(query.date_from, h.localDate(-29));
    const dateTo = h.validDateOrDefault(query.date_to, h.localDate(0));
    const where = ['r.business_id = ?', 'r.created_at >= ?', 'r.created_at <= ?'];
    const params = [businessId, `${dateFrom} 00:00:00`, `${dateTo} 23:59:59`];

    const rfMethod = String(query.method || '').trim();
    if (rfMethod) {
      where.push('LOWER(r.method) = LOWER(?)');
      params.push(rfMethod);
    }
    const search = String(query.search || '').trim();
    if (search) {
      where.push('(r.refund_number LIKE ? OR o.receipt_number LIKE ? OR o.order_number LIKE ? OR r.reason LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const rows = db.prepare(
      `SELECT r.id, r.refund_number, r.order_id, r.amount, r.method, r.reason, r.created_at,
              o.order_number, o.receipt_number, o.total_amount AS order_total, o.payment_status,
              (u.first_name || ' ' || u.last_name) AS processed_by_name
       FROM refunds r
       INNER JOIN orders o ON o.id = r.order_id
       INNER JOIN users u ON u.id = r.processed_by
       WHERE ${where.join(' AND ')}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT 200`
    ).all(...params);

    let totalAmount = 0;
    const refunds = rows.map(r => {
      const amt = Number(r.amount);
      totalAmount += amt;
      return {
        id: Number(r.id),
        refund_number: String(r.refund_number),
        order_id: Number(r.order_id),
        order_number: String(r.order_number),
        receipt_number: String(r.receipt_number || ''),
        order_total: Number(r.order_total),
        order_status: String(r.payment_status),
        amount: amt,
        method: String(r.method),
        reason: String(r.reason),
        processed_by_name: String(r.processed_by_name || '').trim(),
        created_at: String(r.created_at),
      };
    });

    return h.sendJson(res, {
      success: true,
      filters: { date_from: dateFrom, date_to: dateTo },
      summary: { count: refunds.length, total_amount: h.round2(totalAmount) },
      refunds,
    });
  }

  if (method === 'POST' && action === 'create') {
    h.requireRole(session, ['admin', 'manager']);

    const orderId = Number(fields.order_id || 0);
    const rawMethod = String(fields.method || allowedMethods[0] || 'CASH').trim();
    const rfMethod = h.resolvePaymentMethod(rawMethod, allowedMethods);
    const reason = String(fields.reason || '').trim().slice(0, 500);
    const reqAmount = fields.amount !== undefined && fields.amount !== '' ? h.round2(fields.amount) : 0;
    const reqItems = Array.isArray(fields.items) ? fields.items : [];
    const fullRefund = Boolean(fields.full_refund);

    if (orderId <= 0) throw new h.ApiError(422, 'Valid order_id is required.');
    if (!rfMethod) throw new h.ApiError(422, `Invalid refund method: ${rawMethod}`);
    if (!reason) throw new h.ApiError(422, 'Please provide a reason for this refund.');

    const result = runInTransaction(conn => {
      const order = conn.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ? LIMIT 1').get(orderId, businessId);
      if (!order) throw new h.ApiError(404, 'Order not found.');
      if (!['paid', 'partially_refunded'].includes(order.payment_status)) {
        throw new h.ApiError(409, 'Only paid orders can be refunded.');
      }

      const refSum = conn.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE order_id = ?').get(orderId);
      const alreadyRefunded = h.round2(refSum ? refSum.s : 0);
      const remaining = Math.max(0, h.round2(Number(order.total_amount) - alreadyRefunded));
      if (remaining <= 0) throw new h.ApiError(409, 'This order has already been fully refunded.');

      const validatedLines = [];
      let refundAmount = 0;

      if (fullRefund) {
        refundAmount = remaining;
      } else if (reqItems.length > 0) {
        const oiRows = conn.prepare(
          `SELECT oi.id, oi.item_name, oi.unit_price, oi.quantity,
                  COALESCE((SELECT SUM(ri.quantity) FROM refund_items ri WHERE ri.order_item_id = oi.id), 0) AS refunded_qty
           FROM order_items oi WHERE oi.order_id = ?`
        ).all(orderId);
        const oiMap = new Map(oiRows.map(r => [Number(r.id), r]));

        for (const it of reqItems) {
          const oiId = Number(it.order_item_id || 0);
          const qty = Number(it.quantity || 0);
          const src = oiMap.get(oiId);
          if (!src || !Number.isInteger(qty) || qty <= 0) throw new h.ApiError(422, 'Invalid refund line item or quantity.');
          const availQty = Number(src.quantity) - Number(src.refunded_qty);
          if (qty > availQty) throw new h.ApiError(422, `Refund quantity exceeds remaining quantity for ${src.item_name}.`);
          const lineAmt = h.round2(Number(src.unit_price) * qty);
          refundAmount += lineAmt;
          validatedLines.push({
            order_item_id: oiId,
            item_name: String(src.item_name),
            quantity: qty,
            unit_price: Number(src.unit_price),
            amount: lineAmt,
          });
        }
        refundAmount = Math.min(remaining, h.round2(refundAmount));
      } else {
        refundAmount = reqAmount;
      }

      if (refundAmount <= 0) throw new h.ApiError(422, 'Refund amount must be greater than zero.');
      if (refundAmount > remaining + 0.001) throw new h.ApiError(422, `Refund amount cannot exceed remaining balance (${remaining}).`);

      const refundNumber = h.generateDocumentNumber('RFD');
      const now = h.localTimestamp();
      const ins = conn.prepare(
        'INSERT INTO refunds (business_id, refund_number, order_id, amount, method, reason, processed_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(businessId, refundNumber, orderId, refundAmount, rfMethod, reason, userId, now);
      const refundId = Number(ins.lastInsertRowid);

      if (validatedLines.length > 0) {
        const liStmt = conn.prepare(
          'INSERT INTO refund_items (refund_id, order_item_id, item_name, quantity, unit_price, amount) VALUES (?, ?, ?, ?, ?, ?)'
        );
        for (const vl of validatedLines) {
          liStmt.run(refundId, vl.order_item_id, vl.item_name, vl.quantity, vl.unit_price, vl.amount);
        }
      }

      const newRefundedTotal = h.round2(alreadyRefunded + refundAmount);
      const isFullyRefunded = newRefundedTotal + 0.001 >= Number(order.total_amount);
      const newStatus = isFullyRefunded ? 'refunded' : 'partially_refunded';

      conn.prepare('UPDATE orders SET status = ?, payment_status = ?, updated_at = ? WHERE id = ? AND business_id = ?')
        .run(newStatus, newStatus, now, orderId, businessId);

      return { refundId, refundNumber, refundAmount, isFullyRefunded, newStatus };
    });

    return h.sendJson(res, {
      success: true,
      message: result.isFullyRefunded ? 'Full refund processed.' : 'Partial refund processed.',
      refund: {
        id: result.refundId,
        refund_number: result.refundNumber,
        order_id: orderId,
        amount: result.refundAmount,
        method: rfMethod,
        reason,
        order_new_status: result.newStatus,
      },
    }, 201);
  }

  throw new h.ApiError(400, 'Unsupported action or request method.');
}

module.exports = handleRefunds;
