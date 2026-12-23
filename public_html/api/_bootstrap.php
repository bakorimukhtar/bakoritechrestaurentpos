<?php
declare(strict_types=1);

/**
 * public_html/api/_bootstrap.php
 * Shared bootstrap, session, database, authentication, validation, and upload helpers
 * for all Restaurant POS API endpoints in public_html/api/.
 */

if (basename($_SERVER['SCRIPT_FILENAME'] ?? '') === '_bootstrap.php') {
    http_response_code(403);
    exit;
}

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

$isHttps = (
    (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ||
    (isset($_SERVER['SERVER_PORT']) && (int) $_SERVER['SERVER_PORT'] === 443)
);

session_set_cookie_params([
    'lifetime' => 0,
    'path'     => '/',
    'domain'   => '',
    'secure'   => $isHttps,
    'httponly' => true,
    'samesite' => 'Lax',
]);

if (session_status() !== PHP_SESSION_ACTIVE) {
    session_start();
}

/** @var PDO $pdo */
$pdo = require dirname(__DIR__, 2) . '/config.php';
require_once __DIR__ . '/_money.php';

function jsonResponse(array $payload, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function getRequestMethod(): string
{
    return strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
}

function getRequestData(): array
{
    $method = getRequestMethod();
    if ($method === 'GET') {
        return $_GET;
    }

    $contentType = $_SERVER['CONTENT_TYPE'] ?? '';
    if (stripos($contentType, 'application/json') !== false) {
        $raw = file_get_contents('php://input');
        if ($raw !== false && $raw !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                return $decoded;
            }
        }
        return [];
    }

    if (!empty($_POST)) {
        return $_POST;
    }

    $raw = file_get_contents('php://input');
    if ($raw !== false && $raw !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return $decoded;
        }
        parse_str($raw, $parsed);
        if (is_array($parsed)) {
            return $parsed;
        }
    }

    return [];
}

function getAction(array $input = []): string
{
    return strtolower(trim((string) ($input['action'] ?? $_GET['action'] ?? '')));
}

function formatRole(string $role): string
{
    $labels = [
        'admin'   => 'Administrator',
        'manager' => 'Manager',
        'cashier' => 'Cashier',
        'waiter'  => 'Waiter',
        'kitchen' => 'Kitchen Staff',
    ];
    return $labels[strtolower($role)] ?? ucwords(str_replace('_', ' ', $role));
}

function formatUser(array $row): array
{
    $role = (string) ($row['role'] ?? 'cashier');
    return [
        'id'            => (int) $row['id'],
        'business_id'   => (int) $row['business_id'],
        'username'      => (string) $row['username'],
        'first_name'    => (string) $row['first_name'],
        'last_name'     => (string) $row['last_name'],
        'full_name'     => trim((string) $row['first_name'] . ' ' . (string) $row['last_name']),
        'phone'         => (string) $row['phone'],
        'email'         => (string) $row['email'],
        'info'          => $row['info'] !== null ? (string) $row['info'] : '',
        'role'          => $role,
        'role_label'    => formatRole($role),
        'is_active'     => isset($row['is_active']) ? (bool) $row['is_active'] : true,
        'last_login_at' => $row['last_login_at'] ?? null,
    ];
}

function formatBusiness(array $row): array
{
    return [
        'id'            => (int) $row['id'],
        'business_name' => (string) $row['business_name'],
        'reg_number'    => (string) $row['reg_number'],
        'phone'         => (string) $row['phone'],
        'email'         => $row['email'] !== null ? (string) $row['email'] : '',
        'address'       => (string) $row['address'],
        'logo_path'     => (string) $row['logo_path'],
    ];
}

function clearSession(): void
{
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $params = session_get_cookie_params();
        setcookie(
            session_name(),
            '',
            time() - 42000,
            $params['path'] ?: '/',
            $params['domain'] ?: '',
            (bool) $params['secure'],
            (bool) $params['httponly']
        );
    }
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_destroy();
    }
}

function fetchPrimaryBusiness(PDO $pdo): ?array
{
    $stmt = $pdo->query(
        'SELECT id, business_name, reg_number, phone, email, address, logo_path
         FROM businesses
         ORDER BY id ASC
         LIMIT 1'
    );
    $row = $stmt->fetch();
    return $row ?: null;
}

