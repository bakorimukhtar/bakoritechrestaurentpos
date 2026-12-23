<?php
declare(strict_types=1);

/**
 * public_html/api/reports.php
 * Handles POS Sales & Performance Analytics for Reports page.
 *
 * GET ?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD  (or ?period=today|7d|30d|month)
 * Returns KPI summary, daily trend, hourly breakdown, payment method breakdown,
 * order type breakdown, top items, sales by category, and sales by cashier.
 */

require __DIR__ . '/_bootstrap.php';

$session    = requireAuth($pdo);
requireRole($session, ['admin', 'manager']);
$businessId = (int) $session['business']['id'];

if (getRequestMethod() !== 'GET') {
    jsonResponse(['success' => false, 'message' => 'Only GET requests are supported on reports.'], 405);
}

$period = strtolower(trim((string) ($_GET['period'] ?? '')));
$today  = date('Y-m-d');

if (!empty($_GET['date_from']) || !empty($_GET['date_to'])) {
    $dateFrom = validDateOrDefault($_GET['date_from'] ?? null, $today);
    $dateTo   = validDateOrDefault($_GET['date_to'] ?? null, $today);
} else {
    $dateTo = $today;
    $dateFrom = match ($period) {
        '7d'    => date('Y-m-d', strtotime('-6 days')),
        '30d'   => date('Y-m-d', strtotime('-29 days')),
        'month' => date('Y-m-01'),
        default => $today,
    };
}

$startTs = $dateFrom . ' 00:00:00';
$endTs   = $dateTo . ' 23:59:59';

// 1. Core Sales KPIs
$kpiStmt = $pdo->prepare(
    "SELECT COUNT(*) AS order_count,
            COALESCE(SUM(subtotal), 0) AS subtotal,
            COALESCE(SUM(discount_amount), 0) AS discounts,
            COALESCE(SUM(tax_amount), 0) AS tax_collected,
            COALESCE(SUM(service_charge), 0) AS service_charges,
            COALESCE(SUM(total_amount), 0) AS gross_sales
     FROM orders
     WHERE business_id = ?
       AND payment_status IN ('paid','partially_refunded','refunded')
       AND paid_at BETWEEN ? AND ?"
);
$kpiStmt->execute([$businessId, $startTs, $endTs]);
$kpi = $kpiStmt->fetch() ?: [];

// Total items sold
$itemsSoldStmt = $pdo->prepare(
    "SELECT COALESCE(SUM(oi.quantity), 0) AS items_sold
     FROM order_items oi
     INNER JOIN orders o ON o.id = oi.order_id
     WHERE o.business_id = ?
       AND o.payment_status IN ('paid','partially_refunded','refunded')
       AND oi.status <> 'cancelled'
       AND o.paid_at BETWEEN ? AND ?"
);
$itemsSoldStmt->execute([$businessId, $startTs, $endTs]);
$itemsSold = (int) $itemsSoldStmt->fetchColumn();

// Refunds in range
$refStmt = $pdo->prepare(
    'SELECT COUNT(*) AS refunds_count, COALESCE(SUM(amount), 0) AS refunds_total
     FROM refunds
     WHERE business_id = ? AND created_at BETWEEN ? AND ?'
);
$refStmt->execute([$businessId, $startTs, $endTs]);
$refRow = $refStmt->fetch() ?: ['refunds_count' => 0, 'refunds_total' => 0];

// Currently open unpaid orders (live snapshot)
$openStmt = $pdo->prepare(
    "SELECT COUNT(*) AS open_count, COALESCE(SUM(total_amount), 0) AS open_total
     FROM orders
     WHERE business_id = ? AND payment_status = 'unpaid' AND status NOT IN ('completed','cancelled','refunded')"
);
$openStmt->execute([$businessId]);
$openRow = $openStmt->fetch() ?: ['open_count' => 0, 'open_total' => 0];

