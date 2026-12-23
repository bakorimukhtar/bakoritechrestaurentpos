/**
 * public_html/pos/pages/js/menu.js
 * Restaurant POS Menu & Categories management controller.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => window.PosNav.esc(s);
  const money = v => window.PosAuth.formatMoney(v);

  let session = null;
  let isManager = false;
  let categories = [];
  let items = [];

  function populateCategorySelects() {
    const opts = categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    const curFilter = $('catFilter').value;
    $('catFilter').innerHTML = '<option value="">All categories</option>' + opts;
    $('catFilter').value = curFilter;
    $('itemCatSelect').innerHTML = '<option value="">Uncategorized</option>' + opts;
  }

  function renderItems() {
    const q = ($('searchInput').value || '').trim().toLowerCase();
    const catId = $('catFilter').value;
    const avail = $('availFilter').value;

    const filtered = items.filter(it => {
      if (catId && String(it.category_id) !== catId) return false;
      if (avail === '1' && !it.is_available) return false;
      if (avail === '0' && it.is_available) return false;
      if (q && !it.name.toLowerCase().includes(q) && !(it.sku || '').toLowerCase().includes(q) && !(it.description || '').toLowerCase().includes(q)) return false;
      return true;
    });

    $('itemCount').textContent = String(filtered.length);
    const wrap = $('menuTableWrap');

    if (items.length === 0) {
      wrap.innerHTML = `<div class="empty-state"><strong>No menu items yet</strong><p>${isManager ? 'Add categories and your first menu item to start taking orders.' : 'Menu items will appear here once added.'}</p></div>`;
      return;
    }
    if (filtered.length === 0) {
      wrap.innerHTML = `<div class="empty-state"><strong>No matching menu items</strong></div>`;
      return;
    }

    wrap.innerHTML = `
      <table class="pos-table">
        <thead>
          <tr>
            <th>Item</th>
            <th>Category</th>
            <th class="right">Price</th>
            <th class="right">Cost</th>
            <th>Status</th>
            ${isManager ? '<th class="right">Actions</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${filtered.map(it => {
            const img = it.image_path
              ? `<img class="item-thumb" src="${esc(window.PosAuth.assetUrl(it.image_path))}" alt="">`
              : `<div class="item-thumb">${esc(it.name.slice(0, 2).toUpperCase())}</div>`;
            return `
              <tr>
                <td>
                  <div class="item-cell">
                    ${img}
                    <div>
                      <strong>${esc(it.name)}</strong>
                      <div style="font-size:.76rem;color:var(--ink-muted)">${it.sku ? esc(it.sku) + ' • ' : ''}${it.is_taxable ? 'Taxable' : 'Tax-free'}</div>
                    </div>
                  </div>
                </td>
                <td>${esc(it.category_name)}</td>
                <td class="right num"><strong>${esc(money(it.price))}</strong></td>
                <td class="right num" style="color:var(--ink-muted)">${esc(money(it.cost_price))}</td>
                <td><span class="badge ${it.is_available ? 'green' : 'red'}">${it.is_available ? 'Available' : 'Sold Out'}</span></td>
                ${isManager ? `
                  <td class="right">
                    <div class="row-actions">
                      <button type="button" class="btn sm ghost" data-toggle="${it.id}">${it.is_available ? 'Mark Sold Out' : 'Mark Available'}</button>
                      <button type="button" class="btn sm alt" data-edit="${it.id}">Edit</button>
                    </div>
                  </td>` : ''}
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;

    wrap.querySelectorAll('[data-toggle]').forEach(b => {
      b.onclick = async () => {
        try {
          await window.PosAuth.api('menu.php', { method: 'POST', body: { action: 'toggle_item', id: Number(b.dataset.toggle) } });
          await loadMenu();
        } catch (err) { window.PosNav.toast(err.message, 'error'); }
      };
    });
    wrap.querySelectorAll('[data-edit]').forEach(b => {
      b.onclick = () => {
        const it = items.find(x => x.id === Number(b.dataset.edit));
        if (it) openItemModal(it);
      };
    });
  }

  function openItemModal(item = null) {
    const f = $('itemForm');
    f.reset();
    $('itemFormErr').hidden = true;
    f.id.value = item ? item.id : '';
    f.name.value = item ? item.name : '';
    f.category_id.value = item && item.category_id ? String(item.category_id) : '';
    f.sku.value = item ? item.sku : '';
    f.price.value = item ? item.price : '';
    f.cost_price.value = item ? item.cost_price : 0;
    f.description.value = item ? item.description : '';
    f.is_available.checked = item ? item.is_available : true;
    f.is_taxable.checked = item ? item.is_taxable : true;
    f.remove_image.checked = false;

    if (item && item.image_path) {
      $('imgPreview').src = window.PosAuth.assetUrl(item.image_path);
      $('imgPreviewWrap').hidden = false;
    } else {
      $('imgPreviewWrap').hidden = true;
    }

    $('itemModalTitle').textContent = item ? 'Edit Menu Item' : 'Add Menu Item';
    $('deleteItemBtn').hidden = !item;
    $('itemModal').showModal();
  }

  function renderCategoriesList() {
    const list = $('catsList');
    if (categories.length === 0) {
      list.innerHTML = `<div class="empty-state" style="padding:18px">No categories yet. Add one above.</div>`;
      return;
    }
    list.innerHTML = categories.map(c => `
      <div class="cat-item">
        <div>
          <strong>${esc(c.name)}</strong>
          <div style="font-size:.78rem;color:var(--ink-muted)">${c.item_count} item${c.item_count === 1 ? '' : 's'}${c.description ? ' • ' + esc(c.description) : ''}</div>
        </div>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn sm alt" data-cedit="${c.id}">Edit</button>
          <button type="button" class="btn sm danger-outline" data-cdel="${c.id}">Delete</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('[data-cedit]').forEach(b => {
      b.onclick = () => {
        const c = categories.find(x => x.id === Number(b.dataset.cedit));
        if (!c) return;
        const f = $('catForm');
        f.id.value = c.id;
        f.name.value = c.name;
        f.sort_order.value = c.sort_order;
        f.description.value = c.description;
        $('saveCatBtn').textContent = 'Update Category';
        $('resetCatBtn').hidden = false;
      };
    });
    list.querySelectorAll('[data-cdel]').forEach(b => {
      b.onclick = async () => {
        const ok = await window.PosNav.confirm('Delete Category', 'Delete this category? Items inside will become Uncategorized.', 'Delete', true);
        if (!ok) return;
        try {
          await window.PosAuth.api('menu.php', { method: 'POST', body: { action: 'delete_category', id: Number(b.dataset.cdel) } });
          window.PosNav.toast('Category deleted.', 'ok');
          await loadMenu();
          renderCategoriesList();
        } catch (err) { window.PosNav.toast(err.message, 'error'); }
      };
    });
  }

  function resetCatForm() {
    const f = $('catForm');
    f.reset();
    f.id.value = '';
    $('saveCatBtn').textContent = 'Add Category';
    $('resetCatBtn').hidden = true;
    $('catFormErr').hidden = true;
  }

  async function loadMenu() {
    try {
      const res = await window.PosAuth.api('menu.php?action=list');
      categories = res.categories || [];
      items = res.items || [];
      populateCategorySelects();
      renderItems();
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  async function init() {
    session = await window.PosAuth.requireAuth();
    if (!session) return;
    if (!window.PosNav.requireRole(session, ['admin', 'manager'])) return;
    window.PosNav.init(session, 'Menu');

    isManager = ['admin', 'manager'].includes(String(session.user.role).toLowerCase());
    if (isManager) $('mgrActions').hidden = false;

    let searchTimer = null;
    $('searchInput').oninput = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderItems, 110);
    };
    $('catFilter').onchange = renderItems;
    $('availFilter').onchange = renderItems;

    $('addItemBtn').onclick = () => openItemModal(null);
    $('closeItemModal').onclick = () => $('itemModal').close();
    $('cancelItemModal').onclick = () => $('itemModal').close();

    $('itemForm').onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      const id = Number(f.id.value || 0);
      $('saveItemBtn').disabled = true;
      $('itemFormErr').hidden = true;

      try {
        const fd = new FormData();
        fd.append('action', id ? 'update_item' : 'create_item');
        if (id) fd.append('id', String(id));
        fd.append('name', f.name.value.trim());
        fd.append('category_id', f.category_id.value);
        fd.append('sku', f.sku.value.trim());
        fd.append('price', f.price.value);
        fd.append('cost_price', f.cost_price.value || '0');
        fd.append('description', f.description.value.trim());
        fd.append('is_available', f.is_available.checked ? '1' : '0');
        fd.append('is_taxable', f.is_taxable.checked ? '1' : '0');
        if (f.remove_image.checked) fd.append('remove_image', '1');
        if (f.image.files[0]) fd.append('image', f.image.files[0]);

        await window.PosAuth.api('menu.php', { method: 'POST', body: fd });
        $('itemModal').close();
        window.PosNav.toast(id ? 'Menu item updated.' : 'Menu item added.', 'ok');
        await loadMenu();
      } catch (err) {
        $('itemFormErr').textContent = err.message;
        $('itemFormErr').hidden = false;
      } finally {
        $('saveItemBtn').disabled = false;
      }
    };

    $('deleteItemBtn').onclick = async () => {
      const id = Number($('itemForm').id.value || 0);
      if (!id) return;
      const ok = await window.PosNav.confirm('Delete Menu Item', 'Delete this menu item permanently?', 'Delete', true);
      if (!ok) return;
      try {
        await window.PosAuth.api('menu.php', { method: 'POST', body: { action: 'delete_item', id } });
        $('itemModal').close();
        window.PosNav.toast('Menu item deleted.', 'ok');
        await loadMenu();
      } catch (err) {
        $('itemFormErr').textContent = err.message;
        $('itemFormErr').hidden = false;
      }
    };

    $('manageCatsBtn').onclick = () => {
      resetCatForm();
      renderCategoriesList();
      $('catsModal').showModal();
    };
    $('closeCatsModal').onclick = () => $('catsModal').close();
    $('resetCatBtn').onclick = resetCatForm;

    $('catForm').onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      const id = Number(f.id.value || 0);
      $('saveCatBtn').disabled = true;
      $('catFormErr').hidden = true;
      try {
        await window.PosAuth.api('menu.php', {
          method: 'POST',
          body: {
            action: id ? 'update_category' : 'create_category',
            id,
            name: f.name.value.trim(),
            sort_order: Number(f.sort_order.value || 0),
            description: f.description.value.trim()
          }
        });
        window.PosNav.toast(id ? 'Category updated.' : 'Category created.', 'ok');
        resetCatForm();
        await loadMenu();
        renderCategoriesList();
      } catch (err) {
        $('catFormErr').textContent = err.message;
        $('catFormErr').hidden = false;
      } finally {
        $('saveCatBtn').disabled = false;
      }
    };

    await loadMenu();
  }

  init();
})();
