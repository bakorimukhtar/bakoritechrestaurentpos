<?php
declare(strict_types=1);

/**
 * config.php
 * Dual-environment Database configuration for Bakori Restaurant POS (Web / XAMPP).
 * Automatically detects Local Windows XAMPP vs Live Linux hosting (via environment variables).
 */

$isLocal = (
    strtoupper(substr(PHP_OS, 0, 3)) === 'WIN' ||
    (isset($_SERVER['HTTP_HOST']) && (
        $_SERVER['HTTP_HOST'] === 'localhost' ||
        $_SERVER['HTTP_HOST'] === '127.0.0.1'
    ))
);

if ($isLocal) {
    $host = getenv('POS_DB_HOST') ?: 'localhost';
    $db   = getenv('POS_DB_NAME') ?: 'restaurant';
    $user = getenv('POS_DB_USER') ?: 'root';
    $pass = getenv('POS_DB_PASS') ?: '';
} else {
    $host = getenv('POS_DB_HOST') ?: 'localhost';
    $db   = getenv('POS_DB_NAME') ?: 'restaurant';
    $user = getenv('POS_DB_USER') ?: 'pos_user';
    $pass = getenv('POS_DB_PASS') ?: '';
}

$charset = 'utf8mb4';
$dsn     = "mysql:host={$host};dbname={$db};charset={$charset}";
$options = [
    PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES   => false,
];

try {
    $pdo = new PDO($dsn, $user, $pass, $options);
    return $pdo;
} catch (PDOException $e) {
    error_log('OPS DB Connection Failed: ' . $e->getMessage());
    if (PHP_SAPI !== 'cli' && !headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode([
        'success' => false,
        'message' => 'Database connection failed. Please verify database credentials in config.php.',
    ]);
    exit;
}