$orderCount   = (int) ($kpi['order_count'] ?? 0);
$grossSales   = round((float) ($kpi['gross_sales'] ?? 0), 2);
$refundsTotal = round((float) ($refRow['refunds_total'] ?? 0), 2);
$netSales     = round($grossSales - $refundsTotal, 2);
$avgOrder     = $orderCount > 0 ? round($grossSales / $orderCount, 2) : 0.0;

// 2. Daily Sales Trend
$dailyStmt = $pdo->prepare(
    "SELECT DATE(paid_at) AS sale_date,
            COUNT(*) AS order_count,
            COALESCE(SUM(total_amount), 0) AS gross_sales
     FROM orders
     WHERE business_id = ?
       AND payment_status IN ('paid','partially_refunded','refunded')
       AND paid_at BETWEEN ? AND ?
     GROUP BY sale_date
     ORDER BY sale_date ASC"
);
$dailyStmt->execute([$businessId, $startTs, $endTs]);
$dailySales = array_map(static fn(array $r): array => [
    'date'        => (string) $r['sale_date'],
    'order_count' => (int) $r['order_count'],
    'gross_sales' => round((float) $r['gross_sales'], 2),
], $dailyStmt->fetchAll());

// 3. Hourly Sales Breakdown
$hourlyStmt = $pdo->prepare(
    "SELECT HOUR(paid_at) AS sale_hour,
            COUNT(*) AS order_count,
            COALESCE(SUM(total_amount), 0) AS gross_sales
     FROM orders
     WHERE business_id = ?
       AND payment_status IN ('paid','partially_refunded','refunded')
       AND paid_at BETWEEN ? AND ?
     GROUP BY sale_hour
     ORDER BY sale_hour ASC"
);
$hourlyStmt->execute([$businessId, $startTs, $endTs]);
$hourlySales = array_map(static fn(array $r): array => [
    'hour'        => (int) $r['sale_hour'],
    'label'       => sprintf('%02d:00', (int) $r['sale_hour']),
    'order_count' => (int) $r['order_count'],
    'gross_sales' => round((float) $r['gross_sales'], 2),
], $hourlyStmt->fetchAll());

// 4. Sales by Payment Method
$payStmt = $pdo->prepare(
    "SELECT p.method, p.amount, o.id, o.change_amount
     FROM order_payments p
     INNER JOIN orders o ON o.id = p.order_id
     WHERE p.business_id = ?
       AND o.payment_status IN ('paid','partially_refunded','refunded')
       AND o.paid_at BETWEEN ? AND ?
     ORDER BY o.id, CASE WHEN LOWER(p.method) LIKE '%cash%' THEN 0 ELSE 1 END, p.id DESC"
);
$payStmt->execute([$businessId, $startTs, $endTs]);
// Deduct change once, cash first, then the last tender for custom methods.
$byPaymentMethod = [];
$lastOrder = null;
while ($row = $payStmt->fetch()) {
    if ($lastOrder !== $row['id']) {
        $lastOrder = $row['id'];
        $change = posCents($row['change_amount']);
    }
    $amount = posCents($row['amount']);
    $returned = min($change, $amount);
    $change -= $returned;
    $methodName = $row['method'];
    $byPaymentMethod[$methodName] ??= ['method' => $methodName, 'payment_count' => 0, 'total_amount' => 0];
    $byPaymentMethod[$methodName]['payment_count']++;
    $byPaymentMethod[$methodName]['total_amount'] += $amount - $returned;
}
foreach ($byPaymentMethod as &$payment) $payment['total_amount'] /= 100;
unset($payment);
usort($byPaymentMethod, fn($a, $b) => $b['total_amount'] <=> $a['total_amount']);

// 5. Sales by Order Type
$typeStmt = $pdo->prepare(
    "SELECT order_type, COUNT(*) AS order_count, COALESCE(SUM(total_amount), 0) AS gross_sales
     FROM orders
     WHERE business_id = ?
       AND payment_status IN ('paid','partially_refunded','refunded')
       AND paid_at BETWEEN ? AND ?
     GROUP BY order_type
     ORDER BY gross_sales DESC"
);
$typeStmt->execute([$businessId, $startTs, $endTs]);
$byOrderType = array_map(static fn(array $r): array => [
    'order_type'  => (string) $r['order_type'],
    'order_count' => (int) $r['order_count'],
    'gross_sales' => round((float) $r['gross_sales'], 2),
], $typeStmt->fetchAll());