function fetchActiveSession(PDO $pdo): ?array
{
    if (empty($_SESSION['pos_user_id'])) {
        return null;
    }

    $stmt = $pdo->prepare(
        'SELECT u.id, u.business_id, u.username, u.first_name, u.last_name,
                u.phone, u.email, u.info, u.role, u.is_active, u.last_login_at,
                b.business_name, b.reg_number, b.phone AS business_phone,
                b.email AS business_email, b.address AS business_address,
                b.logo_path
         FROM users u
         INNER JOIN businesses b ON b.id = u.business_id
         WHERE u.id = ? AND u.is_active = 1
         LIMIT 1'
    );
    $stmt->execute([(int) $_SESSION['pos_user_id']]);
    $row = $stmt->fetch();

    if (!$row) {
        clearSession();
        return null;
    }

    return [
        'user' => formatUser($row),
        'business' => formatBusiness([
            'id'            => $row['business_id'],
            'business_name' => $row['business_name'],
            'reg_number'    => $row['reg_number'],
            'phone'         => $row['business_phone'],
            'email'         => $row['business_email'],
            'address'       => $row['business_address'],
            'logo_path'     => $row['logo_path'],
        ]),
    ];
}

function requireAuth(PDO $pdo): array
{
    $session = fetchActiveSession($pdo);
    if ($session === null) {
        jsonResponse([
            'success'       => false,
            'authenticated' => false,
            'message'       => 'Authentication required.',
        ], 401);
    }
    return $session;
}

function requireRole(array $session, array $allowedRoles): void
{
    $role = strtolower((string) ($session['user']['role'] ?? ''));
    $allowed = array_map('strtolower', $allowedRoles);
    if (!in_array($role, $allowed, true)) {
        jsonResponse([
            'success' => false,
            'message' => 'You do not have permission to perform this action.',
        ], 403);
    }
}

function defaultReceiptTitles(): array
{
    return [
        'receipt_title'  => 'Receipt',
        'receipt_label'  => 'Receipt #',
        'order_label'    => 'Order #',
        'cashier_label'  => 'Cashier',
        'customer_label' => 'Customer',
        'date_label'     => 'Date',
        'subtotal_label' => 'Subtotal',
        'discount_label' => 'Discount',
        'service_label'  => 'Service Charge',
        'total_label'    => 'TOTAL',
        'paid_label'     => 'Paid',
        'change_label'   => 'Change',
    ];
}

function parsePaymentMethods(?string $csv): array
{
    $raw = explode(',', (string) ($csv ?? ''));
    $list = [];
    $seen = [];
    foreach ($raw as $part) {
        $label = mb_substr(trim($part), 0, 60);
        if ($label === '') {
            continue;
        }
        $key = mb_strtolower($label);
        if (isset($seen[$key])) {
            continue;
        }
        $seen[$key] = true;
        $list[] = $label;
    }
    return !empty($list) ? $list : ['CASH', 'POS', 'TRANSFER'];
}

function resolvePaymentMethod(string $method, array $allowedList): ?string
{
    $needle = mb_strtolower(trim($method));
    if ($needle === '') {
        return null;
    }
    foreach ($allowedList as $m) {
        if (mb_strtolower($m) === $needle) {
            return $m;
        }
    }
    return null;
}

function getBusinessSettings(PDO $pdo, int $businessId): array
{
    $stmt = $pdo->prepare('SELECT * FROM pos_settings WHERE business_id = ? LIMIT 1');
    $stmt->execute([$businessId]);
    $row = $stmt->fetch();

    if (!$row) {
        $ins = $pdo->prepare('INSERT IGNORE INTO pos_settings (business_id) VALUES (?)');
        $ins->execute([$businessId]);
        $stmt->execute([$businessId]);
        $row = $stmt->fetch() ?: [];
    }

    $titles = defaultReceiptTitles();
    if (!empty($row['receipt_titles'])) {
        $decoded = json_decode((string) $row['receipt_titles'], true);
        if (is_array($decoded)) {
            foreach ($titles as $k => $v) {
                if (isset($decoded[$k]) && is_string($decoded[$k]) && trim($decoded[$k]) !== '') {
                    $titles[$k] = mb_substr(trim($decoded[$k]), 0, 80);
                }
            }
        }
    }

    $methodsList = parsePaymentMethods($row['payment_methods'] ?? 'CASH,POS,TRANSFER');
    $validAlign  = ['left', 'center', 'right'];
    $validSize   = ['small', 'normal', 'large'];

    $noteAlign = in_array((string) ($row['receipt_note_align'] ?? 'left'), $validAlign, true) ? (string) $row['receipt_note_align'] : 'left';
    $noteSize  = in_array((string) ($row['receipt_note_size'] ?? 'normal'), $validSize, true) ? (string) $row['receipt_note_size'] : 'normal';
    $footAlign = in_array((string) ($row['receipt_foot_align'] ?? 'center'), $validAlign, true) ? (string) $row['receipt_foot_align'] : 'center';
    $footSize  = in_array((string) ($row['receipt_foot_size'] ?? 'normal'), $validSize, true) ? (string) $row['receipt_foot_size'] : 'normal';

    return [
        'business_id'             => $businessId,
        'currency_symbol'         => (string) (($row['currency_symbol'] ?? '') !== '' ? $row['currency_symbol'] : "\u{20A6}"),
        'currency_code'           => (string) ($row['currency_code'] ?? 'NGN'),
        'tax_name'                => (string) ($row['tax_name'] ?? 'VAT'),
        'tax_rate'                => (float) ($row['tax_rate'] ?? 7.50),
        'tax_inclusive'           => (bool) ($row['tax_inclusive'] ?? false),
        'service_charge_rate'     => (float) ($row['service_charge_rate'] ?? 0.00),
        'receipt_header'          => (string) ($row['receipt_header'] ?? ''),
        'receipt_titles'          => $titles,
        'receipt_note_comment'    => (string) ($row['receipt_note_comment'] ?? ''),
        'receipt_note_align'      => $noteAlign,
        'receipt_note_size'       => $noteSize,
        'receipt_footer'          => (string) ($row['receipt_footer'] ?? 'Thank you for dining with us!'),
        'receipt_foot_align'      => $footAlign,
        'receipt_foot_size'       => $footSize,
        'printer_name'            => (string) ($row['printer_name'] ?? ''),
        'paper_width'             => (string) ($row['paper_width'] ?? '80mm'),
        'auto_print_receipt'      => (bool) ($row['auto_print_receipt'] ?? false),
        'kitchen_printer_enabled' => (bool) ($row['kitchen_printer_enabled'] ?? false),
        'payment_methods'         => implode(',', $methodsList),
        'payment_methods_list'    => $methodsList,
    ];
}

