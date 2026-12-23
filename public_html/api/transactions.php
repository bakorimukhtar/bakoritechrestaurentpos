<?php
declare(strict_types=1);

/**
 * public_html/api/transactions.php
 * Handles Past Sales & Receipts listing, filtering, search, and receipt detail retrieval.
 *
 * GET actions:
 *   - list (default): paginated transactions with date_from, date_to, payment_method,
 *                     order_type, status, cashier_id, search, page, limit
 *   - receipt: single receipt detail by ?id=X or ?receipt_number=RCP-...
 */

require __DIR__ . '/_bootstrap.php';

$session    = requireAuth($pdo);
requireRole($session, ['admin', 'manager', 'cashier']);
$businessId = (int) $session['business']['id'];
$isManager  = in_array(strtolower((string) $session['user']['role']), ['admin', 'manager'], true);
$method     = getRequestMethod();
$action     = getAction($_GET);

if ($method !== 'GET') {
    jsonResponse(['success' => false, 'message' => 'Only GET requests are supported on transactions.'], 405);
}

if ($action === 'receipt') {
    $id            = (int) ($_GET['id'] ?? 0);
    $receiptNumber = trim((string) ($_GET['receipt_number'] ?? ''));

    if ($id <= 0 && $receiptNumber === '') {
        jsonResponse(['success' => false, 'message' => 'Provide a transaction id or receipt_number.'], 422);
    }

    if ($id > 0) {
        $stmt = $pdo->prepare(
            'SELECT o.*, t.table_number, t.name AS table_name,
                    CONCAT(u.first_name, " ", u.last_name) AS cashier_name, u.username AS cashier_username
             FROM orders o
             LEFT JOIN dining_tables t ON t.id = o.table_id
             INNER JOIN users u ON u.id = o.cashier_id
             WHERE o.id = ? AND o.business_id = ?
             LIMIT 1'
        );
        $stmt->execute([$id, $businessId]);
    } else {
        $stmt = $pdo->prepare(
            'SELECT o.*, t.table_number, t.name AS table_name,
                    CONCAT(u.first_name, " ", u.last_name) AS cashier_name, u.username AS cashier_username
             FROM orders o
             LEFT JOIN dining_tables t ON t.id = o.table_id
             INNER JOIN users u ON u.id = o.cashier_id
             WHERE (o.receipt_number = ? OR o.order_number = ?) AND o.business_id = ?
             LIMIT 1'
        );
        $stmt->execute([$receiptNumber, $receiptNumber, $businessId]);
    }

    $o = $stmt->fetch();
    if (!$o) {
        jsonResponse(['success' => false, 'message' => 'Receipt not found.'], 404);
    }
    if (!$isManager && (int) $o['cashier_id'] !== (int) $session['user']['id']) {
        jsonResponse(['success' => false, 'message' => 'You can only view receipts you processed.'], 403);
    }

    $orderId = (int) $o['id'];

    $itemsStmt = $pdo->prepare(
        'SELECT id, menu_item_id, item_name, unit_price, quantity, line_total, notes, status
         FROM order_items WHERE order_id = ? ORDER BY id ASC'
    );
    $itemsStmt->execute([$orderId]);
    $items = array_map(static fn(array $r): array => [
        'id'           => (int) $r['id'],
        'menu_item_id' => $r['menu_item_id'] !== null ? (int) $r['menu_item_id'] : null,
        'item_name'    => (string) $r['item_name'],
        'unit_price'   => (float) $r['unit_price'],
        'quantity'     => (int) $r['quantity'],
        'line_total'   => (float) $r['line_total'],
        'notes'        => (string) ($r['notes'] ?? ''),
        'status'       => (string) $r['status'],
    ], $itemsStmt->fetchAll());

    $payStmt = $pdo->prepare(
        'SELECT p.id, p.method, p.amount, p.reference, p.paid_at,
                CONCAT(u.first_name, " ", u.last_name) AS processed_by_name
         FROM order_payments p
         INNER JOIN users u ON u.id = p.processed_by
         WHERE p.order_id = ? ORDER BY p.id ASC'
    );
    $payStmt->execute([$orderId]);
    $payments = array_map(static fn(array $r): array => [
        'id'                => (int) $r['id'],
        'method'            => (string) $r['method'],
        'amount'            => (float) $r['amount'],
        'reference'         => (string) ($r['reference'] ?? ''),
        'paid_at'           => (string) $r['paid_at'],
        'processed_by_name' => (string) $r['processed_by_name'],
    ], $payStmt->fetchAll());

    $refStmt = $pdo->prepare(
        'SELECT r.id, r.refund_number, r.amount, r.method, r.reason, r.created_at,
                CONCAT(u.first_name, " ", u.last_name) AS processed_by_name
         FROM refunds r
         INNER JOIN users u ON u.id = r.processed_by
         WHERE r.order_id = ? ORDER BY r.id ASC'
    );
    $refStmt->execute([$orderId]);
    $refunds = array_map(static fn(array $r): array => [
        'id'                => (int) $r['id'],
        'refund_number'     => (string) $r['refund_number'],
        'amount'            => (float) $r['amount'],
        'method'            => (string) $r['method'],
        'reason'            => (string) $r['reason'],
        'created_at'        => (string) $r['created_at'],
        'processed_by_name' => (string) $r['processed_by_name'],
    ], $refStmt->fetchAll());

    $refundedAmount = array_reduce($refunds, static fn(float $sum, array $rf): float => $sum + $rf['amount'], 0.0);

    jsonResponse([
        'success'  => true,
        'business' => $session['business'],
        'settings' => getBusinessSettings($pdo, $businessId),
        'receipt'  => [
            'id'              => $orderId,
            'order_number'    => (string) $o['order_number'],
            'receipt_number'  => (string) ($o['receipt_number'] ?? ''),
            'order_type'      => (string) $o['order_type'],
            'table_number'    => (string) ($o['table_number'] ?? ''),
            'table_name'      => (string) ($o['table_name'] ?? ''),
            'customer_name'   => (string) ($o['customer_name'] ?? ''),
            'customer_phone'  => (string) ($o['customer_phone'] ?? ''),
            'cashier_name'    => trim((string) $o['cashier_name']) ?: (string) $o['cashier_username'],
            'status'          => (string) $o['status'],
            'payment_status'  => (string) $o['payment_status'],
            'subtotal'        => (float) $o['subtotal'],
            'discount_amount' => (float) $o['discount_amount'],
            'tax_rate'        => (float) $o['tax_rate'],
            'tax_amount'      => (float) $o['tax_amount'],
            'service_charge'  => (float) $o['service_charge'],
            'total_amount'    => (float) $o['total_amount'],
            'paid_amount'     => (float) $o['paid_amount'],
            'change_amount'   => (float) $o['change_amount'],
            'refunded_amount' => round($refundedAmount, 2),
            'net_amount'      => round((float) $o['total_amount'] - $refundedAmount, 2),
            'notes'           => (string) ($o['notes'] ?? ''),
            'opened_at'       => (string) $o['opened_at'],
            'paid_at'         => $o['paid_at'],
            'items'           => $items,
            'payments'        => $payments,
            'refunds'         => $refunds,
        ],
    ]);
}

