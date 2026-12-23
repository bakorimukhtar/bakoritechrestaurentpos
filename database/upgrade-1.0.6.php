<?php
declare(strict_types=1);

// Run once from the project root before switching the web UI to 1.0.6.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
$pdo = require dirname(__DIR__) . '/config.php';
$columns = $pdo->query('SHOW COLUMNS FROM orders')->fetchAll(PDO::FETCH_COLUMN);
$changes = [];
foreach ([
    'revision' => 'BIGINT UNSIGNED NOT NULL DEFAULT 1',
    'checkout_key' => 'VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL',
    'checkout_hash' => 'CHAR(64) CHARACTER SET ascii DEFAULT NULL',
] as $name => $type) {
    if (!in_array($name, $columns, true)) {
        $changes[] = "ADD COLUMN $name $type";
    }
}
if (!$pdo->query("SHOW INDEX FROM orders WHERE Key_name = 'uq_orders_checkout'")->fetch()) {
    $changes[] = 'ADD UNIQUE KEY uq_orders_checkout (business_id, checkout_key)';
}
if ($changes) {
    $pdo->exec('ALTER TABLE orders ' . implode(', ', $changes));
}
echo "Order schema ready for 1.0.6.\n";
