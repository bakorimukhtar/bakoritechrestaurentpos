<?php
declare(strict_types=1);

/**
 * public_html/api/settings.php
 * Handles Business Profile, POS/Tax/Printer Settings, and Staff/Users Management.
 *
 * GET actions:
 *   - all (default): returns business, settings, and users list (admin/manager sees all staff)
 *   - users: returns staff list (admin/manager)
 *
 * POST actions:
 *   - update_business (admin/manager, supports multipart logo upload)
 *   - update_pos (admin/manager): taxes, currency, receipt header/footer, printer config
 *   - create_user (admin/manager)
 *   - update_user (admin/manager)
 *   - delete_user (admin)
 *   - change_password (any authenticated user for their own account)
 */

require __DIR__ . '/_bootstrap.php';

$session    = requireAuth($pdo);
$businessId = (int) $session['business']['id'];
$currentUid = (int) $session['user']['id'];
$currentRole = strtolower((string) $session['user']['role']);
$method     = getRequestMethod();
$input      = getRequestData();
$action     = getAction($input);

const VALID_ROLES = ['admin', 'manager', 'cashier', 'waiter', 'kitchen'];

function fetchStaffUsers(PDO $pdo, int $businessId): array
{
    $stmt = $pdo->prepare(
        'SELECT id, business_id, username, first_name, last_name, phone, email, info, role, is_active, last_login_at
         FROM users
         WHERE business_id = ?
         ORDER BY FIELD(role, "admin", "manager", "cashier", "waiter", "kitchen"), first_name ASC'
    );
    $stmt->execute([$businessId]);
    return array_map('formatUser', $stmt->fetchAll());
}

if ($method === 'GET') {
    $isManager = in_array($currentRole, ['admin', 'manager'], true);

    if ($action === 'users') {
        requireRole($session, ['admin', 'manager']);
        jsonResponse([
            'success' => true,
            'users'   => fetchStaffUsers($pdo, $businessId),
        ]);
    }

    jsonResponse([
        'success'  => true,
        'business' => $session['business'],
        'settings' => getBusinessSettings($pdo, $businessId),
        'users'    => $isManager ? fetchStaffUsers($pdo, $businessId) : [$session['user']],
    ]);
}

