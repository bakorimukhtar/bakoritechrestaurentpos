'use strict';

const { getDb } = require('../db');
const h = require('../helpers');

function fetchCategories(businessId, onlyActive = false) {
  const rows = getDb().prepare(
    `SELECT c.id, c.name, c.description, c.sort_order, c.is_active,
            COUNT(i.id) AS item_count
     FROM menu_categories c
     LEFT JOIN menu_items i ON i.category_id = c.id AND i.business_id = c.business_id
     WHERE c.business_id = ? ${onlyActive ? 'AND c.is_active = 1' : ''}
     GROUP BY c.id
     ORDER BY c.sort_order ASC, c.name COLLATE NOCASE ASC`
  ).all(businessId);

  return rows.map(r => ({
    id: Number(r.id),
    name: String(r.name),
    description: String(r.description || ''),
    sort_order: Number(r.sort_order),
    is_active: Boolean(r.is_active),
    item_count: Number(r.item_count),
  }));
}

function fetchItems(businessId, filters = {}, includeCost = true) {
  const where = ['i.business_id = ?'];
  const params = [businessId];

  if (filters.category_id) {
    where.push('i.category_id = ?');
    params.push(Number(filters.category_id));
  }
  if (filters.only_available) {
    where.push('i.is_available = 1');
  }
  const search = String(filters.search || '').trim();
  if (search) {
    where.push('(i.name LIKE ? OR i.sku LIKE ? OR i.description LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like);
  }

  const rows = getDb().prepare(
    `SELECT i.id, i.category_id, c.name AS category_name, i.name, i.sku,
            i.description, i.price, i.cost_price, i.image_path,
            i.is_available, i.is_taxable, i.sort_order
     FROM menu_items i
     LEFT JOIN menu_categories c ON c.id = i.category_id
     WHERE ${where.join(' AND ')}
     ORDER BY i.sort_order ASC, i.name COLLATE NOCASE ASC`
  ).all(...params);

  return rows.map(r => ({
    id: Number(r.id),
    category_id: r.category_id != null ? Number(r.category_id) : null,
    category_name: String(r.category_name || 'Uncategorized'),
    name: String(r.name),
    sku: String(r.sku || ''),
    description: String(r.description || ''),
    price: Number(r.price),
    cost_price: includeCost ? Number(r.cost_price) : 0,
    image_path: String(r.image_path || ''),
    is_available: Boolean(r.is_available),
    is_taxable: Boolean(r.is_taxable),
    sort_order: Number(r.sort_order),
  }));
}

function handleMenu(req, res, method, query, fields, files) {
  const session = h.requireAuth(req);
  const businessId = session.business.id;
  const action = String(fields.action || query.action || '').trim().toLowerCase();
  const db = getDb();

  const isManager = ['admin', 'manager'].includes(String(session.user.role || '').toLowerCase());

  if (method === 'GET') {
    if (action === 'categories') {
      return h.sendJson(res, { success: true, categories: fetchCategories(businessId, Boolean(query.only_active)) });
    }
    if (action === 'items') {
      return h.sendJson(res, { success: true, items: fetchItems(businessId, query, isManager) });
    }
    if (action === 'item') {
      const id = Number(query.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid item ID is required.');
      const r = db.prepare(
        'SELECT i.*, c.name AS category_name FROM menu_items i LEFT JOIN menu_categories c ON c.id = i.category_id WHERE i.id = ? AND i.business_id = ? LIMIT 1'
      ).get(id, businessId);
      if (!r) throw new h.ApiError(404, 'Menu item not found.');
      return h.sendJson(res, {
        success: true,
        item: {
          id: Number(r.id),
          category_id: r.category_id != null ? Number(r.category_id) : null,
          category_name: String(r.category_name || 'Uncategorized'),
          name: String(r.name),
          sku: String(r.sku || ''),
          description: String(r.description || ''),
          price: Number(r.price),
          cost_price: Number(r.cost_price),
          image_path: String(r.image_path || ''),
          is_available: Boolean(r.is_available),
          is_taxable: Boolean(r.is_taxable),
          sort_order: Number(r.sort_order),
        },
      });
    }

    return h.sendJson(res, {
      success: true,
      categories: fetchCategories(businessId, Boolean(query.only_active)),
      items: fetchItems(businessId, query, isManager),
    });
  }

  if (method === 'POST') {
    h.requireRole(session, ['admin', 'manager']);

    if (action === 'create_category') {
      const name = String(fields.name || '').trim();
      const description = String(fields.description || '').trim();
      const sortOrder = Number(fields.sort_order || 0);
      const isActive = fields.is_active !== undefined ? (h.toBool(fields.is_active) ? 1 : 0) : 1;
      if (!name || name.length > 100) throw new h.ApiError(422, 'Category name is required (up to 100 characters).');
      try {
        const out = db.prepare(
          'INSERT INTO menu_categories (business_id, name, description, sort_order, is_active) VALUES (?, ?, ?, ?, ?)'
        ).run(businessId, name, description || null, sortOrder, isActive);
        return h.sendJson(res, { success: true, message: 'Category created.', id: Number(out.lastInsertRowid) }, 201);
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new h.ApiError(409, 'A category with that name already exists.');
        throw err;
      }
    }

    if (action === 'update_category') {
      const id = Number(fields.id || 0);
      const name = String(fields.name || '').trim();
      const description = String(fields.description || '').trim();
      const sortOrder = Number(fields.sort_order || 0);
      const isActive = fields.is_active !== undefined ? (h.toBool(fields.is_active) ? 1 : 0) : 1;
      if (id <= 0 || !name || name.length > 100) throw new h.ApiError(422, 'Valid category ID and name are required.');
      try {
        db.prepare(
          'UPDATE menu_categories SET name = ?, description = ?, sort_order = ?, is_active = ?, updated_at = ? WHERE id = ? AND business_id = ?'
        ).run(name, description || null, sortOrder, isActive, h.localTimestamp(), id, businessId);
        return h.sendJson(res, { success: true, message: 'Category updated.' });
      } catch (err) {
        if (String(err.message).includes('UNIQUE')) throw new h.ApiError(409, 'Another category already has that name.');
        throw err;
      }
    }

    if (action === 'delete_category') {
      const id = Number(fields.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid category ID is required.');
      db.prepare('DELETE FROM menu_categories WHERE id = ? AND business_id = ?').run(id, businessId);
      return h.sendJson(res, { success: true, message: 'Category deleted.' });
    }

    if (action === 'create_item') {
      const name = String(fields.name || '').trim();
      const categoryId = fields.category_id ? Number(fields.category_id) : null;
      const sku = String(fields.sku || '').trim();
      const description = String(fields.description || '').trim();
      const price = fields.price !== undefined && fields.price !== '' ? Number(fields.price) : -1;
      const costPrice = fields.cost_price !== undefined && fields.cost_price !== '' ? Number(fields.cost_price) : 0;
      const isAvailable = h.toBool(fields.is_available, true) ? 1 : 0;
      const isTaxable = h.toBool(fields.is_taxable, true) ? 1 : 0;
      const sortOrder = Number(fields.sort_order || 0);

      if (!name || name.length > 150) throw new h.ApiError(422, 'Item name is required (up to 150 characters).');
      if (isNaN(price) || price < 0 || isNaN(costPrice) || costPrice < 0) throw new h.ApiError(422, 'Price and cost price must be zero or greater.');

      if (categoryId !== null) {
        const chk = db.prepare('SELECT id FROM menu_categories WHERE id = ? AND business_id = ?').get(categoryId, businessId);
        if (!chk) throw new h.ApiError(422, 'Selected category does not exist.');
      }

      const imagePath = files.image ? h.saveUploadedImage(files.image, 'menu', 'item') : null;
      const out = db.prepare(
        `INSERT INTO menu_items
         (business_id, category_id, name, sku, description, price, cost_price, image_path, is_available, is_taxable, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(businessId, categoryId, name, sku || null, description || null, h.round2(price), h.round2(costPrice), imagePath, isAvailable, isTaxable, sortOrder);

      return h.sendJson(res, {
        success: true,
        message: 'Menu item created.',
        id: Number(out.lastInsertRowid),
        image_path: imagePath || '',
      }, 201);
    }

    if (action === 'update_item') {
      const id = Number(fields.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid item ID is required.');
      const existing = db.prepare('SELECT * FROM menu_items WHERE id = ? AND business_id = ? LIMIT 1').get(id, businessId);
      if (!existing) throw new h.ApiError(404, 'Menu item not found.');

      const name = String(fields.name !== undefined ? fields.name : existing.name).trim();
      const categoryId = fields.category_id !== undefined
        ? (fields.category_id !== '' && fields.category_id !== null ? Number(fields.category_id) : null)
        : (existing.category_id != null ? Number(existing.category_id) : null);
      const sku = String(fields.sku !== undefined ? fields.sku : (existing.sku || '')).trim();
      const description = String(fields.description !== undefined ? fields.description : (existing.description || '')).trim();
      const price = fields.price !== undefined ? Number(fields.price) : Number(existing.price);
      const costPrice = fields.cost_price !== undefined && fields.cost_price !== '' ? Number(fields.cost_price) : Number(existing.cost_price);
      const isAvailable = fields.is_available !== undefined ? (h.toBool(fields.is_available) ? 1 : 0) : Number(existing.is_available);
      const isTaxable = fields.is_taxable !== undefined ? (h.toBool(fields.is_taxable) ? 1 : 0) : Number(existing.is_taxable);
      const sortOrder = fields.sort_order !== undefined ? Number(fields.sort_order) : Number(existing.sort_order);

      if (!name || name.length > 150 || isNaN(price) || price < 0 || isNaN(costPrice) || costPrice < 0) {
        throw new h.ApiError(422, 'Enter a valid item name and non-negative prices.');
      }

      let imagePath = existing.image_path;
      if (files.image) {
        const nextImg = h.saveUploadedImage(files.image, 'menu', 'item');
        h.deleteUploadedFile(imagePath);
        imagePath = nextImg;
      } else if (h.toBool(fields.remove_image, false)) {
        h.deleteUploadedFile(imagePath);
        imagePath = null;
      }

      db.prepare(
        `UPDATE menu_items
         SET category_id = ?, name = ?, sku = ?, description = ?, price = ?, cost_price = ?,
             image_path = ?, is_available = ?, is_taxable = ?, sort_order = ?, updated_at = ?
         WHERE id = ? AND business_id = ?`
      ).run(categoryId, name, sku || null, description || null, h.round2(price), h.round2(costPrice), imagePath, isAvailable, isTaxable, sortOrder, h.localTimestamp(), id, businessId);

      return h.sendJson(res, { success: true, message: 'Menu item updated.', image_path: imagePath || '' });
    }

    if (action === 'toggle_item') {
      const id = Number(fields.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid item ID is required.');
      db.prepare('UPDATE menu_items SET is_available = CASE WHEN is_available = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ? AND business_id = ?')
        .run(h.localTimestamp(), id, businessId);
      return h.sendJson(res, { success: true, message: 'Item availability toggled.' });
    }

    if (action === 'delete_item') {
      const id = Number(fields.id || 0);
      if (id <= 0) throw new h.ApiError(422, 'Valid item ID is required.');
      const row = db.prepare('SELECT image_path FROM menu_items WHERE id = ? AND business_id = ? LIMIT 1').get(id, businessId);
      if (!row) throw new h.ApiError(404, 'Menu item not found.');
      db.prepare('DELETE FROM menu_items WHERE id = ? AND business_id = ?').run(id, businessId);
      h.deleteUploadedFile(row.image_path);
      return h.sendJson(res, { success: true, message: 'Menu item deleted.' });
    }
  }

  throw new h.ApiError(400, 'Unsupported action or request method.');
}

module.exports = handleMenu;