// Default: list transactions
$dateFrom = validDateOrDefault($_GET['date_from'] ?? null, date('Y-m-d', strtotime('-30 days')));
$dateTo   = validDateOrDefault($_GET['date_to'] ?? null, date('Y-m-d'));
$page     = max(1, (int) ($_GET['page'] ?? 1));
$limit    = min(100, max(5, (int) ($_GET['limit'] ?? 25)));
$offset   = ($page - 1) * $limit;

$where  = [
    'o.business_id = ?',
    "o.payment_status IN ('paid','partially_refunded','refunded')",
    'o.paid_at >= ?',
    'o.paid_at <= ?',
];
$params = [$businessId, $dateFrom . ' 00:00:00', $dateTo . ' 23:59:59'];

if (!$isManager) {
    $where[]  = 'o.cashier_id = ?';
    $params[] = (int) $session['user']['id'];
}

$orderType = strtolower(trim((string) ($_GET['order_type'] ?? '')));
if (in_array($orderType, ['dine_in', 'takeaway', 'delivery'], true)) {
    $where[]  = 'o.order_type = ?';
    $params[] = $orderType;
}

$status = strtolower(trim((string) ($_GET['status'] ?? '')));
if (in_array($status, ['paid', 'partially_refunded', 'refunded'], true)) {
    $where[]  = 'o.payment_status = ?';
    $params[] = $status;
}

if ($isManager && !empty($_GET['cashier_id'])) {
    $where[]  = 'o.cashier_id = ?';
    $params[] = (int) $_GET['cashier_id'];
}

$paymentMethod = trim((string) ($_GET['payment_method'] ?? ''));
if ($paymentMethod !== '') {
    $where[]  = 'EXISTS (SELECT 1 FROM order_payments op WHERE op.order_id = o.id AND LOWER(op.method) = LOWER(?))';
    $params[] = $paymentMethod;
}

