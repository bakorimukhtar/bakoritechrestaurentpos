<?php
declare(strict_types=1);

/**
 * public_html/api/auth.php
 * Handles Restaurant POS bootstrap status, first-time business + admin registration,
 * user authentication, session verification, and logout.
 */

require __DIR__ . '/_bootstrap.php';

$method = getRequestMethod();
$input  = getRequestData();
$action = getAction($input);

// GET ?action=status -> public bootstrap info for login page
if ($method === 'GET' && ($action === 'status' || $action === '')) {
    $businessRow = fetchPrimaryBusiness($pdo);
    $session     = fetchActiveSession($pdo);
    $business    = $session['business'] ?? ($businessRow ? formatBusiness($businessRow) : null);

    jsonResponse([
        'success'        => true,
        'setup_complete' => $businessRow !== null,
        'authenticated'  => $session !== null,
        'business'       => $business,
        'user'           => $session['user'] ?? null,
        'settings'       => $business ? getBusinessSettings($pdo, (int) $business['id']) : null,
    ]);
}

// GET ?action=session -> authenticated check for protected POS pages
if ($method === 'GET' && $action === 'session') {
    $session = requireAuth($pdo);
    jsonResponse([
        'success'       => true,
        'authenticated' => true,
        'user'          => $session['user'],
        'business'      => $session['business'],
        'settings'      => getBusinessSettings($pdo, (int) $session['business']['id']),
    ]);
}

// POST action=setup -> register business + first administrator
if ($method === 'POST' && $action === 'setup') {
    if (fetchPrimaryBusiness($pdo) !== null) {
        jsonResponse([
            'success' => false,
            'message' => 'This POS is already registered. Please sign in.',
        ], 409);
    }

    $businessName  = trim((string) ($_POST['business_name'] ?? ''));
    $regNumber     = trim((string) ($_POST['reg_number'] ?? ''));
    $businessPhone = trim((string) ($_POST['business_phone'] ?? ''));
    $businessEmail = trim((string) ($_POST['business_email'] ?? ''));
    $address       = trim((string) ($_POST['address'] ?? ''));

    $username  = trim((string) ($_POST['username'] ?? ''));
    $firstName = trim((string) ($_POST['first_name'] ?? ''));
    $lastName  = trim((string) ($_POST['last_name'] ?? ''));
    $phone     = trim((string) ($_POST['phone'] ?? ''));
    $email     = trim((string) ($_POST['email'] ?? ''));
    $info      = trim((string) ($_POST['info'] ?? ''));
    $password  = (string) ($_POST['password'] ?? '');
    $verify    = (string) ($_POST['verify'] ?? '');

    if ($businessName === '' || mb_strlen($businessName) > 150) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid business name (up to 150 characters).'], 422);
    }
    if ($regNumber === '' || mb_strlen($regNumber) > 50) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid registered number.'], 422);
    }
    if ($businessPhone === '' || mb_strlen($businessPhone) > 30) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid business phone number.'], 422);
    }
    if ($businessEmail !== '' && !filter_var($businessEmail, FILTER_VALIDATE_EMAIL)) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid business email address.'], 422);
    }
    if ($address === '' || mb_strlen($address) > 300) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid business address.'], 422);
    }

    if (mb_strlen($username) < 3 || mb_strlen($username) > 50 || !preg_match('/^[A-Za-z0-9._-]+$/', $username)) {
        jsonResponse(['success' => false, 'message' => 'Username must be 3-50 characters (letters, numbers, ., _, -).'], 422);
    }
    if ($firstName === '' || mb_strlen($firstName) > 60) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid first name.'], 422);
    }
    if ($lastName === '' || mb_strlen($lastName) > 60) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid last name.'], 422);
    }
    if ($phone === '' || mb_strlen($phone) > 30) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid administrator phone number.'], 422);
    }
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || mb_strlen($email) > 150) {
        jsonResponse(['success' => false, 'message' => 'Enter a valid administrator email address.'], 422);
    }
    if (mb_strlen($info) > 500) {
        jsonResponse(['success' => false, 'message' => 'Additional info must be 500 characters or fewer.'], 422);
    }
    if (strlen($password) < 8 || strlen($password) > 72) {
        jsonResponse(['success' => false, 'message' => 'Password must be between 8 and 72 characters.'], 422);
    }
    if (!hash_equals($password, $verify)) {
        jsonResponse(['success' => false, 'message' => "The passwords don't match."], 422);
    }
    if (empty($_FILES['logo']) || !is_array($_FILES['logo'])) {
        jsonResponse(['success' => false, 'message' => 'Please upload a business logo image.'], 422);
    }

    $relPath = saveUploadedImage($_FILES['logo'], 'logos', 'logo');

    try {
        $pdo->beginTransaction();

        $bizStmt = $pdo->prepare(
            'INSERT INTO businesses (business_name, reg_number, phone, email, address, logo_path)
             VALUES (?, ?, ?, ?, ?, ?)'
        );
        $bizStmt->execute([
            $businessName,
            $regNumber,
            $businessPhone,
            $businessEmail !== '' ? $businessEmail : null,
            $address,
            $relPath,
        ]);
        $businessId = (int) $pdo->lastInsertId();

        $setStmt = $pdo->prepare('INSERT INTO pos_settings (business_id) VALUES (?)');
        $setStmt->execute([$businessId]);

        $userStmt = $pdo->prepare(
            'INSERT INTO users (business_id, username, first_name, last_name, phone, email, info, role, password_hash)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $userStmt->execute([
            $businessId,
            $username,
            $firstName,
            $lastName,
            $phone,
            $email,
            $info !== '' ? $info : null,
            'admin',
            password_hash($password, PASSWORD_DEFAULT),
        ]);

        $pdo->commit();

        jsonResponse([
            'success'  => true,
            'message'  => 'Setup complete. Sign in with your new account.',
            'business' => [
                'id'            => $businessId,
                'business_name' => $businessName,
                'reg_number'    => $regNumber,
                'phone'         => $businessPhone,
                'email'         => $businessEmail,
                'address'       => $address,
                'logo_path'     => $relPath,
            ],
        ], 201);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        deleteUploadedFile($relPath);
        error_log('POS Setup Error: ' . $e->getMessage());
        jsonResponse([
            'success' => false,
            'message' => 'Could not complete setup. Please check your details and try again.',
        ], 500);
    }
}

