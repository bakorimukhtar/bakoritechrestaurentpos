'use strict';

const { getDb } = require('../db');
const h = require('../helpers');

function handleReports(req, res, method, query) {
  const session = h.requireAuth(req);
  h.requireRole(session, ['admin', 'manager']);
  const businessId = session.business.id;
  if (method !== 'GET') throw new h.ApiError(405, 'Only GET requests are supported on reports.');

  const db = getDb();
  const period = String(query.period || '').trim().toLowerCase();
  const today = h.localDate(0);

  let dateFrom, dateTo;
  if (query.date_from || query.date_to) {
    dateFrom = h.validDateOrDefault(query.date_from, today);
    dateTo = h.validDateOrDefault(query.date_to, today);
  } else {
    dateTo = today;
    if (period === '7d') dateFrom = h.localDate(-6);
    else if (period === '30d') dateFrom = h.localDate(-29);
    else if (period === 'month') dateFrom = `${today.slice(0, 8)}01`;
    else dateFrom = today;
  }

  const startTs = `${dateFrom} 00:00:00`;
  const endTs = `${dateTo} 23:59:59`;

  const kpi = db.prepare(
    `SELECT COUNT(*) AS order_count,
            COALESCE(SUM(subtotal), 0) AS subtotal,
            COALESCE(SUM(discount_amount), 0) AS discounts,
            COALESCE(SUM(tax_amount), 0) AS tax_collected,
            COALESCE(SUM(service_charge), 0) AS service_charges,
            COALESCE(SUM(total_amount), 0) AS gross_sales
     FROM orders
     WHERE business_id = ?
       AND payment_status IN ('paid','partially_refunded','refunded')
       AND paid_at BETWEEN ? AND ?`
  ).get(businessId, startTs, endTs) || {};

  const itemsSoldRow = db.prepare(
    `SELECT COALESCE(SUM(oi.quantity), 0) AS items_sold
     FROM order_items oi
     INNER JOIN orders o ON o.id = oi.order_id
     WHERE o.business_id = ?
       AND o.payment_status IN ('paid','partially_refunded','refunded')
       AND oi.status <> 'cancelled'
       AND o.paid_at BETWEEN ? AND ?`
  ).get(businessId, startTs, endTs) || { items_sold: 0 };

  const refRow = db.prepare(
    'SELECT COUNT(*) AS refunds_count, COALESCE(SUM(amount), 0) AS refunds_total FROM refunds WHERE business_id = ? AND created_at BETWEEN ? AND ?'
  ).get(businessId, startTs, endTs) || { refunds_count: 0, refunds_total: 0 };

  const openRow = db.prepare(
    "SELECT COUNT(*) AS open_count, COALESCE(SUM(total_amount), 0) AS open_total FROM orders WHERE business_id = ? AND payment_status = 'unpaid' AND status NOT IN ('completed','cancelled','refunded')"
  ).get(businessId) || { open_count: 0, open_total: 0 };

  const orderCount = Number(kpi.order_count || 0);
  const grossSales = h.round2(kpi.gross_sales || 0);
  const refundsTotal = h.round2(refRow.refunds_total || 0);
  const netSales = h.round2(grossSales - refundsTotal);
  const avgOrder = orderCount > 0 ? h.round2(grossSales / orderCount) : 0;

  const dailySales = db.prepare(
    `SELECT substr(paid_at, 1, 10) AS sale_date,
            COUNT(*) AS order_count,
            COALESCE(SUM(total_amount), 0) AS gross_sales
     FROM orders
     WHERE business_id = ?
       AND payment_status IN ('paid','partially_refunded','refunded')
       AND paid_at BETWEEN ? AND ?
     GROUP BY sale_date
     ORDER BY sale_date ASC`
  ).all(businessId, startTs, endTs).map(r => ({
    date: String(r.sale_date),
    order_count: Number(r.order_count),
    gross_sales: h.round2(r.gross_sales),
  }));

  const hourlySales = db.prepare(
    `SELECT CAST(substr(paid_at, 12, 2) AS INTEGER) AS sale_hour,
            COUNT(*) AS order_count,
            COALESCE(SUM(total_amount), 0) AS gross_sales
     FROM orders
     WHERE business_id = ?
       AND payment_status IN ('paid','partially_refunded','refunded')
       AND paid_at BETWEEN ? AND ?
     GROUP BY sale_hour
     ORDER BY sale_hour ASC`
  ).all(businessId, startTs, endTs).map(r => ({
    hour: Number(r.sale_hour),
    label: `${String(Number(r.sale_hour)).padStart(2, '0')}:00`,
    order_count: Number(r.order_count),
    gross_sales: h.round2(r.gross_sales),
  }));

  // The receipt stores tendered amounts. Deduct change once per order,
  // cash first, then the last tender for custom payment methods.
  const paymentRows = db.prepare(
    `SELECT p.method, p.amount, o.id, o.change_amount
     FROM order_payments p
     INNER JOIN orders o ON o.id = p.order_id
     WHERE p.business_id = ?
       AND o.payment_status IN ('paid','partially_refunded','refunded')
       AND o.paid_at BETWEEN ? AND ?
     ORDER BY o.id, CASE WHEN LOWER(p.method) LIKE '%cash%' THEN 0 ELSE 1 END, p.id DESC`
  ).iterate(businessId, startTs, endTs);
  const methods = new Map();
  const { cents } = require('../money');
  let lastOrder, change;
  for (const row of paymentRows) {
    if (lastOrder !== row.id) {
      lastOrder = row.id;
      change = cents(row.change_amount);
    }
    const amount = cents(row.amount);
    const returned = Math.min(amount, change);
    change -= returned;
    const entry = methods.get(row.method) || { method: row.method, payment_count: 0, amount: 0 };
    entry.payment_count++;
    entry.amount += amount - returned;
    methods.set(row.method, entry);
  }
  const byPaymentMethod = Array.from(methods.values(), ({ method, payment_count, amount }) =>
    ({ method, payment_count, total_amount: amount / 100 })).sort((a, b) => b.total_amount - a.total_amount);

  const byOrderType = db.prepare(
    `SELECT order_type, COUNT(*) AS order_count, COALESCE(SUM(total_amount), 0) AS gross_sales
     FROM orders
     WHERE business_id = ?
       AND payment_status IN ('paid','partially_refunded','refunded')
       AND paid_at BETWEEN ? AND ?
     GROUP BY order_type
     ORDER BY gross_sales DESC`
  ).all(businessId, startTs, endTs).map(r => ({
    order_type: String(r.order_type),
    order_count: Number(r.order_count),
    gross_sales: h.round2(r.gross_sales),
  }));

  const topItems = db.prepare(
    `SELECT oi.menu_item_id, oi.item_name,
            COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
            COALESCE(SUM(oi.line_total), 0) AS revenue
     FROM order_items oi
     INNER JOIN orders o ON o.id = oi.order_id
     WHERE o.business_id = ?
       AND o.payment_status IN ('paid','partially_refunded','refunded')
       AND oi.status <> 'cancelled'
       AND o.paid_at BETWEEN ? AND ?
     GROUP BY oi.menu_item_id, oi.item_name
     ORDER BY revenue DESC, quantity_sold DESC
     LIMIT 15`
  ).all(businessId, startTs, endTs).map(r => ({
    menu_item_id: r.menu_item_id != null ? Number(r.menu_item_id) : null,
    item_name: String(r.item_name),
    quantity_sold: Number(r.quantity_sold),
    revenue: h.round2(r.revenue),
  }));

  const byCategory = db.prepare(
    `SELECT COALESCE(c.name, 'Uncategorized') AS category_name,
            COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
            COALESCE(SUM(oi.line_total), 0) AS revenue
     FROM order_items oi
     INNER JOIN orders o ON o.id = oi.order_id
     LEFT JOIN menu_items m ON m.id = oi.menu_item_id
     LEFT JOIN menu_categories c ON c.id = m.category_id
     WHERE o.business_id = ?
       AND o.payment_status IN ('paid','partially_refunded','refunded')
       AND oi.status <> 'cancelled'
       AND o.paid_at BETWEEN ? AND ?
     GROUP BY category_name
     ORDER BY revenue DESC`
  ).all(businessId, startTs, endTs).map(r => ({
    category_name: String(r.category_name),
    quantity_sold: Number(r.quantity_sold),
    revenue: h.round2(r.revenue),
  }));

  const byStaff = db.prepare(
    `SELECT o.cashier_id, (u.first_name || ' ' || u.last_name) AS staff_name, u.role,
            COUNT(*) AS order_count,
            COALESCE(SUM(o.total_amount), 0) AS gross_sales
     FROM orders o
     INNER JOIN users u ON u.id = o.cashier_id
     WHERE o.business_id = ?
       AND o.payment_status IN ('paid','partially_refunded','refunded')
       AND o.paid_at BETWEEN ? AND ?
     GROUP BY o.cashier_id, staff_name, u.role
     ORDER BY gross_sales DESC`
  ).all(businessId, startTs, endTs).map(r => ({
    cashier_id: Number(r.cashier_id),
    staff_name: String(r.staff_name || '').trim(),
    role_label: h.formatRole(r.role),
    order_count: Number(r.order_count),
    gross_sales: h.round2(r.gross_sales),
  }));

  return h.sendJson(res, {
    success: true,
    filters: { date_from: dateFrom, date_to: dateTo },
    settings: h.getBusinessSettings(businessId),
    summary: {
      order_count: orderCount,
      items_sold: Number(itemsSoldRow.items_sold || 0),
      subtotal: h.round2(kpi.subtotal || 0),
      discounts: h.round2(kpi.discounts || 0),
      tax_collected: h.round2(kpi.tax_collected || 0),
      service_charges: h.round2(kpi.service_charges || 0),
      gross_sales: grossSales,
      refunds_count: Number(refRow.refunds_count || 0),
      refunds_total: refundsTotal,
      net_sales: netSales,
      avg_order_value: avgOrder,
      open_orders_count: Number(openRow.open_count || 0),
      open_orders_value: h.round2(openRow.open_total || 0),
    },
    daily_sales: dailySales,
    hourly_sales: hourlySales,
    by_payment_method: byPaymentMethod,
    by_order_type: byOrderType,
    top_items: topItems,
    by_category: byCategory,
    by_staff: byStaff,
  });
}

module.exports = handleReports;
