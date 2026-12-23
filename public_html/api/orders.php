<?php
declare(strict_types=1);

/**
 * public_html/api/orders.php
 * Handles POS Sales Console & Order Lifecycle:
 *   - GET  ?action=open             -> list open/unpaid orders
 *   - GET  ?action=detail&id=X      -> full order with items, payments & refunds
 *   - POST action=create            -> create open order (optional immediate checkout)
 *   - POST action=update            -> update items/discount/table/notes of open order
 *   - POST action=set_status        -> update kitchen status (open/preparing/ready/served)
 *   - POST action=checkout          -> record single or split payments & finalize receipt
 *   - POST action=cancel            -> void/cancel an unpaid order & free its table
 */

require __DIR__ . '/_bootstrap.php';

$session    = requireAuth($pdo);
$businessId = (int) $session['business']['id'];
$userId     = (int) $session['user']['id'];
$method     = getRequestMethod();
$input      = getRequestData();
$action     = getAction($input);

const VALID_ORDER_TYPES     = ['dine_in', 'takeaway', 'delivery'];
const VALID_DISCOUNT_TYPES  = ['none', 'fixed', 'percent'];
const VALID_KITCHEN_STATUS  = ['open', 'preparing', 'ready', 'served'];

function fetchFullOrder(PDO $pdo, int $businessId, int $orderId): ?array
{
    $stmt = $pdo->prepare(
        'SELECT o.*, t.table_number, t.name AS table_name, t.section AS table_section,
                CONCAT(u.first_name, " ", u.last_name) AS cashier_name, u.username AS cashier_username
         FROM orders o
         LEFT JOIN dining_tables t ON t.id = o.table_id
         INNER JOIN users u ON u.id = o.cashier_id
         WHERE o.id = ? AND o.business_id = ?
         LIMIT 1'
    );
    $stmt->execute([$orderId, $businessId]);
    $o = $stmt->fetch();
    if (!$o) {
        return null;
    }

    $itemsStmt = $pdo->prepare(
        'SELECT id, menu_item_id, item_name, unit_price, quantity, is_taxable, line_total, notes, status
         FROM order_items
         WHERE order_id = ?
         ORDER BY id ASC'
    );
    $itemsStmt->execute([$orderId]);
    $items = array_map(static fn(array $r): array => [
        'id'           => (int) $r['id'],
        'menu_item_id' => $r['menu_item_id'] !== null ? (int) $r['menu_item_id'] : null,
        'item_name'    => (string) $r['item_name'],
        'unit_price'   => (float) $r['unit_price'],
        'quantity'     => (int) $r['quantity'],
        'is_taxable'   => (bool) $r['is_taxable'],
        'line_total'   => (float) $r['line_total'],
        'notes'        => (string) ($r['notes'] ?? ''),
        'status'       => (string) $r['status'],
    ], $itemsStmt->fetchAll());

    $payStmt = $pdo->prepare(
        'SELECT p.id, p.method, p.amount, p.reference, p.paid_at,
                CONCAT(u.first_name, " ", u.last_name) AS processed_by_name
         FROM order_payments p
         INNER JOIN users u ON u.id = p.processed_by
         WHERE p.order_id = ?
         ORDER BY p.id ASC'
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
         WHERE r.order_id = ?
         ORDER BY r.id ASC'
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

    $refundedTotal = 0.0;
    foreach ($refunds as $rf) {
        $refundedTotal += $rf['amount'];
    }

    return [
        'id'               => (int) $o['id'],
        'revision'         => (int) $o['revision'],
        'order_number'     => (string) $o['order_number'],
        'receipt_number'   => (string) ($o['receipt_number'] ?? ''),
        'order_type'       => (string) $o['order_type'],
        'table_id'         => $o['table_id'] !== null ? (int) $o['table_id'] : null,
        'table_number'     => (string) ($o['table_number'] ?? ''),
        'table_name'       => (string) ($o['table_name'] ?? ''),
        'table_section'    => (string) ($o['table_section'] ?? ''),
        'customer_name'    => (string) ($o['customer_name'] ?? ''),
        'customer_phone'   => (string) ($o['customer_phone'] ?? ''),
        'cashier_id'       => (int) $o['cashier_id'],
        'cashier_name'     => trim((string) $o['cashier_name']) ?: (string) $o['cashier_username'],
        'status'           => (string) $o['status'],
        'payment_status'   => (string) $o['payment_status'],
        'subtotal'         => (float) $o['subtotal'],
        'discount_type'    => (string) $o['discount_type'],
        'discount_value'   => (float) $o['discount_value'],
        'discount_amount'  => (float) $o['discount_amount'],
        'tax_rate'         => (float) $o['tax_rate'],
        'tax_amount'       => (float) $o['tax_amount'],
        'service_charge'   => (float) $o['service_charge'],
        'total_amount'     => (float) $o['total_amount'],
        'paid_amount'      => (float) $o['paid_amount'],
        'change_amount'    => (float) $o['change_amount'],
        'refunded_amount'  => round($refundedTotal, 2),
        'refundable_amount'=> max(0.0, round((float) $o['total_amount'] - $refundedTotal, 2)),
        'notes'            => (string) ($o['notes'] ?? ''),
        'opened_at'        => (string) $o['opened_at'],
        'paid_at'          => $o['paid_at'],
        'items'            => $items,
        'payments'         => $payments,
        'refunds'          => $refunds,
    ];
}

/**
 * Resolves incoming items against menu_items (preventing price tampering) and computes totals.
 */
function buildValidatedOrderLines(PDO $pdo, int $businessId, array $rawItems, string $discountType, float $discountValue, array $settings): array
{
    if (empty($rawItems)) {
        jsonResponse(['success' => false, 'message' => 'Add at least one item to the order.'], 422);
    }

    $menuIds = [];
    foreach ($rawItems as $line) {
        if (!empty($line['menu_item_id'])) {
            $menuIds[] = (int) $line['menu_item_id'];
        }
    }

    $menuMap = [];
    if (!empty($menuIds)) {
        $menuIds = array_values(array_unique($menuIds));
        $placeholders = implode(',', array_fill(0, count($menuIds), '?'));
        $stmt = $pdo->prepare(
            "SELECT id, name, price, is_taxable, is_available
             FROM menu_items
             WHERE business_id = ? AND id IN ($placeholders)"
        );
        $stmt->execute(array_merge([$businessId], $menuIds));
        foreach ($stmt->fetchAll() as $m) {
            $menuMap[(int) $m['id']] = $m;
        }
    }

    $lines = [];
    $subtotal = $taxableSubtotal = 0;

    foreach ($rawItems as $line) {
        $qty = (int) ($line['quantity'] ?? 0);
        if ($qty <= 0 || $qty > 999) {
            jsonResponse(['success' => false, 'message' => 'Item quantity must be between 1 and 999.'], 422);
        }

        $menuId = !empty($line['menu_item_id']) ? (int) $line['menu_item_id'] : null;
        if ($menuId !== null) {
            if (!isset($menuMap[$menuId])) {
                jsonResponse(['success' => false, 'message' => 'One or more selected menu items do not exist.'], 422);
            }
            $m = $menuMap[$menuId];
            $itemName  = (string) $m['name'];
            $unitPrice = (float) $m['price'];
            $isTaxable = (bool) $m['is_taxable'];
        } else {
            // Custom / open item fallback
            $itemName  = trim((string) ($line['item_name'] ?? ''));
            $unitPrice = isset($line['unit_price']) ? (float) $line['unit_price'] : -1;
            $isTaxable = isset($line['is_taxable']) ? (bool) $line['is_taxable'] : true;
            if ($itemName === '' || $unitPrice < 0) {
                jsonResponse(['success' => false, 'message' => 'Custom items require a valid name and price.'], 422);
            }
        }

        $unitPrice = round($unitPrice, 2);
        $lineTotal = posCents($unitPrice) * $qty;
        $subtotal += $lineTotal;
        if ($isTaxable) {
            $taxableSubtotal += $lineTotal;
        }

        $lines[] = [
            'menu_item_id' => $menuId,
            'item_name'    => mb_substr($itemName, 0, 150),
            'unit_price'   => round($unitPrice, 2),
            'quantity'     => $qty,
            'is_taxable'   => $isTaxable ? 1 : 0,
            'line_total'   => $lineTotal / 100,
            'notes'        => mb_substr(trim((string) ($line['notes'] ?? '')), 0, 300),
        ];
    }

    if (!in_array($discountType, VALID_DISCOUNT_TYPES, true)) $discountType = 'none';
    $discountValue = max(0, posCents($discountValue));
    if ($discountType === 'percent') $discountValue = min(10000, $discountValue);
    $discountAmount = match ($discountType) {
        'percent' => posPortion($subtotal, $discountValue, 10000),
        'fixed' => min($subtotal, $discountValue),
        default => 0,
    };
    $net = $subtotal - $discountAmount;
    $taxableBase = posPortion($net, $taxableSubtotal, $subtotal);
    $rate = posCents($settings['tax_rate'] ?? 0);
    $inclusive = (bool) ($settings['tax_inclusive'] ?? false);
    $serviceCharge = posPortion($net, posCents($settings['service_charge_rate'] ?? 0), 10000);
    $taxAmount = posPortion($taxableBase, $rate, $inclusive ? 10000 + $rate : 10000);
    $totalAmount = $net + $serviceCharge + ($inclusive ? 0 : $taxAmount);

    return [
        'lines'           => $lines,
        'subtotal'        => $subtotal / 100,
        'discount_type'   => $discountType,
        'discount_value'  => $discountValue / 100,
        'discount_amount' => $discountAmount / 100,
        'tax_rate'        => $rate / 100,
        'tax_amount'      => $taxAmount / 100,
        'service_charge'  => $serviceCharge / 100,
        'total_amount'    => $totalAmount / 100,
    ];
}

function normalizePaymentsInput(array $input, array $allowedMethods): array
{
    $payments = [];
    if (!empty($input['payments']) && is_array($input['payments'])) {
        foreach ($input['payments'] as $p) {
            $rawMethod = trim((string) ($p['method'] ?? ''));
            $m = resolvePaymentMethod($rawMethod, $allowedMethods);
            $amt = round((float) ($p['amount'] ?? 0), 2);
            if ($m === null) {
                jsonResponse(['success' => false, 'message' => "Invalid payment method: {$rawMethod}"], 422);
            }
            if ($amt <= 0) {
                jsonResponse(['success' => false, 'message' => 'Payment amount must be greater than zero.'], 422);
            }
            $payments[] = [
                'method'    => $m,
                'amount'    => $amt,
                'reference' => mb_substr(trim((string) ($p['reference'] ?? '')), 0, 120),
            ];
        }
    } elseif (!empty($input['payment_method'])) {
        $rawMethod = trim((string) $input['payment_method']);
        $m = resolvePaymentMethod($rawMethod, $allowedMethods);
        $amt = round((float) ($input['amount_tendered'] ?? $input['paid_amount'] ?? 0), 2);
        if ($m === null) {
            jsonResponse(['success' => false, 'message' => "Invalid payment method: {$rawMethod}"], 422);
        }
        if ($amt <= 0) {
            jsonResponse(['success' => false, 'message' => 'Enter a valid amount tendered.'], 422);
        }
        $payments[] = [
            'method'    => $m,
            'amount'    => $amt,
            'reference' => mb_substr(trim((string) ($input['payment_reference'] ?? $input['reference'] ?? '')), 0, 120),
        ];
    }

    return $payments;
}

if ($method === 'GET') {
    if ($action === 'detail') {
        $id = (int) ($_GET['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid order ID is required.'], 422);
        }
        $order = fetchFullOrder($pdo, $businessId, $id);
        if (!$order) {
            jsonResponse(['success' => false, 'message' => 'Order not found.'], 404);
        }
        jsonResponse([
            'success'  => true,
            'order'    => $order,
            'business' => $session['business'],
            'settings' => getBusinessSettings($pdo, $businessId),
        ]);
    }

    // Default: open/unpaid orders
    $stmt = $pdo->prepare(
        "SELECT o.id, o.revision, o.order_number, o.order_type, o.table_id, t.table_number, t.name AS table_name,
                o.customer_name, o.status, o.payment_status, o.subtotal, o.discount_amount,
                o.tax_amount, o.service_charge, o.total_amount, o.notes, o.opened_at,
                CONCAT(u.first_name, ' ', u.last_name) AS cashier_name,
                (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled') AS item_count
         FROM orders o
         LEFT JOIN dining_tables t ON t.id = o.table_id
         INNER JOIN users u ON u.id = o.cashier_id
         WHERE o.business_id = ?
           AND o.payment_status = 'unpaid'
           AND o.status NOT IN ('completed','cancelled','refunded')
         ORDER BY o.opened_at DESC"
    );
    $stmt->execute([$businessId]);
    $orders = array_map(static fn(array $r): array => [
        'id'              => (int) $r['id'],
        'revision'        => (int) $r['revision'],
        'order_number'    => (string) $r['order_number'],
        'order_type'      => (string) $r['order_type'],
        'table_id'        => $r['table_id'] !== null ? (int) $r['table_id'] : null,
        'table_number'    => (string) ($r['table_number'] ?? ''),
        'table_name'      => (string) ($r['table_name'] ?? ''),
        'customer_name'   => (string) ($r['customer_name'] ?? ''),
        'status'          => (string) $r['status'],
        'payment_status'  => (string) $r['payment_status'],
        'subtotal'        => (float) $r['subtotal'],
        'discount_amount' => (float) $r['discount_amount'],
        'tax_amount'      => (float) $r['tax_amount'],
        'service_charge'  => (float) $r['service_charge'],
        'total_amount'    => (float) $r['total_amount'],
        'item_count'      => (int) $r['item_count'],
        'notes'           => (string) ($r['notes'] ?? ''),
        'cashier_name'    => trim((string) $r['cashier_name']),
        'opened_at'       => (string) $r['opened_at'],
    ], $stmt->fetchAll());

    jsonResponse(['success' => true, 'orders' => $orders]);
}

if ($method === 'POST') {
    $settings = getBusinessSettings($pdo, $businessId);

    $paying = $action === 'checkout' || ($action === 'create' &&
        (!empty($input['pay_now']) || !empty($input['payments']) || !empty($input['payment_method'])));
    $key = $paying ? (string) ($input['checkout_key'] ?? '') : null;
    if ($paying && !preg_match('/^[A-Za-z0-9_-]{16,64}$/D', $key)) {
        jsonResponse(['success' => false, 'message' => 'Missing checkout identifier. Reload the sales console.'], 422);
    }
    $hash = $paying ? hash('sha256', json_encode([$userId, $input], JSON_THROW_ON_ERROR)) : null;
    $replay = static function () use ($pdo, $businessId, $key, $hash, $settings, $session): void {
        if ($key === null) return;
        $find = $pdo->prepare('SELECT id, checkout_hash FROM orders WHERE business_id=? AND checkout_key=?');
        $find->execute([$businessId, $key]);
        $row = $find->fetch();
        if (!$row) return;
        if ($row['checkout_hash'] !== $hash) {
            jsonResponse(['success' => false, 'message' => 'This checkout was used for another payment. Check Transactions.'], 409);
        }
        jsonResponse(['success' => true, 'replayed' => true, 'order' => fetchFullOrder($pdo, $businessId, (int) $row['id']),
            'business' => $session['business'], 'settings' => $settings]);
    };
    $recordCheckout = static function (int $id, float $total) use ($pdo, $businessId, $key, $hash, $input): void {
        if (isset($input['expected_total']) && posCents($input['expected_total']) !== posCents($total)) {
            $pdo->rollBack();
            jsonResponse(['success' => false, 'message' => 'Prices or taxes changed. Refresh the menu and review the total.'], 409);
        }
        // A concurrent request with the same key fails the unique constraint.
        // Its transaction rolls back, then the original receipt is returned.
        $pdo->prepare('UPDATE orders SET checkout_key=?, checkout_hash=? WHERE id=? AND business_id=?')
            ->execute([$key, $hash, $id, $businessId]);
    };
    $replay();

    // ---------- CREATE ORDER (open OR immediate pay) ----------
    if ($action === 'create') {
        $orderType     = strtolower(trim((string) ($input['order_type'] ?? 'dine_in')));
        $tableId       = !empty($input['table_id']) ? (int) $input['table_id'] : null;
        $customerName  = mb_substr(trim((string) ($input['customer_name'] ?? '')), 0, 120);
        $customerPhone = mb_substr(trim((string) ($input['customer_phone'] ?? '')), 0, 30);
        $notes         = mb_substr(trim((string) ($input['notes'] ?? '')), 0, 500);
        $discountType  = strtolower(trim((string) ($input['discount_type'] ?? 'none')));
        $discountValue = (float) ($input['discount_value'] ?? 0);
        $rawItems      = is_array($input['items'] ?? null) ? $input['items'] : [];
        $payNow        = !empty($input['pay_now']) || !empty($input['payments']) || !empty($input['payment_method']);

        if (!in_array($orderType, VALID_ORDER_TYPES, true)) {
            jsonResponse(['success' => false, 'message' => 'Invalid order type.'], 422);
        }

        if ($tableId !== null) {
            $tChk = $pdo->prepare('SELECT id FROM dining_tables WHERE id = ? AND business_id = ? AND is_active = 1 LIMIT 1');
            $tChk->execute([$tableId, $businessId]);
            if (!$tChk->fetch()) {
                jsonResponse(['success' => false, 'message' => 'Selected dining table not found.'], 422);
            }
        }

        $calc = buildValidatedOrderLines($pdo, $businessId, $rawItems, $discountType, $discountValue, $settings);

        $payments = [];
        $paidAmount = 0.0;
        $changeAmount = 0.0;
        $receiptNumber = null;
        $status = 'open';
        $paymentStatus = 'unpaid';

        if ($payNow) {
            $payments = normalizePaymentsInput($input, $settings['payment_methods_list']);
            if (empty($payments)) {
                jsonResponse(['success' => false, 'message' => 'Payment details are required to complete checkout.'], 422);
            }
            foreach ($payments as $p) {
                $paidAmount += $p['amount'];
            }
            $paidAmount = round($paidAmount, 2);
            if ($paidAmount + 0.001 < $calc['total_amount']) {
                jsonResponse(['success' => false, 'message' => 'Amount tendered is less than the order total.'], 422);
            }
            $changeAmount  = max(0.0, round($paidAmount - $calc['total_amount'], 2));
            $receiptNumber = generateDocumentNumber('RCP');
            $status        = 'completed';
            $paymentStatus = 'paid';
        }

        $orderNumber = generateDocumentNumber('ORD');

        try {
            $pdo->beginTransaction();

            $ins = $pdo->prepare(
                'INSERT INTO orders
                 (business_id, order_number, receipt_number, order_type, table_id, customer_name, customer_phone,
                  cashier_id, status, payment_status, subtotal, discount_type, discount_value, discount_amount,
                  tax_rate, tax_amount, service_charge, total_amount, paid_amount, change_amount, notes, paid_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $ins->execute([
                $businessId,
                $orderNumber,
                $receiptNumber,
                $orderType,
                $tableId,
                $customerName !== '' ? $customerName : null,
                $customerPhone !== '' ? $customerPhone : null,
                $userId,
                $status,
                $paymentStatus,
                $calc['subtotal'],
                $calc['discount_type'],
                $calc['discount_value'],
                $calc['discount_amount'],
                $calc['tax_rate'],
                $calc['tax_amount'],
                $calc['service_charge'],
                $calc['total_amount'],
                $paidAmount,
                $changeAmount,
                $notes !== '' ? $notes : null,
                $payNow ? date('Y-m-d H:i:s') : null,
            ]);
            $orderId = (int) $pdo->lastInsertId();
            if ($payNow) $recordCheckout($orderId, (float) $calc['total_amount']);

            $lineIns = $pdo->prepare(
                'INSERT INTO order_items (order_id, menu_item_id, item_name, unit_price, quantity, is_taxable, line_total, notes, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $lineStatus = $payNow ? 'served' : 'pending';
            foreach ($calc['lines'] as $l) {
                $lineIns->execute([
                    $orderId,
                    $l['menu_item_id'],
                    $l['item_name'],
                    $l['unit_price'],
                    $l['quantity'],
                    $l['is_taxable'],
                    $l['line_total'],
                    $l['notes'] !== '' ? $l['notes'] : null,
                    $lineStatus,
                ]);
            }

            if ($payNow) {
                $payIns = $pdo->prepare(
                    'INSERT INTO order_payments (business_id, order_id, method, amount, reference, processed_by)
                     VALUES (?, ?, ?, ?, ?, ?)'
                );
                foreach ($payments as $p) {
                    $payIns->execute([
                        $businessId,
                        $orderId,
                        $p['method'],
                        $p['amount'],
                        $p['reference'] !== '' ? $p['reference'] : null,
                        $userId,
                    ]);
                }
            }

            if ($tableId !== null && $orderType === 'dine_in') {
                $tUpd = $pdo->prepare('UPDATE dining_tables SET status = ? WHERE id = ? AND business_id = ?');
                $tUpd->execute([$payNow ? 'available' : 'occupied', $tableId, $businessId]);
            }

            $pdo->commit();

            jsonResponse([
                'success'  => true,
                'message'  => $payNow ? 'Sale completed.' : 'Order saved.',
                'order'    => fetchFullOrder($pdo, $businessId, $orderId),
                'business' => $session['business'],
                'settings' => $settings,
            ], 201);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            $replay();
            error_log('POS Order Create Error: ' . $e->getMessage());
            jsonResponse(['success' => false, 'message' => 'Could not save order.'], 500);
        }
    }

    // ---------- UPDATE OPEN ORDER ----------
    // Lock the revision before any mutation. All validation errors roll back.
    if (in_array($action, ['update', 'cancel', 'checkout', 'set_status'], true)) {
        $pdo->beginTransaction();
        $guard = $pdo->prepare('SELECT revision, payment_status FROM orders WHERE id=? AND business_id=? FOR UPDATE');
        $guard->execute([(int) ($input['id'] ?? 0), $businessId]);
        $state = $guard->fetch();
        if (!$state || $state['payment_status'] !== 'unpaid' || (int) $state['revision'] !== (int) ($input['revision'] ?? 0)) {
            $pdo->rollBack();
            $replay();
            jsonResponse(['success' => false, 'message' => 'Order changed or closed. Reopen it from Open Orders.'], 409);
        }
        $pdo->prepare('UPDATE orders SET revision=revision+1 WHERE id=? AND business_id=?')
            ->execute([(int) $input['id'], $businessId]);
    }

    if ($action === 'update' || ($action === 'checkout' && array_key_exists('items', $input))) {
        $orderId = (int) ($input['id'] ?? 0);
        if ($orderId <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid order ID is required.'], 422);
        }

        $chk = $pdo->prepare('SELECT * FROM orders WHERE id = ? AND business_id = ? LIMIT 1');
        $chk->execute([$orderId, $businessId]);
        $existing = $chk->fetch();
        if (!$existing) {
            jsonResponse(['success' => false, 'message' => 'Order not found.'], 404);
        }
        if ($existing['payment_status'] !== 'unpaid' || in_array($existing['status'], ['completed', 'cancelled', 'refunded'], true)) {
            jsonResponse(['success' => false, 'message' => 'Only open unpaid orders can be edited.'], 409);
        }

        $orderType     = strtolower(trim((string) ($input['order_type'] ?? $existing['order_type'])));
        $tableId       = array_key_exists('table_id', $input)
            ? (!empty($input['table_id']) ? (int) $input['table_id'] : null)
            : ($existing['table_id'] !== null ? (int) $existing['table_id'] : null);
        $customerName  = mb_substr(trim((string) ($input['customer_name'] ?? ($existing['customer_name'] ?? ''))), 0, 120);
        $customerPhone = mb_substr(trim((string) ($input['customer_phone'] ?? ($existing['customer_phone'] ?? ''))), 0, 30);
        $notes         = mb_substr(trim((string) ($input['notes'] ?? ($existing['notes'] ?? ''))), 0, 500);
        $discountType  = strtolower(trim((string) ($input['discount_type'] ?? $existing['discount_type'])));
        $discountValue = array_key_exists('discount_value', $input) ? (float) $input['discount_value'] : (float) $existing['discount_value'];
        $rawItems      = is_array($input['items'] ?? null) ? $input['items'] : [];

        if (!in_array($orderType, VALID_ORDER_TYPES, true)) {
            jsonResponse(['success' => false, 'message' => 'Invalid order type.'], 422);
        }

        $calc = buildValidatedOrderLines($pdo, $businessId, $rawItems, $discountType, $discountValue, $settings);

        try {
            $upd = $pdo->prepare(
                'UPDATE orders
                 SET order_type = ?, table_id = ?, customer_name = ?, customer_phone = ?,
                     subtotal = ?, discount_type = ?, discount_value = ?, discount_amount = ?,
                     tax_rate = ?, tax_amount = ?, service_charge = ?, total_amount = ?, notes = ?
                 WHERE id = ? AND business_id = ?'
            );
            $upd->execute([
                $orderType,
                $tableId,
                $customerName !== '' ? $customerName : null,
                $customerPhone !== '' ? $customerPhone : null,
                $calc['subtotal'],
                $calc['discount_type'],
                $calc['discount_value'],
                $calc['discount_amount'],
                $calc['tax_rate'],
                $calc['tax_amount'],
                $calc['service_charge'],
                $calc['total_amount'],
                $notes !== '' ? $notes : null,
                $orderId,
                $businessId,
            ]);

            $pdo->prepare('DELETE FROM order_items WHERE order_id = ?')->execute([$orderId]);
            $lineIns = $pdo->prepare(
                'INSERT INTO order_items (order_id, menu_item_id, item_name, unit_price, quantity, is_taxable, line_total, notes, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, "pending")'
            );
            foreach ($calc['lines'] as $l) {
                $lineIns->execute([
                    $orderId,
                    $l['menu_item_id'],
                    $l['item_name'],
                    $l['unit_price'],
                    $l['quantity'],
                    $l['is_taxable'],
                    $l['line_total'],
                    $l['notes'] !== '' ? $l['notes'] : null,
                ]);
            }

            $oldTableId = $existing['table_id'] !== null ? (int) $existing['table_id'] : null;
            if ($oldTableId !== null && $oldTableId !== $tableId) {
                $pdo->prepare('UPDATE dining_tables SET status = "available" WHERE id = ? AND business_id = ?')
                    ->execute([$oldTableId, $businessId]);
            }
            if ($tableId !== null && $orderType === 'dine_in') {
                $pdo->prepare('UPDATE dining_tables SET status = "occupied" WHERE id = ? AND business_id = ?')
                    ->execute([$tableId, $businessId]);
            }

            if ($action === 'update') {
                $saved = fetchFullOrder($pdo, $businessId, $orderId);
                $pdo->commit();
                jsonResponse(['success' => true, 'message' => 'Order updated.', 'order' => $saved]);
            }
            // The checkout path below commits edits and payment together.
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            error_log('POS Order Update Error: ' . $e->getMessage());
            jsonResponse(['success' => false, 'message' => 'Could not update order.'], 500);
        }
    }

    // ---------- SET KITCHEN / ORDER STATUS ----------
    if ($action === 'set_status') {
        $orderId = (int) ($input['id'] ?? 0);
        $status  = strtolower(trim((string) ($input['status'] ?? '')));

        if ($orderId <= 0 || !in_array($status, VALID_KITCHEN_STATUS, true)) {
            jsonResponse(['success' => false, 'message' => 'Valid order ID and status are required.'], 422);
        }

        $stmt = $pdo->prepare(
            "UPDATE orders SET status = ? WHERE id = ? AND business_id = ? AND payment_status = 'unpaid'"
        );
        $stmt->execute([$status, $orderId, $businessId]);
        $pdo->commit();
        jsonResponse(['success' => true, 'message' => 'Order status updated.']);
    }

    // ---------- CHECKOUT / PAY AN OPEN ORDER ----------
    if ($action === 'checkout') {
        $orderId = (int) ($input['id'] ?? 0);
        if ($orderId <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid order ID is required.'], 422);
        }

        $payments = normalizePaymentsInput($input, $settings['payment_methods_list']);
        if (empty($payments)) {
            jsonResponse(['success' => false, 'message' => 'Provide at least one payment.'], 422);
        }

        try {
            $stmt = $pdo->prepare('SELECT * FROM orders WHERE id = ? AND business_id = ? LIMIT 1 FOR UPDATE');
            $stmt->execute([$orderId, $businessId]);
            $order = $stmt->fetch();
            if (!$order) {
                $pdo->rollBack();
                jsonResponse(['success' => false, 'message' => 'Order not found.'], 404);
            }
            if ($order['payment_status'] !== 'unpaid' || $order['status'] === 'cancelled') {
                $pdo->rollBack();
                jsonResponse(['success' => false, 'message' => 'This order is already paid or cancelled.'], 409);
            }

            $totalAmount = (float) $order['total_amount'];
            $paidAmount  = 0.0;
            foreach ($payments as $p) {
                $paidAmount += $p['amount'];
            }
            $paidAmount = round($paidAmount, 2);

            if ($paidAmount + 0.001 < $totalAmount) {
                $pdo->rollBack();
                jsonResponse(['success' => false, 'message' => 'Amount tendered is less than the order total.'], 422);
            }

            $recordCheckout($orderId, $totalAmount);
            $changeAmount  = max(0.0, round($paidAmount - $totalAmount, 2));
            $receiptNumber = $order['receipt_number'] ?: generateDocumentNumber('RCP');

            $upd = $pdo->prepare(
                "UPDATE orders
                 SET receipt_number = ?, status = 'completed', payment_status = 'paid',
                     paid_amount = ?, change_amount = ?, paid_at = NOW()
                 WHERE id = ? AND business_id = ?"
            );
            $upd->execute([$receiptNumber, $paidAmount, $changeAmount, $orderId, $businessId]);

            $pdo->prepare("UPDATE order_items SET status = 'served' WHERE order_id = ? AND status <> 'cancelled'")
                ->execute([$orderId]);

            $payIns = $pdo->prepare(
                'INSERT INTO order_payments (business_id, order_id, method, amount, reference, processed_by)
                 VALUES (?, ?, ?, ?, ?, ?)'
            );
            foreach ($payments as $p) {
                $payIns->execute([
                    $businessId,
                    $orderId,
                    $p['method'],
                    $p['amount'],
                    $p['reference'] !== '' ? $p['reference'] : null,
                    $userId,
                ]);
            }

            if ($order['table_id'] !== null) {
                $pdo->prepare("UPDATE dining_tables SET status = 'available' WHERE id = ? AND business_id = ?")
                    ->execute([(int) $order['table_id'], $businessId]);
            }

            $pdo->commit();

            jsonResponse([
                'success'  => true,
                'message'  => 'Payment recorded and receipt generated.',
                'order'    => fetchFullOrder($pdo, $businessId, $orderId),
                'business' => $session['business'],
                'settings' => $settings,
            ]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            $replay();
            error_log('POS Checkout Error: ' . $e->getMessage());
            jsonResponse(['success' => false, 'message' => 'Could not complete payment.'], 500);
        }
    }

    // ---------- CANCEL / VOID OPEN ORDER ----------
    if ($action === 'cancel') {
        $orderId = (int) ($input['id'] ?? 0);
        if ($orderId <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid order ID is required.'], 422);
        }

        $chk = $pdo->prepare('SELECT id, table_id, payment_status FROM orders WHERE id = ? AND business_id = ? LIMIT 1');
        $chk->execute([$orderId, $businessId]);
        $order = $chk->fetch();
        if (!$order) {
            jsonResponse(['success' => false, 'message' => 'Order not found.'], 404);
        }
        if ($order['payment_status'] !== 'unpaid') {
            jsonResponse(['success' => false, 'message' => 'Paid orders cannot be cancelled. Use Refunds instead.'], 409);
        }

        $pdo->prepare("UPDATE orders SET status = 'cancelled', payment_status = 'void' WHERE id = ? AND business_id = ?")
            ->execute([$orderId, $businessId]);
        $pdo->prepare("UPDATE order_items SET status = 'cancelled' WHERE order_id = ?")
            ->execute([$orderId]);
        if ($order['table_id'] !== null) {
            $pdo->prepare("UPDATE dining_tables SET status = 'available' WHERE id = ? AND business_id = ?")
                ->execute([(int) $order['table_id'], $businessId]);
        }
        $pdo->commit();

        jsonResponse(['success' => true, 'message' => 'Order cancelled.']);
    }
}

jsonResponse(['success' => false, 'message' => 'Unsupported action or request method.'], 400);
