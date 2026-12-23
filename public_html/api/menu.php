<?php
declare(strict_types=1);

/**
 * public_html/api/menu.php
 * Handles Menu Categories and Menu Items CRUD for the Restaurant POS.
 *
 * GET actions:
 *   - list (default): returns categories + items (supports category_id, search, only_available)
 *   - categories: returns categories with item counts
 *   - items: returns items
 *   - item&id=X: returns a single menu item
 *
 * POST actions (admin/manager for write operations):
 *   - create_category, update_category, delete_category
 *   - create_item, update_item, toggle_item, delete_item
 */

require __DIR__ . '/_bootstrap.php';

$session    = requireAuth($pdo);
$businessId = (int) $session['business']['id'];
$method     = getRequestMethod();
$input      = getRequestData();
$action     = getAction($input);

function fetchCategories(PDO $pdo, int $businessId, bool $onlyActive = false): array
{
    $sql = 'SELECT c.id, c.name, c.description, c.sort_order, c.is_active,
                   COUNT(i.id) AS item_count
            FROM menu_categories c
            LEFT JOIN menu_items i ON i.category_id = c.id AND i.business_id = c.business_id
            WHERE c.business_id = ?'
            . ($onlyActive ? ' AND c.is_active = 1' : '')
            . ' GROUP BY c.id
            ORDER BY c.sort_order ASC, c.name ASC';
    $stmt = $pdo->prepare($sql);
    $stmt->execute([$businessId]);
    $rows = $stmt->fetchAll();

    return array_map(static fn(array $r): array => [
        'id'          => (int) $r['id'],
        'name'        => (string) $r['name'],
        'description' => (string) ($r['description'] ?? ''),
        'sort_order'  => (int) $r['sort_order'],
        'is_active'   => (bool) $r['is_active'],
        'item_count'  => (int) $r['item_count'],
    ], $rows);
}

function fetchItems(PDO $pdo, int $businessId, array $filters = [], bool $includeCost = true): array
{
    $where  = ['i.business_id = ?'];
    $params = [$businessId];

    if (!empty($filters['category_id'])) {
        $where[]  = 'i.category_id = ?';
        $params[] = (int) $filters['category_id'];
    }
    if (!empty($filters['only_available'])) {
        $where[] = 'i.is_available = 1';
    }
    $search = trim((string) ($filters['search'] ?? ''));
    if ($search !== '') {
        $where[]  = '(i.name LIKE ? OR i.sku LIKE ? OR i.description LIKE ?)';
        $like     = '%' . $search . '%';
        $params[] = $like;
        $params[] = $like;
        $params[] = $like;
    }

    $sql = 'SELECT i.id, i.category_id, c.name AS category_name, i.name, i.sku,
                   i.description, i.price, i.cost_price, i.image_path,
                   i.is_available, i.is_taxable, i.sort_order
            FROM menu_items i
            LEFT JOIN menu_categories c ON c.id = i.category_id
            WHERE ' . implode(' AND ', $where) . '
            ORDER BY i.sort_order ASC, i.name ASC';
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();

    return array_map(static fn(array $r): array => [
        'id'            => (int) $r['id'],
        'category_id'   => $r['category_id'] !== null ? (int) $r['category_id'] : null,
        'category_name' => (string) ($r['category_name'] ?? 'Uncategorized'),
        'name'          => (string) $r['name'],
        'sku'           => (string) ($r['sku'] ?? ''),
        'description'   => (string) ($r['description'] ?? ''),
        'price'         => (float) $r['price'],
        'cost_price'    => $includeCost ? (float) $r['cost_price'] : 0.0,
        'image_path'    => $r['image_path'] !== null ? (string) $r['image_path'] : '',
        'is_available'  => (bool) $r['is_available'],
        'is_taxable'    => (bool) $r['is_taxable'],
        'sort_order'    => (int) $r['sort_order'],
    ], $rows);
}

$isManager = in_array(strtolower((string) $session['user']['role']), ['admin', 'manager'], true);

