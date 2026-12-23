<?php
declare(strict_types=1);

// Mirror public_html/js/pos-money.js. Inputs and results are non-negative
// integer minor units or basis points. Round only at each allocation boundary.
function posCents($number): int
{
    return (int) round((float) $number * 100, 0, PHP_ROUND_HALF_UP);
}

function posPortion(int $amount, int $part, int $total): int
{
    if (!$total || !$amount || !$part) return 0;
    $half = intdiv($total, 2);
    if ($amount <= intdiv(PHP_INT_MAX - $half, $part)) {
        return intdiv($amount * $part + $half, $total);
    }
    // Large DECIMAL(12,2) products may exceed 64 bits. Divide as we multiply.
    $q = 0;
    $remainder = 0;
    foreach (str_split(decbin($part)) as $bit) {
        $remainder = 2 * $remainder + ($bit === '1' ? $amount : 0);
        $q = 2 * $q + intdiv($remainder, $total);
        $remainder %= $total;
    }
    return $q + intdiv($remainder + $half, $total);
}

function posAllocate(int $amount, array $weights): array
{
    $total = array_sum($weights);
    $accumulated = $previous = 0;
    $out = [];
    foreach ($weights as $weight) {
        $accumulated += $weight;
        $next = posPortion($amount, $accumulated, $total);
        $out[] = $next - $previous;
        $previous = $next;
    }
    return $out;
}

function posRefundableLines(PDO $pdo, array $order, float $balance): array
{
    $stmt = $pdo->prepare(
        'SELECT oi.id, oi.item_name, oi.unit_price, oi.quantity, oi.line_total, oi.is_taxable,
                COALESCE((SELECT SUM(ri.quantity) FROM refund_items ri WHERE ri.order_item_id = oi.id), 0) AS refunded_qty,
                COALESCE((SELECT SUM(ri.amount) FROM refund_items ri WHERE ri.order_item_id = oi.id), 0) AS refunded_value
         FROM order_items oi WHERE oi.order_id = ? ORDER BY oi.id'
    );
    $stmt->execute([$order['id']]);
    $items = $stmt->fetchAll();
    $base = posCents($order['subtotal']) - posCents($order['discount_amount']) + posCents($order['service_charge']);
    $shares = posAllocate($base, array_map(fn($i) => posCents($i['line_total']), $items));
    $taxes = posAllocate(max(0, posCents($order['total_amount']) - $base),
        array_map(fn($i) => $i['is_taxable'] ? posCents($i['line_total']) : 0, $items));
    $weights = [];
    foreach ($items as $n => &$i) {
        foreach (['id', 'quantity', 'refunded_qty'] as $key) $i[$key] = (int) $i[$key];
        foreach (['unit_price', 'line_total'] as $key) $i[$key] = (float) $i[$key];
        $i['remaining_qty'] = max(0, $i['quantity'] - $i['refunded_qty']);
        $weights[] = $i['remaining_qty'] ? max(0, $shares[$n] + $taxes[$n] - posCents($i['refunded_value'])) : 0;
    }
    unset($i);
    $amounts = posAllocate(posCents($balance), array_sum($weights) ? $weights : array_column($items, 'remaining_qty'));
    foreach ($items as $n => &$i) $i['remaining_amount'] = $amounts[$n] / 100;
    return $items;
}