$search = trim((string) ($_GET['search'] ?? ''));
if ($search !== '') {
    $where[]  = '(o.receipt_number LIKE ? OR o.order_number LIKE ? OR o.customer_name LIKE ?)';
    $like     = '%' . $search . '%';
    $params[] = $like;
    $params[] = $like;
    $params[] = $like;
}

$whereSql = implode(' AND ', $where);

// Indexed Summary & Refund Aggregate (avoids per-row correlated subquery)
$sumStmt = $pdo->prepare(
    "SELECT COUNT(*) AS total_count,
            COALESCE(SUM(o.total_amount), 0) AS gross_total
     FROM orders o
     WHERE {$whereSql}"
);
$sumStmt->execute($params);
$sumRow = $sumStmt->fetch() ?: ['total_count' => 0, 'gross_total' => 0];

$refSumStmt = $pdo->prepare(
    "SELECT COALESCE(SUM(r.amount), 0) AS refunded_total
     FROM refunds r
     INNER JOIN orders o ON o.id = r.order_id
     WHERE {$whereSql}"
);
$refSumStmt->execute($params);
$sumRow['refunded_total'] = (float) ($refSumStmt->fetchColumn() ?: 0);

// Paginated rows
$listSql = "SELECT o.id, o.order_number, o.receipt_number, o.order_type, t.table_number,
                   o.customer_name, o.status, o.payment_status, o.subtotal, o.discount_amount,
                   o.tax_amount, o.service_charge, o.total_amount, o.paid_amount, o.change_amount,
                   o.paid_at, o.opened_at,
                   CONCAT(u.first_name, ' ', u.last_name) AS cashier_name,
                   (SELECT GROUP_CONCAT(DISTINCT op.method ORDER BY op.id SEPARATOR ', ') FROM order_payments op WHERE op.order_id = o.id) AS payment_methods,
                   (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled') AS item_count,
                   (SELECT COALESCE(SUM(r.amount), 0) FROM refunds r WHERE r.order_id = o.id) AS refunded_amount
            FROM orders o
            LEFT JOIN dining_tables t ON t.id = o.table_id
            INNER JOIN users u ON u.id = o.cashier_id
            WHERE {$whereSql}
            ORDER BY o.paid_at DESC, o.id DESC
            LIMIT {$limit} OFFSET {$offset}";

$listStmt = $pdo->prepare($listSql);
$listStmt->execute($params);
$transactions = array_map(static fn(array $r): array => [
    'id'              => (int) $r['id'],
    'order_number'    => (string) $r['order_number'],
    'receipt_number'  => (string) ($r['receipt_number'] ?? ''),
    'order_type'      => (string) $r['order_type'],
    'table_number'    => (string) ($r['table_number'] ?? ''),
    'customer_name'   => (string) ($r['customer_name'] ?? ''),
    'cashier_name'    => trim((string) $r['cashier_name']),
    'status'          => (string) $r['status'],
    'payment_status'  => (string) $r['payment_status'],
    'payment_methods' => (string) ($r['payment_methods'] ?? ''),
    'item_count'      => (int) $r['item_count'],
    'subtotal'        => (float) $r['subtotal'],
    'discount_amount' => (float) $r['discount_amount'],
    'tax_amount'      => (float) $r['tax_amount'],
    'service_charge'  => (float) $r['service_charge'],
    'total_amount'    => (float) $r['total_amount'],
    'paid_amount'     => (float) $r['paid_amount'],
    'change_amount'   => (float) $r['change_amount'],
    'refunded_amount' => (float) $r['refunded_amount'],
    'net_amount'      => round((float) $r['total_amount'] - (float) $r['refunded_amount'], 2),
    'paid_at'         => (string) ($r['paid_at'] ?? $r['opened_at']),
], $listStmt->fetchAll());

$totalCount = (int) $sumRow['total_count'];

jsonResponse([
    'success'      => true,
    'filters'      => ['date_from' => $dateFrom, 'date_to' => $dateTo],
    'summary'      => [
        'total_count'    => $totalCount,
        'gross_total'    => round((float) $sumRow['gross_total'], 2),
        'refunded_total' => round((float) $sumRow['refunded_total'], 2),
        'net_total'      => round((float) $sumRow['gross_total'] - (float) $sumRow['refunded_total'], 2),
    ],
    'pagination'   => [
        'page'        => $page,
        'limit'       => $limit,
        'total'       => $totalCount,
        'total_pages' => (int) ceil($totalCount / $limit),
    ],
    'transactions' => $transactions,
]);