if ($method === 'GET') {
    if ($action === 'categories') {
        jsonResponse([
            'success'    => true,
            'categories' => fetchCategories($pdo, $businessId, !empty($_GET['only_active'])),
        ]);
    }

    if ($action === 'items') {
        jsonResponse([
            'success' => true,
            'items'   => fetchItems($pdo, $businessId, $_GET, $isManager),
        ]);
    }

    if ($action === 'item') {
        $id = (int) ($_GET['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid item ID is required.'], 422);
        }
        $stmt = $pdo->prepare(
            'SELECT i.*, c.name AS category_name
             FROM menu_items i
             LEFT JOIN menu_categories c ON c.id = i.category_id
             WHERE i.id = ? AND i.business_id = ?
             LIMIT 1'
        );
        $stmt->execute([$id, $businessId]);
        $r = $stmt->fetch();
        if (!$r) {
            jsonResponse(['success' => false, 'message' => 'Menu item not found.'], 404);
        }
        jsonResponse([
            'success' => true,
            'item'    => [
                'id'            => (int) $r['id'],
                'category_id'   => $r['category_id'] !== null ? (int) $r['category_id'] : null,
                'category_name' => (string) ($r['category_name'] ?? 'Uncategorized'),
                'name'          => (string) $r['name'],
                'sku'           => (string) ($r['sku'] ?? ''),
                'description'   => (string) ($r['description'] ?? ''),
                'price'         => (float) $r['price'],
                'cost_price'    => (float) $r['cost_price'],
                'image_path'    => (string) ($r['image_path'] ?? ''),
                'is_available'  => (bool) $r['is_available'],
                'is_taxable'    => (bool) $r['is_taxable'],
                'sort_order'    => (int) $r['sort_order'],
            ],
        ]);
    }

    // Default: list both categories and items
    jsonResponse([
        'success'    => true,
        'categories' => fetchCategories($pdo, $businessId, !empty($_GET['only_active'])),
        'items'      => fetchItems($pdo, $businessId, $_GET, $isManager),
    ]);
}

