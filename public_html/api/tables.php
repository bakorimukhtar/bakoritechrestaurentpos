<?php
declare(strict_types=1);

/**
 * public_html/api/tables.php
 * Handles Restaurant Dining Tables CRUD, status updates, and live open-order lookup.
 *
 * GET actions:
 *   - list (default): returns all active tables (optional section, status, include_inactive) + active order summary
 *
 * POST actions:
 *   - create (admin/manager)
 *   - update (admin/manager)
 *   - set_status (any authenticated staff)
 *   - delete (admin/manager)
 */

require __DIR__ . '/_bootstrap.php';

$session    = requireAuth($pdo);
$businessId = (int) $session['business']['id'];
$method     = getRequestMethod();
$input      = getRequestData();
$action     = getAction($input);

const VALID_TABLE_STATUSES = ['available', 'occupied', 'reserved', 'cleaning'];

if ($method === 'GET') {
    $where  = ['t.business_id = ?'];
    $params = [$businessId];

    if (empty($_GET['include_inactive'])) {
        $where[] = 't.is_active = 1';
    }
    $section = trim((string) ($_GET['section'] ?? ''));
    if ($section !== '') {
        $where[]  = 't.section = ?';
        $params[] = $section;
    }
    $status = trim((string) ($_GET['status'] ?? ''));
    if ($status !== '' && in_array($status, VALID_TABLE_STATUSES, true)) {
        $where[]  = 't.status = ?';
        $params[] = $status;
    }

    $sql = "SELECT t.id, t.table_number, t.name, t.section, t.capacity, t.status, t.is_active,
                   o.id AS open_order_id, o.order_number AS open_order_number,
                   o.total_amount AS open_order_total, o.status AS open_order_status,
                   o.opened_at AS open_order_time,
                   (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id AND oi.status <> 'cancelled') AS open_item_count
            FROM dining_tables t
            LEFT JOIN orders o
              ON o.id = (
                SELECT o2.id FROM orders o2
                WHERE o2.table_id = t.id
                  AND o2.business_id = t.business_id
                  AND o2.payment_status = 'unpaid'
                  AND o2.status NOT IN ('completed','cancelled','refunded')
                ORDER BY o2.id DESC
                LIMIT 1
              )
            WHERE " . implode(' AND ', $where) . '
            ORDER BY t.section ASC, LENGTH(t.table_number) ASC, t.table_number ASC';

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();

    $sections = [];
    $counts   = ['total' => 0, 'available' => 0, 'occupied' => 0, 'reserved' => 0, 'cleaning' => 0];
    $tables   = [];

    foreach ($rows as $r) {
        $sec = (string) $r['section'];
        if (!in_array($sec, $sections, true)) {
            $sections[] = $sec;
        }
        $st = (string) $r['status'];
        if ((int) $r['is_active'] === 1) {
            $counts['total']++;
            if (isset($counts[$st])) {
                $counts[$st]++;
            }
        }

        $tables[] = [
            'id'           => (int) $r['id'],
            'table_number' => (string) $r['table_number'],
            'name'         => (string) ($r['name'] ?? ''),
            'section'      => $sec,
            'capacity'     => (int) $r['capacity'],
            'status'       => $st,
            'is_active'    => (bool) $r['is_active'],
            'open_order'   => $r['open_order_id'] !== null ? [
                'id'           => (int) $r['open_order_id'],
                'order_number' => (string) $r['open_order_number'],
                'total_amount' => (float) $r['open_order_total'],
                'status'       => (string) $r['open_order_status'],
                'item_count'   => (int) $r['open_item_count'],
                'opened_at'    => (string) $r['open_order_time'],
            ] : null,
        ];
    }

    jsonResponse([
        'success'  => true,
        'summary'  => $counts,
        'sections' => $sections,
        'tables'   => $tables,
    ]);
}