/**
 * Safely validates and stores an uploaded image (PNG, JPG, WEBP up to $maxBytes).
 * Returns relative path under public_html (e.g. "uploads/logos/logo_xxx.png").
 */
function saveUploadedImage(array $file, string $subDir, string $prefix = 'img', int $maxBytes = 2097152): string
{
    if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        jsonResponse(['success' => false, 'message' => 'Image upload failed. Please try again.'], 422);
    }

    $size = (int) ($file['size'] ?? 0);
    if ($size <= 0 || $size > $maxBytes) {
        $mb = round($maxBytes / (1024 * 1024), 1);
        jsonResponse(['success' => false, 'message' => "Image must be {$mb} MB or smaller."], 422);
    }

    $tmpPath = (string) ($file['tmp_name'] ?? '');
    if (!is_uploaded_file($tmpPath)) {
        jsonResponse(['success' => false, 'message' => 'Invalid file upload.'], 422);
    }

    $finfo = new finfo(FILEINFO_MIME_TYPE);
    $mime  = (string) $finfo->file($tmpPath);
    $allowedMimes = [
        'image/png'  => 'png',
        'image/jpeg' => 'jpg',
        'image/webp' => 'webp',
    ];

    if (!isset($allowedMimes[$mime]) || @getimagesize($tmpPath) === false) {
        jsonResponse(['success' => false, 'message' => 'Image must be a valid PNG, JPG, or WEBP file.'], 422);
    }

    $cleanSub = trim(preg_replace('/[^a-zA-Z0-9_-]/', '', $subDir) ?: 'misc', '/');
    $uploadDir = dirname(__DIR__) . '/uploads/' . $cleanSub;
    if (!is_dir($uploadDir) && !mkdir($uploadDir, 0755, true) && !is_dir($uploadDir)) {
        jsonResponse(['success' => false, 'message' => 'Unable to create upload directory.'], 500);
    }

    $fileName = $prefix . '_' . bin2hex(random_bytes(8)) . '.' . $allowedMimes[$mime];
    $destPath = $uploadDir . '/' . $fileName;

    if (!move_uploaded_file($tmpPath, $destPath)) {
        jsonResponse(['success' => false, 'message' => 'Failed to save uploaded image.'], 500);
    }

    return 'uploads/' . $cleanSub . '/' . $fileName;
}

function deleteUploadedFile(?string $relPath): void
{
    if (!$relPath || !str_starts_with($relPath, 'uploads/')) {
        return;
    }
    $fullPath = dirname(__DIR__) . '/' . $relPath;
    if (is_file($fullPath)) {
        @unlink($fullPath);
    }
}

function generateDocumentNumber(string $prefix): string
{
    return strtoupper($prefix) . '-' . date('Ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
}

function validDateOrDefault(?string $date, string $default): string
{
    if (!$date) {
        return $default;
    }
    $d = DateTime::createFromFormat('Y-m-d', trim($date));
    return ($d && $d->format('Y-m-d') === trim($date)) ? trim($date) : $default;
}