if ($method === 'POST') {
    requireRole($session, ['admin', 'manager']);

    // ---------- CATEGORIES ----------
    if ($action === 'create_category') {
        $name        = trim((string) ($input['name'] ?? ''));
        $description = trim((string) ($input['description'] ?? ''));
        $sortOrder   = (int) ($input['sort_order'] ?? 0);
        $isActive    = isset($input['is_active']) ? (int) (bool) $input['is_active'] : 1;

        if ($name === '' || mb_strlen($name) > 100) {
            jsonResponse(['success' => false, 'message' => 'Category name is required (up to 100 characters).'], 422);
        }

        try {
            $stmt = $pdo->prepare(
                'INSERT INTO menu_categories (business_id, name, description, sort_order, is_active)
                 VALUES (?, ?, ?, ?, ?)'
            );
            $stmt->execute([$businessId, $name, $description !== '' ? $description : null, $sortOrder, $isActive]);
            jsonResponse([
                'success' => true,
                'message' => 'Category created.',
                'id'      => (int) $pdo->lastInsertId(),
            ], 201);
        } catch (PDOException $e) {
            if ((int) $e->getCode() === 23000) {
                jsonResponse(['success' => false, 'message' => 'A category with that name already exists.'], 409);
            }
            throw $e;
        }
    }

    if ($action === 'update_category') {
        $id          = (int) ($input['id'] ?? 0);
        $name        = trim((string) ($input['name'] ?? ''));
        $description = trim((string) ($input['description'] ?? ''));
        $sortOrder   = (int) ($input['sort_order'] ?? 0);
        $isActive    = isset($input['is_active']) ? (int) (bool) $input['is_active'] : 1;

        if ($id <= 0 || $name === '' || mb_strlen($name) > 100) {
            jsonResponse(['success' => false, 'message' => 'Valid category ID and name are required.'], 422);
        }

        try {
            $stmt = $pdo->prepare(
                'UPDATE menu_categories
                 SET name = ?, description = ?, sort_order = ?, is_active = ?
                 WHERE id = ? AND business_id = ?'
            );
            $stmt->execute([$name, $description !== '' ? $description : null, $sortOrder, $isActive, $id, $businessId]);
            jsonResponse(['success' => true, 'message' => 'Category updated.']);
        } catch (PDOException $e) {
            if ((int) $e->getCode() === 23000) {
                jsonResponse(['success' => false, 'message' => 'Another category already has that name.'], 409);
            }
            throw $e;
        }
    }

    if ($action === 'delete_category') {
        $id = (int) ($input['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid category ID is required.'], 422);
        }
        $stmt = $pdo->prepare('DELETE FROM menu_categories WHERE id = ? AND business_id = ?');
        $stmt->execute([$id, $businessId]);
        jsonResponse(['success' => true, 'message' => 'Category deleted.']);
    }

    // ---------- MENU ITEMS ----------
    if ($action === 'create_item') {
        $name        = trim((string) ($input['name'] ?? ''));
        $categoryId  = !empty($input['category_id']) ? (int) $input['category_id'] : null;
        $sku         = trim((string) ($input['sku'] ?? ''));
        $description = trim((string) ($input['description'] ?? ''));
        $price       = isset($input['price']) ? (float) $input['price'] : -1;
        $costPrice   = isset($input['cost_price']) && $input['cost_price'] !== '' ? (float) $input['cost_price'] : 0.0;
        $isAvailable = isset($input['is_available']) ? (int) filter_var($input['is_available'], FILTER_VALIDATE_BOOLEAN) : 1;
        $isTaxable   = isset($input['is_taxable']) ? (int) filter_var($input['is_taxable'], FILTER_VALIDATE_BOOLEAN) : 1;
        $sortOrder   = (int) ($input['sort_order'] ?? 0);

        if ($name === '' || mb_strlen($name) > 150) {
            jsonResponse(['success' => false, 'message' => 'Item name is required (up to 150 characters).'], 422);
        }
        if ($price < 0 || $costPrice < 0) {
            jsonResponse(['success' => false, 'message' => 'Price and cost price must be zero or greater.'], 422);
        }

        if ($categoryId !== null) {
            $chk = $pdo->prepare('SELECT id FROM menu_categories WHERE id = ? AND business_id = ?');
            $chk->execute([$categoryId, $businessId]);
            if (!$chk->fetch()) {
                jsonResponse(['success' => false, 'message' => 'Selected category does not exist.'], 422);
            }
        }

        $imagePath = null;
        if (!empty($_FILES['image']) && ($_FILES['image']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
            $imagePath = saveUploadedImage($_FILES['image'], 'menu', 'item');
        }

        $stmt = $pdo->prepare(
            'INSERT INTO menu_items
             (business_id, category_id, name, sku, description, price, cost_price, image_path, is_available, is_taxable, sort_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([
            $businessId,
            $categoryId,
            $name,
            $sku !== '' ? $sku : null,
            $description !== '' ? $description : null,
            round($price, 2),
            round($costPrice, 2),
            $imagePath,
            $isAvailable,
            $isTaxable,
            $sortOrder,
        ]);

        jsonResponse([
            'success'    => true,
            'message'    => 'Menu item created.',
            'id'         => (int) $pdo->lastInsertId(),
            'image_path' => $imagePath ?? '',
        ], 201);
    }

    if ($action === 'update_item') {
        $id = (int) ($input['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid item ID is required.'], 422);
        }

        $existingStmt = $pdo->prepare('SELECT * FROM menu_items WHERE id = ? AND business_id = ? LIMIT 1');
        $existingStmt->execute([$id, $businessId]);
        $existing = $existingStmt->fetch();
        if (!$existing) {
            jsonResponse(['success' => false, 'message' => 'Menu item not found.'], 404);
        }

        $name        = trim((string) ($input['name'] ?? $existing['name']));
        $categoryId  = array_key_exists('category_id', $input)
            ? ($input['category_id'] !== '' && $input['category_id'] !== null ? (int) $input['category_id'] : null)
            : ($existing['category_id'] !== null ? (int) $existing['category_id'] : null);
        $sku         = trim((string) ($input['sku'] ?? ($existing['sku'] ?? '')));
        $description = trim((string) ($input['description'] ?? ($existing['description'] ?? '')));
        $price       = array_key_exists('price', $input) ? (float) $input['price'] : (float) $existing['price'];
        $costPrice   = array_key_exists('cost_price', $input) && $input['cost_price'] !== '' ? (float) $input['cost_price'] : (float) $existing['cost_price'];
        $isAvailable = array_key_exists('is_available', $input) ? (int) filter_var($input['is_available'], FILTER_VALIDATE_BOOLEAN) : (int) $existing['is_available'];
        $isTaxable   = array_key_exists('is_taxable', $input) ? (int) filter_var($input['is_taxable'], FILTER_VALIDATE_BOOLEAN) : (int) $existing['is_taxable'];
        $sortOrder   = array_key_exists('sort_order', $input) ? (int) $input['sort_order'] : (int) $existing['sort_order'];

        if ($name === '' || mb_strlen($name) > 150 || $price < 0 || $costPrice < 0) {
            jsonResponse(['success' => false, 'message' => 'Enter a valid item name and non-negative prices.'], 422);
        }

        if ($categoryId !== null) {
            $chk = $pdo->prepare('SELECT id FROM menu_categories WHERE id = ? AND business_id = ?');
            $chk->execute([$categoryId, $businessId]);
            if (!$chk->fetch()) {
                jsonResponse(['success' => false, 'message' => 'Selected category does not exist.'], 422);
            }
        }

        $imagePath = $existing['image_path'];
        if (!empty($_FILES['image']) && ($_FILES['image']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
            $newPath = saveUploadedImage($_FILES['image'], 'menu', 'item');
            deleteUploadedFile($imagePath);
            $imagePath = $newPath;
        } elseif (!empty($input['remove_image'])) {
            deleteUploadedFile($imagePath);
            $imagePath = null;
        }

        $stmt = $pdo->prepare(
            'UPDATE menu_items
             SET category_id = ?, name = ?, sku = ?, description = ?, price = ?, cost_price = ?,
                 image_path = ?, is_available = ?, is_taxable = ?, sort_order = ?
             WHERE id = ? AND business_id = ?'
        );
        $stmt->execute([
            $categoryId,
            $name,
            $sku !== '' ? $sku : null,
            $description !== '' ? $description : null,
            round($price, 2),
            round($costPrice, 2),
            $imagePath,
            $isAvailable,
            $isTaxable,
            $sortOrder,
            $id,
            $businessId,
        ]);

        jsonResponse([
            'success'    => true,
            'message'    => 'Menu item updated.',
            'image_path' => $imagePath ?? '',
        ]);
    }

    if ($action === 'toggle_item') {
        $id = (int) ($input['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid item ID is required.'], 422);
        }
        $stmt = $pdo->prepare(
            'UPDATE menu_items
             SET is_available = IF(is_available = 1, 0, 1)
             WHERE id = ? AND business_id = ?'
        );
        $stmt->execute([$id, $businessId]);
        jsonResponse(['success' => true, 'message' => 'Item availability toggled.']);
    }

    if ($action === 'delete_item') {
        $id = (int) ($input['id'] ?? 0);
        if ($id <= 0) {
            jsonResponse(['success' => false, 'message' => 'Valid item ID is required.'], 422);
        }
        $stmt = $pdo->prepare('SELECT image_path FROM menu_items WHERE id = ? AND business_id = ? LIMIT 1');
        $stmt->execute([$id, $businessId]);
        $row = $stmt->fetch();
        if (!$row) {
            jsonResponse(['success' => false, 'message' => 'Menu item not found.'], 404);
        }
        $del = $pdo->prepare('DELETE FROM menu_items WHERE id = ? AND business_id = ?');
        $del->execute([$id, $businessId]);
        deleteUploadedFile($row['image_path'] ?? null);
        jsonResponse(['success' => true, 'message' => 'Menu item deleted.']);
    }
}

jsonResponse(['success' => false, 'message' => 'Unsupported action or request method.'], 400);