if ($method === 'POST') {
    if ($action === 'set_status') {
        $id     = (int) ($input['id'] ?? 0);
        $status = strtolower(trim((string) ($input['status'] ?? '')));

        if ($id <= 0 || !in_array($status, VALID_TABLE_STATUSES, true)) {
            jsonResponse(['success' => false, 'message' => 'Valid table ID and status are required.'], 422);
        }

        $stmt = $pdo->prepare('UPDATE dining_tables SET status = ? WHERE id = ? AND business_id = ?');
        $stmt->execute([$status, $id, $businessId]);
        if ($stmt->rowCount() === 0) {
            $chk = $pdo->prepare('SELECT id FROM dining_tables WHERE id = ? AND business_id = ?');
            $chk->execute([$id, $businessId]);
            if (!$chk->fetch()) {
                jsonResponse(['success' => false, 'message' => 'Table not found.'], 404);
            }
        }
        jsonResponse(['success' => true, 'message' => 'Table status updated.']);
    }

    requireRole($session, ['admin', 'manager']);

    if ($action === 'create') {
        $tableNumber = trim((string) ($input['table_number'] ?? ''));
        $name        = trim((string) ($input['name'] ?? ''));
        $section     = trim((string) ($input['section'] ?? 'Main Hall')) ?: 'Main Hall';
        $capacity    = (int) ($input['capacity'] ?? 4);
        $status      = strtolower(trim((string) ($input['status'] ?? 'available')));

        if ($tableNumber === '' || mb_strlen($tableNumber) > 30) {
            jsonResponse(['success' => false, 'message' => 'Table number/code is required (up to 30 characters).'], 422);
        }
        if ($capacity < 1 || $capacity > 100) {
            jsonResponse(['success' => false, 'message' => 'Capacity must be between 1 and 100 seats.'], 422);
        }
        if (!in_array($status, VALID_TABLE_STATUSES, true)) {
            $status = 'available';
        }

        try {
            $stmt = $pdo->prepare(
                'INSERT INTO dining_tables (business_id, table_number, name, section, capacity, status)
                 VALUES (?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([$businessId, $tableNumber, $name !== '' ? $name : null, $section, $capacity, $status]);
            jsonResponse([
                'success' => true,
                'message' => 'Table created.',
                'id'      => (int) $pdo->lastInsertId(),
            ], 201);
        } catch (PDOException $e) {
            if ((int) $e->getCode() === 23000) {
                jsonResponse(['success' => false, 'message' => 'A table with that number already exists.'], 409);
            }
            throw $e;
        }
    }

    if ($action === 'update') {
        $id          = (int) ($input['id'] ?? 0);
        $tableNumber = trim((string) ($input['table_number'] ?? ''));
        $name        = trim((string) ($input['name'] ?? ''));
        $section     = trim((string) ($input['section'] ?? 'Main Hall')) ?: 'Main Hall';
        $capacity    = (int) ($input['capacity'] ?? 4);
        $status      = strtolower(trim((string) ($input['status'] ?? 'available')));
        $isActive    = array_key_exists('is_active', $input) ? (int) filter_var($input['is_active'], FILTER_VALIDATE_BOOLEAN) : 1;

        if ($id <= 0 || $tableNumber === '' || $capacity < 1 || $capacity > 100) {
            jsonResponse(['success' => false, 'message' => 'Enter valid table details.'], 422);
        }
        if (!in_array($status, VALID_TABLE_STATUSES, true)) {
            jsonResponse(['success' => false, 'message' => 'Invalid table status.'], 422);
        }

        try {
            $stmt = $pdo->prepare(
                'UPDATE dining_tables
                 SET table_number = ?, name = ?, section = ?, capacity = ?, status = ?, is_active = ?
                 WHERE id = ? AND business_id = ?'
            );
            $stmt->execute([$tableNumber, $name !== '' ? $name : null, $section, $capacity, $status, $isActive, $id, $businessId]);
            jsonResponse(['success' => true, 'message' => 'Table updated.']);
        } catch (PDOException $e) {
            if ((int) $e->getCode() === 23000) {
                jsonResponse(['success' => false, 'message' => 'Another table already uses that number.'], 409);
            }
            throw $e;
        }
    }

    if ($action === 'delete') {
        $id = (int) ($input['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid table ID is required.'], 422);
        }
        $openChk = $pdo->prepare(
            "SELECT id FROM orders WHERE table_id = ? AND business_id = ? AND payment_status = 'unpaid' AND status NOT IN ('completed','cancelled','refunded') LIMIT 1"
        );
        $openChk->execute([$id, $businessId]);
        if ($openChk->fetch()) {
            jsonResponse(['success' => false, 'message' => 'Cannot delete a table with an active unpaid order.'], 409);
        }

        $stmt = $pdo->prepare('DELETE FROM dining_tables WHERE id = ? AND business_id = ?');
        $stmt->execute([$id, $businessId]);
        jsonResponse(['success' => true, 'message' => 'Table deleted.']);
    }
}

jsonResponse(['success' => false, 'message' => 'Unsupported action or request method.'], 400);
