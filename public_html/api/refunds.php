<?php
declare(strict_types=1);

/**
 * public_html/api/refunds.php
 * Handles POS Refund lookups, full/partial refund processing, and refund history.
 *
 * GET actions:
 *   - list (default): list refunds filtered by date_from, date_to, method, search
 *   - lookup&query=...: look up a paid/partially_refunded order by receipt_number, order_number, or id
 *
 * POST actions (admin/manager):
 *   - create: issue a full or partial refund (by custom amount or specific order items)
 */

require __DIR__ . '/_bootstrap.php';

$session    = requireAuth($pdo);
requireRole($session, ['admin', 'manager']);
$businessId = (int) $session['business']['id'];
$userId     = (int) $session['user']['id'];
$method     = getRequestMethod();
$input      = getRequestData();
$action     = getAction($input);

$settings   = getBusinessSettings($pdo, $businessId);
$allowedMethods = $settings['payment_methods_list'];

if ($method === 'GET') {
    if ($action === 'lookup') {
        $query = trim((string) ($_GET['query'] ?? $_GET['receipt_number'] ?? $_GET['id'] ?? ''));
        if ($query === '') {
            jsonResponse(['success' => false, 'message' => 'Enter a receipt number, order number, or ID.'], 422);
        }

        $stmt = $pdo->prepare(
            "SELECT o.*, CONCAT(u.first_name, ' ', u.last_name) AS cashier_name
             FROM orders o
             INNER JOIN users u ON u.id = o.cashier_id
             WHERE o.business_id = ?
               AND o.payment_status IN ('paid','partially_refunded','refunded')
               AND (o.receipt_number = ? OR o.order_number = ? OR o.id = ?)
             LIMIT 1"
        );
        $stmt->execute([$businessId, $query, $query, ctype_digit($query) ? (int) $query : 0]);
        $o = $stmt->fetch();
        if (!$o) {
            jsonResponse(['success' => false, 'message' => 'No paid order found for that receipt or order number.'], 404);
        }

        $orderId = (int) $o['id'];

        $refSumStmt = $pdo->prepare('SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE order_id = ?');
        $refSumStmt->execute([$orderId]);
        $refundedAmount = round((float) $refSumStmt->fetchColumn(), 2);
        $refundable     = max(0.0, round((float) $o['total_amount'] - $refundedAmount, 2));

        $itemsStmt = $pdo->prepare(
            'SELECT oi.id, oi.item_name, oi.unit_price, oi.quantity, oi.line_total,
                    COALESCE((SELECT SUM(ri.quantity) FROM refund_items ri WHERE ri.order_item_id = oi.id), 0) AS refunded_qty
             FROM order_items oi
             WHERE oi.order_id = ?
             ORDER BY oi.id ASC'
        );
        $itemsStmt->execute([$orderId]);
        $items = array_map(static fn(array $r): array => [
            'id'            => (int) $r['id'],
            'item_name'     => (string) $r['item_name'],
            'unit_price'    => (float) $r['unit_price'],
            'quantity'      => (int) $r['quantity'],
            'line_total'    => (float) $r['line_total'],
            'refunded_qty'  => (int) $r['refunded_qty'],
            'remaining_qty' => max(0, (int) $r['quantity'] - (int) $r['refunded_qty']),
        ], $itemsStmt->fetchAll());

        $payStmt = $pdo->prepare('SELECT method, amount, reference FROM order_payments WHERE order_id = ? ORDER BY id ASC');
        $payStmt->execute([$orderId]);
        $payments = $payStmt->fetchAll();

        jsonResponse([
            'success' => true,
            'order'   => [
                'id'                => $orderId,
                'order_number'      => (string) $o['order_number'],
                'receipt_number'    => (string) ($o['receipt_number'] ?? ''),
                'customer_name'     => (string) ($o['customer_name'] ?? ''),
                'cashier_name'      => trim((string) $o['cashier_name']),
                'payment_status'    => (string) $o['payment_status'],
                'total_amount'      => (float) $o['total_amount'],
                'refunded_amount'   => $refundedAmount,
                'refundable_amount' => $refundable,
                'paid_at'           => $o['paid_at'],
                'items'             => $items,
                'payments'          => $payments,
            ],
        ]);
    }

    // Default: list refunds
    $dateFrom = validDateOrDefault($_GET['date_from'] ?? null, date('Y-m-d', strtotime('-30 days')));
    $dateTo   = validDateOrDefault($_GET['date_to'] ?? null, date('Y-m-d'));

    $where  = ['r.business_id = ?', 'r.created_at >= ?', 'r.created_at <= ?'];
    $params = [$businessId, $dateFrom . ' 00:00:00', $dateTo . ' 23:59:59'];

    $rfMethod = trim((string) ($_GET['method'] ?? ''));
    if ($rfMethod !== '') {
        $where[]  = 'LOWER(r.method) = LOWER(?)';
        $params[] = $rfMethod;
    }

    $search = trim((string) ($_GET['search'] ?? ''));
    if ($search !== '') {
        $where[]  = '(r.refund_number LIKE ? OR o.receipt_number LIKE ? OR o.order_number LIKE ? OR r.reason LIKE ?)';
        $like     = '%' . $search . '%';
        $params[] = $like;
        $params[] = $like;
        $params[] = $like;
        $params[] = $like;
    }

    $stmt = $pdo->prepare(
        "SELECT r.id, r.refund_number, r.order_id, r.amount, r.method, r.reason, r.created_at,
                o.order_number, o.receipt_number, o.total_amount AS order_total, o.payment_status,
                CONCAT(u.first_name, ' ', u.last_name) AS processed_by_name
         FROM refunds r
         INNER JOIN orders o ON o.id = r.order_id
         INNER JOIN users u ON u.id = r.processed_by
         WHERE " . implode(' AND ', $where) . '
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT 200'
    );
    $stmt->execute($params);
    $rows = $stmt->fetchAll();

    $totalAmount = 0.0;
    $refunds = array_map(static function (array $r) use (&$totalAmount): array {
        $amt = (float) $r['amount'];
        $totalAmount += $amt;
        return [
            'id'                => (int) $r['id'],
            'refund_number'     => (string) $r['refund_number'],
            'order_id'          => (int) $r['order_id'],
            'order_number'      => (string) $r['order_number'],
            'receipt_number'    => (string) ($r['receipt_number'] ?? ''),
            'order_total'       => (float) $r['order_total'],
            'order_status'      => (string) $r['payment_status'],
            'amount'            => $amt,
            'method'            => (string) $r['method'],
            'reason'            => (string) $r['reason'],
            'processed_by_name' => trim((string) $r['processed_by_name']),
            'created_at'        => (string) $r['created_at'],
        ];
    }, $rows);

    jsonResponse([
        'success' => true,
        'filters' => ['date_from' => $dateFrom, 'date_to' => $dateTo],
        'summary' => [
            'count'        => count($refunds),
            'total_amount' => round($totalAmount, 2),
        ],
        'refunds' => $refunds,
    ]);
}