if ($method === 'POST') {
    // ---------- SELF PASSWORD CHANGE ----------
    if ($action === 'change_password') {
        $currentPassword = (string) ($input['current_password'] ?? '');
        $newPassword     = (string) ($input['new_password'] ?? '');
        $verifyPassword  = (string) ($input['verify_password'] ?? '');

        if ($currentPassword === '' || strlen($newPassword) < 8 || strlen($newPassword) > 72) {
            jsonResponse(['success' => false, 'message' => 'Enter your current password and a new password (8-72 characters).'], 422);
        }
        if (!hash_equals($newPassword, $verifyPassword)) {
            jsonResponse(['success' => false, 'message' => "The new passwords don't match."], 422);
        }

        $stmt = $pdo->prepare('SELECT password_hash FROM users WHERE id = ? AND business_id = ? LIMIT 1');
        $stmt->execute([$currentUid, $businessId]);
        $row = $stmt->fetch();
        if (!$row || !password_verify($currentPassword, (string) $row['password_hash'])) {
            jsonResponse(['success' => false, 'message' => 'Current password is incorrect.'], 401);
        }

        $upd = $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ? AND business_id = ?');
        $upd->execute([password_hash($newPassword, PASSWORD_DEFAULT), $currentUid, $businessId]);
        jsonResponse(['success' => true, 'message' => 'Password updated.']);
    }

    requireRole($session, ['admin', 'manager']);

    // ---------- UPDATE BUSINESS PROFILE ----------
    if ($action === 'update_business') {
        $businessName = trim((string) ($input['business_name'] ?? ''));
        $regNumber    = trim((string) ($input['reg_number'] ?? ''));
        $phone        = trim((string) ($input['phone'] ?? $input['business_phone'] ?? ''));
        $email        = trim((string) ($input['email'] ?? $input['business_email'] ?? ''));
        $address      = trim((string) ($input['address'] ?? ''));

        if ($businessName === '' || mb_strlen($businessName) > 150) {
            jsonResponse(['success' => false, 'message' => 'Enter a valid business name.'], 422);
        }
        if ($regNumber === '' || mb_strlen($regNumber) > 50) {
            jsonResponse(['success' => false, 'message' => 'Enter a valid registration number.'], 422);
        }
        if ($phone === '' || mb_strlen($phone) > 30) {
            jsonResponse(['success' => false, 'message' => 'Enter a valid phone number.'], 422);
        }
        if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            jsonResponse(['success' => false, 'message' => 'Enter a valid email address.'], 422);
        }
        if ($address === '' || mb_strlen($address) > 300) {
            jsonResponse(['success' => false, 'message' => 'Enter a valid address.'], 422);
        }

        $logoPath = $session['business']['logo_path'];
        if (!empty($_FILES['logo']) && ($_FILES['logo']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
            $newLogo = saveUploadedImage($_FILES['logo'], 'logos', 'logo');
            deleteUploadedFile($logoPath);
            $logoPath = $newLogo;
        }

        $stmt = $pdo->prepare(
            'UPDATE businesses
             SET business_name = ?, reg_number = ?, phone = ?, email = ?, address = ?, logo_path = ?
             WHERE id = ?'
        );
        $stmt->execute([
            $businessName,
            $regNumber,
            $phone,
            $email !== '' ? $email : null,
            $address,
            $logoPath,
            $businessId,
        ]);

        jsonResponse([
            'success'  => true,
            'message'  => 'Business profile updated.',
            'business' => [
                'id'            => $businessId,
                'business_name' => $businessName,
                'reg_number'    => $regNumber,
                'phone'         => $phone,
                'email'         => $email,
                'address'       => $address,
                'logo_path'     => $logoPath,
            ],
        ]);
    }

    // ---------- UPDATE POS, TAX, RECEIPT & PAYMENT SETTINGS ----------
    if ($action === 'update_pos') {
        $current = getBusinessSettings($pdo, $businessId);

        $currencySymbol  = mb_substr(trim((string) ($input['currency_symbol'] ?? $current['currency_symbol'])), 0, 10) ?: "\u{20A6}";
        $currencyCode    = strtoupper(mb_substr(trim((string) ($input['currency_code'] ?? $current['currency_code'])), 0, 10)) ?: 'NGN';
        $taxName         = mb_substr(trim((string) ($input['tax_name'] ?? $current['tax_name'])), 0, 40) ?: 'VAT';
        $taxRate         = array_key_exists('tax_rate', $input) ? (float) $input['tax_rate'] : $current['tax_rate'];
        $taxInclusive    = array_key_exists('tax_inclusive', $input) ? (int) filter_var($input['tax_inclusive'], FILTER_VALIDATE_BOOLEAN) : (int) $current['tax_inclusive'];
        $serviceRate     = array_key_exists('service_charge_rate', $input) ? (float) $input['service_charge_rate'] : $current['service_charge_rate'];
        $receiptHeader   = mb_substr(trim((string) ($input['receipt_header'] ?? $current['receipt_header'])), 0, 300);
        $receiptNote     = mb_substr(trim((string) ($input['receipt_note_comment'] ?? $current['receipt_note_comment'])), 0, 500);
        $receiptFooter   = mb_substr(trim((string) ($input['receipt_footer'] ?? $current['receipt_footer'])), 0, 500);
        $printerName     = mb_substr(trim((string) ($input['printer_name'] ?? $current['printer_name'])), 0, 120);
        $paperWidth      = in_array((string) ($input['paper_width'] ?? $current['paper_width']), ['58mm', '80mm'], true)
            ? (string) ($input['paper_width'] ?? $current['paper_width'])
            : '80mm';
        $autoPrint       = array_key_exists('auto_print_receipt', $input) ? (int) filter_var($input['auto_print_receipt'], FILTER_VALIDATE_BOOLEAN) : (int) $current['auto_print_receipt'];
        $kitchenPrinter  = array_key_exists('kitchen_printer_enabled', $input) ? (int) filter_var($input['kitchen_printer_enabled'], FILTER_VALIDATE_BOOLEAN) : (int) $current['kitchen_printer_enabled'];

        $validAlign = ['left', 'center', 'right'];
        $validSize  = ['small', 'normal', 'large'];
        $noteAlign  = strtolower(trim((string) ($input['receipt_note_align'] ?? $current['receipt_note_align'])));
        $noteSize   = strtolower(trim((string) ($input['receipt_note_size'] ?? $current['receipt_note_size'])));
        $footAlign  = strtolower(trim((string) ($input['receipt_foot_align'] ?? $current['receipt_foot_align'])));
        $footSize   = strtolower(trim((string) ($input['receipt_foot_size'] ?? $current['receipt_foot_size'])));
        if (!in_array($noteAlign, $validAlign, true)) $noteAlign = 'left';
        if (!in_array($noteSize, $validSize, true))   $noteSize = 'normal';
        if (!in_array($footAlign, $validAlign, true)) $footAlign = 'center';
        if (!in_array($footSize, $validSize, true))   $footSize = 'normal';

        // Customizable receipt titles map
        $titles = $current['receipt_titles'];
        if (isset($input['receipt_titles']) && is_array($input['receipt_titles'])) {
            foreach (defaultReceiptTitles() as $k => $defaultVal) {
                if (array_key_exists($k, $input['receipt_titles'])) {
                    $val = mb_substr(trim((string) $input['receipt_titles'][$k]), 0, 80);
                    $titles[$k] = $val !== '' ? $val : $defaultVal;
                }
            }
        }
        $titlesJson = json_encode($titles, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        // Comma-separated payment methods
        $rawMethods = array_key_exists('payment_methods', $input)
            ? (string) $input['payment_methods']
            : $current['payment_methods'];
        $parsedMethods = parsePaymentMethods($rawMethods);
        if (empty($parsedMethods)) {
            jsonResponse(['success' => false, 'message' => 'Enter at least one payment method (separated by commas).'], 422);
        }
        $methodsCsv = mb_substr(implode(',', $parsedMethods), 0, 500);

        if ($taxRate < 0 || $taxRate > 100 || $serviceRate < 0 || $serviceRate > 100) {
            jsonResponse(['success' => false, 'message' => 'Tax rate and service charge must be between 0% and 100%.'], 422);
        }

        $stmt = $pdo->prepare(
            'INSERT INTO pos_settings
             (business_id, currency_symbol, currency_code, tax_name, tax_rate, tax_inclusive,
              service_charge_rate, receipt_header, receipt_titles, receipt_note_comment,
              receipt_note_align, receipt_note_size, receipt_footer, receipt_foot_align,
              receipt_foot_size, printer_name, paper_width, auto_print_receipt,
              kitchen_printer_enabled, payment_methods)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               currency_symbol = VALUES(currency_symbol),
               currency_code = VALUES(currency_code),
               tax_name = VALUES(tax_name),
               tax_rate = VALUES(tax_rate),
               tax_inclusive = VALUES(tax_inclusive),
               service_charge_rate = VALUES(service_charge_rate),
               receipt_header = VALUES(receipt_header),
               receipt_titles = VALUES(receipt_titles),
               receipt_note_comment = VALUES(receipt_note_comment),
               receipt_note_align = VALUES(receipt_note_align),
               receipt_note_size = VALUES(receipt_note_size),
               receipt_footer = VALUES(receipt_footer),
               receipt_foot_align = VALUES(receipt_foot_align),
               receipt_foot_size = VALUES(receipt_foot_size),
               printer_name = VALUES(printer_name),
               paper_width = VALUES(paper_width),
               auto_print_receipt = VALUES(auto_print_receipt),
               kitchen_printer_enabled = VALUES(kitchen_printer_enabled),
               payment_methods = VALUES(payment_methods)'
        );
        $stmt->execute([
            $businessId,
            $currencySymbol,
            $currencyCode,
            $taxName,
            round($taxRate, 2),
            $taxInclusive,
            round($serviceRate, 2),
            $receiptHeader !== '' ? $receiptHeader : null,
            $titlesJson,
            $receiptNote !== '' ? $receiptNote : null,
            $noteAlign,
            $noteSize,
            $receiptFooter,
            $footAlign,
            $footSize,
            $printerName !== '' ? $printerName : null,
            $paperWidth,
            $autoPrint,
            $kitchenPrinter,
            $methodsCsv,
        ]);

        jsonResponse([
            'success'  => true,
            'message'  => 'POS settings saved.',
            'settings' => getBusinessSettings($pdo, $businessId),
        ]);
    }

    // ---------- CREATE STAFF USER ----------
    if ($action === 'create_user') {
        $username  = trim((string) ($input['username'] ?? ''));
        $firstName = trim((string) ($input['first_name'] ?? ''));
        $lastName  = trim((string) ($input['last_name'] ?? ''));
        $phone     = trim((string) ($input['phone'] ?? ''));
        $email     = trim((string) ($input['email'] ?? ''));
        $info      = trim((string) ($input['info'] ?? ''));
        $role      = strtolower(trim((string) ($input['role'] ?? 'cashier')));
        $password  = (string) ($input['password'] ?? '');

        if (mb_strlen($username) < 3 || mb_strlen($username) > 50 || !preg_match('/^[A-Za-z0-9._-]+$/', $username)) {
            jsonResponse(['success' => false, 'message' => 'Username must be 3-50 characters (letters, numbers, ., _, -).'], 422);
        }
        if ($firstName === '' || $lastName === '' || $phone === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            jsonResponse(['success' => false, 'message' => 'Enter valid first name, last name, phone, and email.'], 422);
        }
        if (!in_array($role, VALID_ROLES, true)) {
            jsonResponse(['success' => false, 'message' => 'Invalid staff role.'], 422);
        }
        if ($role === 'admin' && $currentRole !== 'admin') {
            jsonResponse(['success' => false, 'message' => 'Only an Administrator can create another Administrator.'], 403);
        }
        if (strlen($password) < 8 || strlen($password) > 72) {
            jsonResponse(['success' => false, 'message' => 'Password must be between 8 and 72 characters.'], 422);
        }

        try {
            $stmt = $pdo->prepare(
                'INSERT INTO users (business_id, username, first_name, last_name, phone, email, info, role, password_hash)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([
                $businessId,
                $username,
                $firstName,
                $lastName,
                $phone,
                $email,
                $info !== '' ? $info : null,
                $role,
                password_hash($password, PASSWORD_DEFAULT),
            ]);
            jsonResponse([
                'success' => true,
                'message' => 'Staff account created.',
                'id'      => (int) $pdo->lastInsertId(),
            ], 201);
        } catch (PDOException $e) {
            if ((int) $e->getCode() === 23000) {
                jsonResponse(['success' => false, 'message' => 'Username or email is already in use.'], 409);
            }
            throw $e;
        }
    }

    // ---------- UPDATE STAFF USER ----------
    if ($action === 'update_user') {
        $id = (int) ($input['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid user ID is required.'], 422);
        }

        $chk = $pdo->prepare('SELECT * FROM users WHERE id = ? AND business_id = ? LIMIT 1');
        $chk->execute([$id, $businessId]);
        $target = $chk->fetch();
        if (!$target) {
            jsonResponse(['success' => false, 'message' => 'User not found.'], 404);
        }

        if (strtolower((string) $target['role']) === 'admin' && $currentRole !== 'admin') {
            jsonResponse(['success' => false, 'message' => 'Only an Administrator can modify an Administrator account.'], 403);
        }

        $username  = trim((string) ($input['username'] ?? $target['username']));
        $firstName = trim((string) ($input['first_name'] ?? $target['first_name']));
        $lastName  = trim((string) ($input['last_name'] ?? $target['last_name']));
        $phone     = trim((string) ($input['phone'] ?? $target['phone']));
        $email     = trim((string) ($input['email'] ?? $target['email']));
        $info      = trim((string) ($input['info'] ?? ($target['info'] ?? '')));
        $role      = strtolower(trim((string) ($input['role'] ?? $target['role'])));
        $isActive  = array_key_exists('is_active', $input) ? (int) filter_var($input['is_active'], FILTER_VALIDATE_BOOLEAN) : (int) $target['is_active'];
        $password  = (string) ($input['password'] ?? '');

        if (mb_strlen($username) < 3 || mb_strlen($username) > 50 || !preg_match('/^[A-Za-z0-9._-]+$/', $username)) {
            jsonResponse(['success' => false, 'message' => 'Username must be 3-50 characters (letters, numbers, ., _, -).'], 422);
        }
        if ($firstName === '' || $lastName === '' || $phone === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            jsonResponse(['success' => false, 'message' => 'Enter valid name, phone, and email.'], 422);
        }
        if (!in_array($role, VALID_ROLES, true)) {
            jsonResponse(['success' => false, 'message' => 'Invalid role.'], 422);
        }
        if ($role === 'admin' && $currentRole !== 'admin') {
            jsonResponse(['success' => false, 'message' => 'Only an Administrator can assign the Administrator role.'], 403);
        }
        if ($id === $currentUid && $isActive === 0) {
            jsonResponse(['success' => false, 'message' => 'You cannot deactivate your own active account.'], 409);
        }

        // Prevent demoting or deactivating the last active admin
        if (strtolower((string) $target['role']) === 'admin' && ($role !== 'admin' || $isActive === 0)) {
            $admCount = (int) $pdo->query("SELECT COUNT(*) FROM users WHERE business_id = {$businessId} AND role = 'admin' AND is_active = 1")->fetchColumn();
            if ($admCount <= 1) {
                jsonResponse(['success' => false, 'message' => 'At least one active Administrator must remain.'], 409);
            }
        }

        if ($password !== '' && (strlen($password) < 8 || strlen($password) > 72)) {
            jsonResponse(['success' => false, 'message' => 'New password must be between 8 and 72 characters.'], 422);
        }

        try {
            if ($password !== '') {
                $stmt = $pdo->prepare(
                    'UPDATE users
                     SET username = ?, first_name = ?, last_name = ?, phone = ?, email = ?, info = ?, role = ?, is_active = ?, password_hash = ?
                     WHERE id = ? AND business_id = ?'
                );
                $stmt->execute([$username, $firstName, $lastName, $phone, $email, $info !== '' ? $info : null, $role, $isActive, password_hash($password, PASSWORD_DEFAULT), $id, $businessId]);
            } else {
                $stmt = $pdo->prepare(
                    'UPDATE users
                     SET username = ?, first_name = ?, last_name = ?, phone = ?, email = ?, info = ?, role = ?, is_active = ?
                     WHERE id = ? AND business_id = ?'
                );
                $stmt->execute([$username, $firstName, $lastName, $phone, $email, $info !== '' ? $info : null, $role, $isActive, $id, $businessId]);
            }
            jsonResponse(['success' => true, 'message' => 'Staff account updated.']);
        } catch (PDOException $e) {
            if ((int) $e->getCode() === 23000) {
                jsonResponse(['success' => false, 'message' => 'That username or email is already in use.'], 409);
            }
            throw $e;
        }
    }

    // ---------- TOGGLE STAFF ACTIVE STATUS ----------
    if ($action === 'toggle_user_status') {
        $id = (int) ($input['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid user ID is required.'], 422);
        }
        $chk = $pdo->prepare('SELECT id, role, is_active FROM users WHERE id = ? AND business_id = ? LIMIT 1');
        $chk->execute([$id, $businessId]);
        $target = $chk->fetch();
        if (!$target) {
            jsonResponse(['success' => false, 'message' => 'User not found.'], 404);
        }
        if (strtolower((string) $target['role']) === 'admin' && $currentRole !== 'admin') {
            jsonResponse(['success' => false, 'message' => 'Only an Administrator can change an Administrator status.'], 403);
        }
        $nextActive = array_key_exists('is_active', $input)
            ? (int) filter_var($input['is_active'], FILTER_VALIDATE_BOOLEAN)
            : ((int) $target['is_active'] === 1 ? 0 : 1);
        if ($id === $currentUid && $nextActive === 0) {
            jsonResponse(['success' => false, 'message' => 'You cannot deactivate your own active account.'], 409);
        }
        if (strtolower((string) $target['role']) === 'admin' && $nextActive === 0) {
            $admCount = (int) $pdo->query("SELECT COUNT(*) FROM users WHERE business_id = {$businessId} AND role = 'admin' AND is_active = 1")->fetchColumn();
            if ($admCount <= 1) {
                jsonResponse(['success' => false, 'message' => 'At least one active Administrator must remain.'], 409);
            }
        }
        $upd = $pdo->prepare('UPDATE users SET is_active = ? WHERE id = ? AND business_id = ?');
        $upd->execute([$nextActive, $id, $businessId]);
        jsonResponse([
            'success'   => true,
            'is_active' => (bool) $nextActive,
            'message'   => $nextActive ? 'Staff account activated.' : 'Staff account marked inactive.',
        ]);
    }

    // ---------- DELETE STAFF USER ----------
    if ($action === 'delete_user') {
        requireRole($session, ['admin']);
        $id    = (int) ($input['id'] ?? 0);
        $force = !empty($input['force']) && filter_var($input['force'], FILTER_VALIDATE_BOOLEAN);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid user ID is required.'], 422);
        }
        if ($id === $currentUid) {
            jsonResponse(['success' => false, 'message' => 'You cannot delete your own account.'], 409);
        }
        $chk = $pdo->prepare('SELECT id, role FROM users WHERE id = ? AND business_id = ? LIMIT 1');
        $chk->execute([$id, $businessId]);
        $target = $chk->fetch();
        if (!$target) {
            jsonResponse(['success' => false, 'message' => 'User not found.'], 404);
        }
        if (strtolower((string) $target['role']) === 'admin') {
            $admCount = (int) $pdo->query("SELECT COUNT(*) FROM users WHERE business_id = {$businessId} AND role = 'admin' AND is_active = 1")->fetchColumn();
            if ($admCount <= 1) {
                jsonResponse(['success' => false, 'message' => 'Cannot delete the last active Administrator.'], 409);
            }
        }

        try {
            $pdo->beginTransaction();
            if ($force) {
                $pdo->prepare('UPDATE orders SET cashier_id = ? WHERE cashier_id = ? AND business_id = ?')->execute([$currentUid, $id, $businessId]);
                $pdo->prepare('UPDATE order_payments SET processed_by = ? WHERE processed_by = ? AND business_id = ?')->execute([$currentUid, $id, $businessId]);
                $pdo->prepare('UPDATE refunds SET processed_by = ? WHERE processed_by = ? AND business_id = ?')->execute([$currentUid, $id, $businessId]);
            }
            $pdo->prepare('DELETE FROM users WHERE id = ? AND business_id = ?')->execute([$id, $businessId]);
            $pdo->commit();
            jsonResponse(['success' => true, 'message' => 'Staff account deleted.']);
        } catch (PDOException $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ((int) $e->getCode() === 23000) {
                jsonResponse([
                    'success' => false,
                    'message' => 'This user has recorded sales or refunds. Deactivate the account instead.',
                ], 409);
            }
            throw $e;
        }
    }
}

jsonResponse(['success' => false, 'message' => 'Unsupported action or request method.'], 400);
