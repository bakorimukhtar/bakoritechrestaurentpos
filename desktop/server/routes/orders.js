'use strict';

const { getDb, runInTransaction } = require('../db');
const h = require('../helpers');
const money = require('../money');

const VALID_ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'];
const VALID_DISCOUNT_TYPES = ['none', 'fixed', 'percent'];
const VALID_KITCHEN_STATUS = ['open', 'preparing', 'ready', 'served'];

function fetchFullOrder(businessId, orderId) {
  const db = getDb();
  const o = db.prepare(
    `SELECT o.*, t.table_number, t.name AS table_name, t.section AS table_section,
            (u.first_name || ' ' || u.last_name) AS cashier_name, u.username AS cashier_username
     FROM orders o
     LEFT JOIN dining_tables t ON t.id = o.table_id
     INNER JOIN users u ON u.id = o.cashier_id
     WHERE o.id = ? AND o.business_id = ?
     LIMIT 1`
  ).get(orderId, businessId);
  if (!o) return null;

  const items = db.prepare(
    'SELECT id, menu_item_id, item_name, unit_price, quantity, is_taxable, line_total, notes, status FROM order_items WHERE order_id = ? ORDER BY id ASC'
  ).all(orderId).map(r => ({
    id: Number(r.id),
    menu_item_id: r.menu_item_id != null ? Number(r.menu_item_id) : null,
    item_name: String(r.item_name),
    unit_price: Number(r.unit_price),
    quantity: Number(r.quantity),
    is_taxable: Boolean(r.is_taxable),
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

  const refundedTotal = refunds.reduce((s, r) => s + r.amount, 0);

  return {
    id: Number(o.id),
    revision: Number(o.revision),
    order_number: String(o.order_number),
    receipt_number: String(o.receipt_number || ''),
    order_type: String(o.order_type),
    table_id: o.table_id != null ? Number(o.table_id) : null,
    table_number: String(o.table_number || ''),
    table_name: String(o.table_name || ''),
    table_section: String(o.table_section || ''),
    customer_name: String(o.customer_name || ''),
    customer_phone: String(o.customer_phone || ''),
    cashier_id: Number(o.cashier_id),
    cashier_name: String(o.cashier_name || '').trim() || String(o.cashier_username),
    status: String(o.status),
    payment_status: String(o.payment_status),
    subtotal: Number(o.subtotal),
    discount_type: String(o.discount_type),
    discount_value: Number(o.discount_value),
    discount_amount: Number(o.discount_amount),
    tax_rate: Number(o.tax_rate),
    tax_amount: Number(o.tax_amount),
    service_charge: Number(o.service_charge),
    total_amount: Number(o.total_amount),
    paid_amount: Number(o.paid_amount),
    change_amount: Number(o.change_amount),
    refunded_amount: h.round2(refundedTotal),
    refundable_amount: Math.max(0, h.round2(Number(o.total_amount) - refundedTotal)),
    notes: String(o.notes || ''),
    opened_at: String(o.opened_at),
    paid_at: o.paid_at,
    items,
    payments,
    refunds,
  };
}

function buildValidatedOrderLines(businessId, rawItems, discountType, discountValue, settings) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new h.ApiError(422, 'Add at least one item to the order.');
  }

  const db = getDb();
  const menuIds = [...new Set(rawItems.filter(l => l.menu_item_id).map(l => Number(l.menu_item_id)))];
  const menuMap = new Map();
  if (menuIds.length > 0) {
    const ph = menuIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT id, name, price, is_taxable FROM menu_items WHERE business_id = ? AND id IN (${ph})`).all(businessId, ...menuIds);
    for (const m of rows) menuMap.set(Number(m.id), m);
  }

  const lines = [];

  for (const line of rawItems) {
    const qty = Number(line.quantity || 0);
    if (!Number.isInteger(qty) || qty <= 0 || qty > 999) {
      throw new h.ApiError(422, 'Item quantity must be between 1 and 999.');
    }
    const menuId = line.menu_item_id ? Number(line.menu_item_id) : null;
    let itemName, unitPrice, isTaxable;

    if (menuId !== null) {
      const m = menuMap.get(menuId);
      if (!m) throw new h.ApiError(422, 'One or more selected menu items do not exist.');
      itemName = String(m.name);
      unitPrice = Number(m.price);
      isTaxable = Boolean(m.is_taxable);
    } else {
      itemName = String(line.item_name || '').trim();
      unitPrice = Number(line.unit_price ?? -1);
      isTaxable = line.is_taxable !== undefined ? Boolean(line.is_taxable) : true;
      if (!itemName || isNaN(unitPrice) || unitPrice < 0) {
        throw new h.ApiError(422, 'Custom items require a valid name and price.');
      }
    }

    unitPrice = h.round2(unitPrice);
    const lineTotal = money.cents(unitPrice) * qty / 100;
    lines.push({
      menu_item_id: menuId,
      item_name: itemName.slice(0, 150),
      unit_price: h.round2(unitPrice),
      quantity: qty,
      is_taxable: isTaxable ? 1 : 0,
      line_total: lineTotal,
      notes: String(line.notes || '').trim().slice(0, 300),
    });
  }

  const dType = VALID_DISCOUNT_TYPES.includes(discountType) ? discountType : 'none';
  const dVal = Math.max(0, Math.min(dType === 'percent' ? 100 : Infinity, h.round2(discountValue)));
  const t = money.totals(lines, dType, dVal, settings);
  return {
    lines, subtotal: t.subtotal, discount_type: dType, discount_value: dVal,
    discount_amount: t.discount, tax_rate: t.taxRate, tax_amount: t.taxAmount,
    service_charge: t.serviceCharge, total_amount: t.total,
  };
}

function normalizePaymentsInput(fields, allowedMethods) {
  const payments = [];
  if (Array.isArray(fields.payments) && fields.payments.length > 0) {
    for (const p of fields.payments) {
      const m = h.resolvePaymentMethod(p.method, allowedMethods);
      const amt = h.round2(p.amount);
      if (!m) throw new h.ApiError(422, `Invalid payment method: ${p.method}`);
      if (amt <= 0) throw new h.ApiError(422, 'Payment amount must be greater than zero.');
      payments.push({ method: m, amount: amt, reference: String(p.reference || '').trim().slice(0, 120) });
    }
  } else if (fields.payment_method) {
    const m = h.resolvePaymentMethod(fields.payment_method, allowedMethods);
    const amt = h.round2(fields.amount_tendered ?? fields.paid_amount ?? 0);
    if (!m) throw new h.ApiError(422, `Invalid payment method: ${fields.payment_method}`);
    if (amt <= 0) throw new h.ApiError(422, 'Enter a valid amount tendered.');
    payments.push({
      method: m,
      amount: amt,
      reference: String(fields.payment_reference || fields.reference || '').trim().slice(0, 120),
    });
  }
  return payments;
}

function staleOrder() {
  return new h.ApiError(409, 'This order changed. Reopen it from Open Orders and review the latest items.');
}

function handleOrders(req, res, method, query, fields) {
  const session = h.requireAuth(req);
  const businessId = session.business.id;
  const userId = session.user.id;
  const action = String(fields.action || query.action || '').trim().toLowerCase();
  const db = getDb();

  if (method === 'GET') {
    if (action === 'detail') {
      const id = Number(query.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid order ID is required.');
      const order = fetchFullOrder(businessId, id);
      if (!order) throw new h.ApiError(404, 'Order not found.');
      return h.sendJson(res, {
        success: true,
        order,
        business: session.business,
        settings: h.getBusinessSettings(businessId),
      });
    }

    const rows = db.prepare(
      `SELECT o.id, o.revision, o.order_number, o.order_type, o.table_id, t.table_number, t.name AS table_name,
              o.customer_name, o.status, o.payment_status, o.subtotal, o.discount_amount,
              o.tax_amount, o.service_charge, o.total_amount, o.notes, o.opened_at,
              (u.first_name || ' ' || u.last_name) AS cashier_name,
              (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled') AS item_count
       FROM orders o
       LEFT JOIN dining_tables t ON t.id = o.table_id
       INNER JOIN users u ON u.id = o.cashier_id
       WHERE o.business_id = ?
         AND o.payment_status = 'unpaid'
         AND o.status NOT IN ('completed','cancelled','refunded')
       ORDER BY o.opened_at DESC`
    ).all(businessId);

    const orders = rows.map(r => ({
      id: Number(r.id),
      revision: Number(r.revision),
      order_number: String(r.order_number),
      order_type: String(r.order_type),
      table_id: r.table_id != null ? Number(r.table_id) : null,
      table_number: String(r.table_number || ''),
      table_name: String(r.table_name || ''),
      customer_name: String(r.customer_name || ''),
      status: String(r.status),
      payment_status: String(r.payment_status),
      subtotal: Number(r.subtotal),
      discount_amount: Number(r.discount_amount),
      tax_amount: Number(r.tax_amount),
      service_charge: Number(r.service_charge),
      total_amount: Number(r.total_amount),
      item_count: Number(r.item_count),
      notes: String(r.notes || ''),
      cashier_name: String(r.cashier_name || '').trim(),
      opened_at: String(r.opened_at),
    }));

    return h.sendJson(res, { success: true, orders });
  }

  if (method === 'POST') {
    const settings = h.getBusinessSettings(businessId);
    const paying = action === 'checkout' || (action === 'create' && (fields.pay_now || fields.payments || fields.payment_method));
    const key = String(fields.checkout_key || '');
    const hash = paying ? require('node:crypto').createHash('sha256').update(JSON.stringify([userId, fields])).digest('hex') : null;

    if (paying) {
      if (!/^[a-zA-Z0-9_-]{16,64}$/.test(key)) throw new h.ApiError(422, 'Missing checkout identifier. Reload the sales console.');
      const previous = db.prepare('SELECT id, checkout_hash FROM orders WHERE business_id=? AND checkout_key=?').get(businessId, key);
      if (previous) {
        if (previous.checkout_hash !== hash) throw new h.ApiError(409, 'This checkout was used for another payment. Check Transactions.');
        return h.sendJson(res, { success: true, replayed: true, order: fetchFullOrder(businessId, previous.id), business: session.business, settings });
      }
    }
    function recordCheckout(conn, id, total) {
      if (fields.expected_total != null && money.cents(fields.expected_total) !== money.cents(total)) {
        throw new h.ApiError(409, 'Prices or taxes changed. Refresh the menu and review the total.');
      }
      conn.prepare('UPDATE orders SET checkout_key=?, checkout_hash=? WHERE id=? AND business_id=?').run(key, hash, id, businessId);
    }

    if (action === 'create') {
      const orderType = String(fields.order_type || 'dine_in').trim().toLowerCase();
      const tableId = fields.table_id ? Number(fields.table_id) : null;
      const customerName = String(fields.customer_name || '').trim().slice(0, 120);
      const customerPhone = String(fields.customer_phone || '').trim().slice(0, 30);
      const notes = String(fields.notes || '').trim().slice(0, 500);
      const discountType = String(fields.discount_type || 'none').trim().toLowerCase();
      const discountValue = Number(fields.discount_value || 0);
      const payNow = Boolean(fields.pay_now || fields.payments || fields.payment_method);

      if (!VALID_ORDER_TYPES.includes(orderType)) throw new h.ApiError(422, 'Invalid order type.');
      if (tableId !== null) {
        const t = db.prepare('SELECT id FROM dining_tables WHERE id = ? AND business_id = ? AND is_active = 1 LIMIT 1').get(tableId, businessId);
        if (!t) throw new h.ApiError(422, 'Selected dining table not found.');
      }

      const calc = buildValidatedOrderLines(businessId, fields.items, discountType, discountValue, settings);
      let payments = [];
      let paidAmount = 0;
      let changeAmount = 0;
      let receiptNumber = null;
      let status = 'open';
      let paymentStatus = 'unpaid';

      if (payNow) {
        payments = normalizePaymentsInput(fields, settings.payment_methods_list);
        if (payments.length === 0) throw new h.ApiError(422, 'Payment details are required to complete checkout.');
        paidAmount = h.round2(payments.reduce((s, p) => s + p.amount, 0));
        if (paidAmount + 0.001 < calc.total_amount) throw new h.ApiError(422, 'Amount tendered is less than the order total.');
        changeAmount = Math.max(0, h.round2(paidAmount - calc.total_amount));
        receiptNumber = h.generateDocumentNumber('RCP');
        status = 'completed';
        paymentStatus = 'paid';
      }

      const orderNumber = h.generateDocumentNumber('ORD');
      const now = h.localTimestamp();

      const orderId = runInTransaction(conn => {
        const resIns = conn.prepare(
          `INSERT INTO orders
           (business_id, order_number, receipt_number, order_type, table_id, customer_name, customer_phone,
            cashier_id, status, payment_status, subtotal, discount_type, discount_value, discount_amount,
            tax_rate, tax_amount, service_charge, total_amount, paid_amount, change_amount, notes, opened_at, paid_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          businessId, orderNumber, receiptNumber, orderType, tableId, customerName || null, customerPhone || null,
          userId, status, paymentStatus, calc.subtotal, calc.discount_type, calc.discount_value, calc.discount_amount,
          calc.tax_rate, calc.tax_amount, calc.service_charge, calc.total_amount, paidAmount, changeAmount,
          notes || null, now, payNow ? now : null
        );
        const oid = Number(resIns.lastInsertRowid);
        if (payNow) recordCheckout(conn, oid, calc.total_amount);

        const lineStmt = conn.prepare(
          'INSERT INTO order_items (order_id, menu_item_id, item_name, unit_price, quantity, is_taxable, line_total, notes, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const l of calc.lines) {
          lineStmt.run(oid, l.menu_item_id, l.item_name, l.unit_price, l.quantity, l.is_taxable, l.line_total, l.notes || null, payNow ? 'served' : 'pending');
        }

        if (payNow) {
          const payStmt = conn.prepare(
            'INSERT INTO order_payments (business_id, order_id, method, amount, reference, processed_by, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
          );
          for (const p of payments) {
            payStmt.run(businessId, oid, p.method, p.amount, p.reference || null, userId, now);
          }
        }

        if (tableId !== null && orderType === 'dine_in') {
          conn.prepare('UPDATE dining_tables SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?')
            .run(payNow ? 'available' : 'occupied', now, tableId, businessId);
        }

        return oid;
      });

      return h.sendJson(res, {
        success: true,
        message: payNow ? 'Sale completed.' : 'Order saved.',
        order: fetchFullOrder(businessId, orderId),
        business: session.business,
        settings,
      }, 201);
    }

    // Called only inside BEGIN IMMEDIATE, including when paying a held ticket.
    function applyEdits(conn) {
      const orderId = Number(fields.id || 0);
      if (orderId <= 0) throw new h.ApiError(422, 'Valid order ID is required.');
      const existing = db.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ? LIMIT 1').get(orderId, businessId);
      if (!existing) throw new h.ApiError(404, 'Order not found.');
      if (existing.payment_status !== 'unpaid' || ['completed', 'cancelled', 'refunded'].includes(existing.status)) {
        throw new h.ApiError(409, 'Only open unpaid orders can be edited.');
      }

      const orderType = String(fields.order_type || existing.order_type).trim().toLowerCase();
      const tableId = fields.table_id !== undefined
        ? (fields.table_id ? Number(fields.table_id) : null)
        : (existing.table_id != null ? Number(existing.table_id) : null);
      const customerName = String(fields.customer_name !== undefined ? fields.customer_name : (existing.customer_name || '')).trim().slice(0, 120);
      const customerPhone = String(fields.customer_phone !== undefined ? fields.customer_phone : (existing.customer_phone || '')).trim().slice(0, 30);
      const notes = String(fields.notes !== undefined ? fields.notes : (existing.notes || '')).trim().slice(0, 500);
      const discountType = String(fields.discount_type || existing.discount_type).trim().toLowerCase();
      const discountValue = fields.discount_value !== undefined ? Number(fields.discount_value) : Number(existing.discount_value);

      if (!VALID_ORDER_TYPES.includes(orderType)) throw new h.ApiError(422, 'Invalid order type.');
      const calc = buildValidatedOrderLines(businessId, fields.items, discountType, discountValue, settings);
      const now = h.localTimestamp();

      if (existing.revision !== Number(fields.revision)) throw staleOrder();
      conn.prepare(
        `UPDATE orders
         SET order_type = ?, table_id = ?, customer_name = ?, customer_phone = ?,
             subtotal = ?, discount_type = ?, discount_value = ?, discount_amount = ?,
             tax_rate = ?, tax_amount = ?, service_charge = ?, total_amount = ?, notes = ?, updated_at = ?, revision = revision + 1
         WHERE id = ? AND business_id = ?`
      ).run(
        orderType, tableId, customerName || null, customerPhone || null,
        calc.subtotal, calc.discount_type, calc.discount_value, calc.discount_amount,
        calc.tax_rate, calc.tax_amount, calc.service_charge, calc.total_amount, notes || null, now,
        orderId, businessId
      );

      conn.prepare('DELETE FROM order_items WHERE order_id = ?').run(orderId);
      const lineStmt = conn.prepare(
        "INSERT INTO order_items (order_id, menu_item_id, item_name, unit_price, quantity, is_taxable, line_total, notes, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')"
      );
      for (const l of calc.lines) {
        lineStmt.run(orderId, l.menu_item_id, l.item_name, l.unit_price, l.quantity, l.is_taxable, l.line_total, l.notes || null);
      }

      const oldTableId = existing.table_id != null ? Number(existing.table_id) : null;
      if (oldTableId !== null && oldTableId !== tableId) {
        conn.prepare("UPDATE dining_tables SET status = 'available', updated_at = ? WHERE id = ? AND business_id = ?")
          .run(now, oldTableId, businessId);
      }
      if (tableId !== null && orderType === 'dine_in') {
        conn.prepare("UPDATE dining_tables SET status = 'occupied', updated_at = ? WHERE id = ? AND business_id = ?")
          .run(now, tableId, businessId);
      }
      return orderId;
    }

    if (action === 'update') {
      const orderId = runInTransaction(applyEdits);
      return h.sendJson(res, { success: true, message: 'Order updated.', order: fetchFullOrder(businessId, orderId) });
    }

    if (action === 'set_status') {
      const orderId = Number(fields.id || 0);
      const status = String(fields.status || '').trim().toLowerCase();
      if (orderId <= 0 || !VALID_KITCHEN_STATUS.includes(status)) throw new h.ApiError(422, 'Valid order ID and status are required.');
      const changed = db.prepare("UPDATE orders SET status=?, updated_at=?, revision=revision+1 WHERE id=? AND business_id=? AND payment_status='unpaid' AND revision=?")
        .run(status, h.localTimestamp(), orderId, businessId, Number(fields.revision || 0));
      if (!changed.changes) throw staleOrder();
      return h.sendJson(res, { success: true, message: 'Order status updated.' });
    }

    if (action === 'checkout') {
      const orderId = Number(fields.id || 0);
      if (orderId <= 0) throw new h.ApiError(422, 'Valid order ID is required.');
      const payments = normalizePaymentsInput(fields, settings.payment_methods_list);
      if (payments.length === 0) throw new h.ApiError(422, 'Provide at least one payment.');

      runInTransaction(conn => {
        const order = conn.prepare('SELECT * FROM orders WHERE id = ? AND business_id = ? LIMIT 1').get(orderId, businessId);
        if (!order) throw new h.ApiError(404, 'Order not found.');
        if (order.payment_status !== 'unpaid' || order.status === 'cancelled') {
          throw new h.ApiError(409, 'This order is already paid or cancelled.');
        }

        if (order.revision !== Number(fields.revision)) throw staleOrder();
        if (fields.items !== undefined) applyEdits(conn);
        const totalAmount = Number(conn.prepare('SELECT total_amount FROM orders WHERE id=?').get(orderId).total_amount);
        const paidAmount = h.round2(payments.reduce((s, p) => s + p.amount, 0));
        if (paidAmount + 0.001 < totalAmount) throw new h.ApiError(422, 'Amount tendered is less than the order total.');

        recordCheckout(conn, orderId, totalAmount);
        const changeAmount = Math.max(0, h.round2(paidAmount - totalAmount));
        const receiptNumber = order.receipt_number || h.generateDocumentNumber('RCP');
        const now = h.localTimestamp();

        conn.prepare(
          "UPDATE orders SET revision = ?, receipt_number = ?, status = 'completed', payment_status = 'paid', paid_amount = ?, change_amount = ?, paid_at = ?, updated_at = ? WHERE id = ? AND business_id = ?"
        ).run(order.revision + 1, receiptNumber, paidAmount, changeAmount, now, now, orderId, businessId);

        conn.prepare("UPDATE order_items SET status = 'served' WHERE order_id = ? AND status <> 'cancelled'").run(orderId);

        const payStmt = conn.prepare(
          'INSERT INTO order_payments (business_id, order_id, method, amount, reference, processed_by, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        for (const p of payments) {
          payStmt.run(businessId, orderId, p.method, p.amount, p.reference || null, userId, now);
        }

        const current = conn.prepare('SELECT table_id FROM orders WHERE id=?').get(orderId);
        if (current.table_id != null) {
          conn.prepare("UPDATE dining_tables SET status = 'available', updated_at = ? WHERE id = ? AND business_id = ?")
            .run(now, current.table_id, businessId);
        }
      });

      return h.sendJson(res, {
        success: true,
        message: 'Payment recorded and receipt generated.',
        order: fetchFullOrder(businessId, orderId),
        business: session.business,
        settings,
      });
    }

    if (action === 'cancel') {
      const orderId = Number(fields.id || 0);
      if (orderId <= 0) throw new h.ApiError(422, 'Valid order ID is required.');
      const order = db.prepare('SELECT id, table_id, payment_status FROM orders WHERE id = ? AND business_id = ? LIMIT 1').get(orderId, businessId);
      if (!order) throw new h.ApiError(404, 'Order not found.');
      if (order.payment_status !== 'unpaid') throw new h.ApiError(409, 'Paid orders cannot be cancelled. Use Refunds instead.');

      const now = h.localTimestamp();
      runInTransaction(conn => {
        const changed = conn.prepare("UPDATE orders SET status='cancelled', payment_status='void', updated_at=?, revision=revision+1 WHERE id=? AND business_id=? AND payment_status='unpaid' AND revision=?")
          .run(now, orderId, businessId, Number(fields.revision || 0));
        if (!changed.changes) throw staleOrder();
        conn.prepare("UPDATE order_items SET status = 'cancelled' WHERE order_id = ?").run(orderId);
        if (order.table_id != null) {
          conn.prepare("UPDATE dining_tables SET status = 'available', updated_at = ? WHERE id = ? AND business_id = ?")
            .run(now, order.table_id, businessId);
        }
      });

      return h.sendJson(res, { success: true, message: 'Order cancelled.' });
    }
  }

  throw new h.ApiError(400, 'Unsupported action or request method.');
}

module.exports = handleOrders;