if ($method === 'POST' && $action === 'create') {
    requireRole($session, ['admin', 'manager']);

    $orderId    = (int) ($input['order_id'] ?? 0);
    $rawMethod  = trim((string) ($input['method'] ?? ($allowedMethods[0] ?? 'CASH')));
    $rfMethod   = resolvePaymentMethod($rawMethod, $allowedMethods);
    $reason     = mb_substr(trim((string) ($input['reason'] ?? '')), 0, 500);
    $reqAmount  = isset($input['amount']) && $input['amount'] !== '' ? round((float) $input['amount'], 2) : 0.0;
    $reqItems   = is_array($input['items'] ?? null) ? $input['items'] : [];
    $fullRefund = !empty($input['full_refund']);

    if ($orderId <= 0) {
        jsonResponse(['success' => false, 'message' => 'Valid order_id is required.'], 422);
    }
    if ($rfMethod === null) {
        jsonResponse(['success' => false, 'message' => "Invalid refund method: {$rawMethod}"], 422);
    }
    if ($reason === '') {
        jsonResponse(['success' => false, 'message' => 'Please provide a reason for this refund.'], 422);
    }

    try {
        $pdo->beginTransaction();

        $ordStmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? AND business_id = ? LIMIT 1 FOR UPDATE');
        $ordStmt->execute([$orderId, $businessId]);
        $order = $ordStmt->fetch();

        if (!$order) {
            $pdo->rollBack();
            jsonResponse(['success' => false, 'message' => 'Order not found.'], 404);
        }
        if (!in_array($order['payment_status'], ['paid', 'partially_refunded'], true)) {
            $pdo->rollBack();
            jsonResponse(['success' => false, 'message' => 'Only paid orders can be refunded.'], 409);
        }

        $refSumStmt = $pdo->prepare('SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE order_id = ?');
        $refSumStmt->execute([$orderId]);
        $alreadyRefunded = round((float) $refSumStmt->fetchColumn(), 2);
        $remaining       = max(0.0, round((float) $order['total_amount'] - $alreadyRefunded, 2));

        if ($remaining <= 0.0) {
            $pdo->rollBack();
            jsonResponse(['success' => false, 'message' => 'This order has already been fully refunded.'], 409);
        }

        $validatedLines = [];
        $refundAmount   = 0.0;

        if ($fullRefund) {
            $refundAmount = $remaining;
        } elseif (!empty($reqItems)) {
            $oiStmt = $pdo->prepare(
                'SELECT oi.id, oi.item_name, oi.unit_price, oi.quantity,
                        COALESCE((SELECT SUM(ri.quantity) FROM refund_items ri WHERE ri.order_item_id = oi.id), 0) AS refunded_qty
                 FROM order_items oi
                 WHERE oi.order_id = ?'
            );
            $oiStmt->execute([$orderId]);
            $oiMap = [];
            foreach ($oiStmt->fetchAll() as $row) {
                $oiMap[(int) $row['id']] = $row;
            }

            foreach ($reqItems as $it) {
                $oiId = (int) ($it['order_item_id'] ?? 0);
                $qty  = (int) ($it['quantity'] ?? 0);
                if (!isset($oiMap[$oiId]) || $qty <= 0) {
                    $pdo->rollBack();
                    jsonResponse(['success' => false, 'message' => 'Invalid refund line item or quantity.'], 422);
                }
                $src = $oiMap[$oiId];
                $availQty = (int) $src['quantity'] - (int) $src['refunded_qty'];
                if ($qty > $availQty) {
                    $pdo->rollBack();
                    jsonResponse(['success' => false, 'message' => "Refund quantity exceeds remaining quantity for {$src['item_name']}."], 422);
                }
                $lineAmt = round((float) $src['unit_price'] * $qty, 2);
                $refundAmount += $lineAmt;
                $validatedLines[] = [
                    'order_item_id' => $oiId,
                    'item_name'     => (string) $src['item_name'],
                    'quantity'      => $qty,
                    'unit_price'    => (float) $src['unit_price'],
                    'amount'        => $lineAmt,
                ];
            }
            $refundAmount = min($remaining, round($refundAmount, 2));
        } else {
            $refundAmount = $reqAmount;
        }

        if ($refundAmount <= 0) {
            $pdo->rollBack();
            jsonResponse(['success' => false, 'message' => 'Refund amount must be greater than zero.'], 422);
        }
        if ($refundAmount > $remaining + 0.001) {
            $pdo->rollBack();
            jsonResponse(['success' => false, 'message' => "Refund amount cannot exceed remaining balance ({$remaining})."], 422);
        }

        $refundNumber = generateDocumentNumber('RFD');
        $ins = $pdo->prepare(
            'INSERT INTO refunds (business_id, refund_number, order_id, amount, method, reason, processed_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        $ins->execute([$businessId, $refundNumber, $orderId, $refundAmount, $rfMethod, $reason, $userId]);
        $refundId = (int) $pdo->lastInsertId();

        if (!empty($validatedLines)) {
            $liIns = $pdo->prepare(
                'INSERT INTO refund_items (refund_id, order_item_id, item_name, quantity, unit_price, amount)
                 VALUES (?, ?, ?, ?, ?, ?)'
            );
            foreach ($validatedLines as $vl) {
                $liIns->execute([
                    $refundId,
                    $vl['order_item_id'],
                    $vl['item_name'],
                    $vl['quantity'],
                    $vl['unit_price'],
                    $vl['amount'],
                ]);
            }
        }

        $newRefundedTotal = round($alreadyRefunded + $refundAmount, 2);
        $isFullyRefunded  = ($newRefundedTotal + 0.001 >= (float) $order['total_amount']);
        $newStatus        = $isFullyRefunded ? 'refunded' : 'partially_refunded';

        $pdo->prepare('UPDATE orders SET status = ?, payment_status = ? WHERE id = ? AND business_id = ?')
            ->execute([$newStatus, $newStatus, $orderId, $businessId]);

        $pdo->commit();

        jsonResponse([
            'success' => true,
            'message' => $isFullyRefunded ? 'Full refund processed.' : 'Partial refund processed.',
            'refund'  => [
                'id'               => $refundId,
                'refund_number'    => $refundNumber,
                'order_id'         => $orderId,
                'amount'           => $refundAmount,
                'method'           => $rfMethod,
                'reason'           => $reason,
                'order_new_status' => $newStatus,
            ],
        ], 201);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log('POS Refund Error: ' . $e->getMessage());
        jsonResponse(['success' => false, 'message' => 'Could not process refund.'], 500);
    }
}

jsonResponse(['success' => false, 'message' => 'Unsupported action or request method.'], 400);