// 6. Top Selling Items
$topItemsStmt = $pdo->prepare(
    "SELECT oi.menu_item_id, oi.item_name,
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
     LIMIT 15"
);
$topItemsStmt->execute([$businessId, $startTs, $endTs]);
$topItems = array_map(static fn(array $r): array => [
    'menu_item_id'  => $r['menu_item_id'] !== null ? (int) $r['menu_item_id'] : null,
    'item_name'     => (string) $r['item_name'],
    'quantity_sold' => (int) $r['quantity_sold'],
    'revenue'       => round((float) $r['revenue'], 2),
], $topItemsStmt->fetchAll());

// 7. Sales by Category
$catStmt = $pdo->prepare(
    "SELECT COALESCE(c.name, 'Uncategorized') AS category_name,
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
     ORDER BY revenue DESC"
);
$catStmt->execute([$businessId, $startTs, $endTs]);
$byCategory = array_map(static fn(array $r): array => [
    'category_name' => (string) $r['category_name'],
    'quantity_sold' => (int) $r['quantity_sold'],
    'revenue'       => round((float) $r['revenue'], 2),
], $catStmt->fetchAll());

// 8. Sales by Cashier / Staff
$staffStmt = $pdo->prepare(
    "SELECT o.cashier_id, CONCAT(u.first_name, ' ', u.last_name) AS staff_name, u.role,
            COUNT(*) AS order_count,
            COALESCE(SUM(o.total_amount), 0) AS gross_sales
     FROM orders o
     INNER JOIN users u ON u.id = o.cashier_id
     WHERE o.business_id = ?
       AND o.payment_status IN ('paid','partially_refunded','refunded')
       AND o.paid_at BETWEEN ? AND ?
     GROUP BY o.cashier_id, staff_name, u.role
     ORDER BY gross_sales DESC"
);
$staffStmt->execute([$businessId, $startTs, $endTs]);
$byStaff = array_map(static fn(array $r): array => [
    'cashier_id'  => (int) $r['cashier_id'],
    'staff_name'  => trim((string) $r['staff_name']),
    'role_label'  => formatRole((string) $r['role']),
    'order_count' => (int) $r['order_count'],
    'gross_sales' => round((float) $r['gross_sales'], 2),
], $staffStmt->fetchAll());

jsonResponse([
    'success'  => true,
    'filters'  => ['date_from' => $dateFrom, 'date_to' => $dateTo],
    'settings' => getBusinessSettings($pdo, $businessId),
    'summary'  => [
        'order_count'       => $orderCount,
        'items_sold'        => $itemsSold,
        'subtotal'          => round((float) ($kpi['subtotal'] ?? 0), 2),
        'discounts'         => round((float) ($kpi['discounts'] ?? 0), 2),
        'tax_collected'     => round((float) ($kpi['tax_collected'] ?? 0), 2),
        'service_charges'   => round((float) ($kpi['service_charges'] ?? 0), 2),
        'gross_sales'       => $grossSales,
        'refunds_count'     => (int) ($refRow['refunds_count'] ?? 0),
        'refunds_total'     => $refundsTotal,
        'net_sales'         => $netSales,
        'avg_order_value'   => $avgOrder,
        'open_orders_count' => (int) ($openRow['open_count'] ?? 0),
        'open_orders_value' => round((float) ($openRow['open_total'] ?? 0), 2),
    ],
    'daily_sales'       => $dailySales,
    'hourly_sales'      => $hourlySales,
    'by_payment_method' => $byPaymentMethod,
    'by_order_type'     => $byOrderType,
    'top_items'         => $topItems,
    'by_category'       => $byCategory,
    'by_staff'          => $byStaff,
]);