// POST action=login -> authenticate user
if ($method === 'POST' && $action === 'login') {
    $businessRow = fetchPrimaryBusiness($pdo);
    if ($businessRow === null) {
        jsonResponse([
            'success' => false,
            'message' => 'No account yet. Register your business first.',
        ], 400);
    }

    $username = trim((string) ($input['username'] ?? ''));
    $password = (string) ($input['password'] ?? '');

    if ($username === '' || $password === '') {
        jsonResponse([
            'success' => false,
            'message' => 'Enter both username and password.',
        ], 422);
    }

    $stmt = $pdo->prepare(
        'SELECT id, business_id, username, first_name, last_name, phone, email, info, role, password_hash, is_active, last_login_at
         FROM users
         WHERE username = ?
         LIMIT 1'
    );
    $stmt->execute([$username]);
    $userRow = $stmt->fetch();

    if (!$userRow || !(int) $userRow['is_active'] || !password_verify($password, (string) $userRow['password_hash'])) {
        jsonResponse([
            'success' => false,
            'message' => 'Wrong username or password.',
        ], 401);
    }

    session_regenerate_id(true);
    $_SESSION['pos_user_id']     = (int) $userRow['id'];
    $_SESSION['pos_business_id'] = (int) $userRow['business_id'];
    $_SESSION['pos_role']        = (string) $userRow['role'];

    $upd = $pdo->prepare('UPDATE users SET last_login_at = NOW() WHERE id = ?');
    $upd->execute([(int) $userRow['id']]);

    jsonResponse([
        'success'  => true,
        'message'  => 'Signed in.',
        'user'     => formatUser($userRow),
        'business' => formatBusiness($businessRow),
        'settings' => getBusinessSettings($pdo, (int) $businessRow['id']),
        'redirect' => 'pos/pages/dashboard.html',
    ]);
}

// POST action=logout -> end session
if ($method === 'POST' && $action === 'logout') {
    clearSession();
    jsonResponse([
        'success' => true,
        'message' => 'Signed out.',
    ]);
}

jsonResponse([
    'success' => false,
    'message' => 'Unsupported action or request method.',
], 400);
