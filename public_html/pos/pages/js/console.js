/**
 * public_html/pos/pages/js/console.js
 * Restaurant POS Sales Console controller.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => window.PosNav.esc(s);
  const money = v => window.PosAuth.formatMoney(v);

  let session = null;
  let categories = [];
  let items = [];
  let tables = [];
  let openOrders = [];
  let activeCatId = 'all';

  // Active ticket state
  let editingOrderId = null;
  let editingRevision = null;
  let pendingCheckout = null;
  let paying = false;
  const pendingKey = () => 'pos.checkout.' + session.business.id + '.' + session.user.id;
  function savePending(payload) {
    pendingCheckout = payload;
    try {
      if (payload) sessionStorage.setItem(pendingKey(), JSON.stringify(payload));
      else sessionStorage.removeItem(pendingKey());
    } catch (_) { /* In-memory retries still work when storage is disabled. */ }
  }

  function lockPayment(locked) {
    for (const control of $('checkoutModal').querySelectorAll('input, button')) {
      if (control !== $('confirmPayBtn')) control.disabled = locked;
    }
    $('confirmPayBtn').textContent = paying ? 'Confirming…' : locked ? 'Retry same payment' : 'Confirm Payment';
  }
  let editingOrderNumber = '';
  let orderType = 'dine_in';
  let cart = []; // [{ menu_item_id, item_name, unit_price, quantity, is_taxable, notes }]
  let selectedPayMethod = 'CASH';

  function renderPayMethodButtons() {
    const methods = window.PosAuth.getPaymentMethods();
    if (!methods.includes(selectedPayMethod)) {
      selectedPayMethod = methods[0] || 'CASH';
    }
    const host = $('payMethods');
    host.innerHTML = methods.map(m => `
      <button type="button" data-method="${esc(m)}" class="${m === selectedPayMethod ? 'active' : ''}">${esc(m)}</button>
    `).join('');
    host.querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        selectedPayMethod = b.dataset.method;
        host.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
        if (!selectedPayMethod.toLowerCase().includes('cash')) {
          $('amountTendered').value = computeTotals().total.toFixed(2);
          updateChangeDisplay();
        }
      };
    });
  }

  function computeTotals() {
    return PosMoney.totals(cart, $('discountType').value,
      parseFloat($('discountValue').value) || 0, session?.settings || {});
  }

  function renderCategories() {
    const bar = $('catBar');
    const btns = [{ id: 'all', name: `All (${items.length})` }]
      .concat(categories.filter(c => c.is_active).map(c => ({ id: String(c.id), name: `${c.name} (${c.item_count})` })));

    bar.innerHTML = btns.map(c => `
      <button type="button" class="tab ${activeCatId === c.id ? 'active' : ''}" data-cat="${esc(c.id)}">
        ${esc(c.name)}
      </button>
    `).join('');

    bar.querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        activeCatId = b.dataset.cat;
        renderCategories();
        renderMenuGrid();
      };
    });
  }

  function renderMenuGrid() {
    const q = ($('menuSearch').value || '').trim().toLowerCase();
    const filtered = items.filter(it => {
      if (activeCatId !== 'all' && String(it.category_id) !== activeCatId) return false;
      if (q && !it.name.toLowerCase().includes(q) && !(it.sku || '').toLowerCase().includes(q)) return false;
      return true;
    });

    const grid = $('menuGrid');
    if (items.length === 0) {
      grid.innerHTML = `
        <div class="card empty-state" style="grid-column:1/-1">
          <strong>No menu items yet</strong>
          <p>Add categories and items in the Menu page to start selling.</p>
          <a href="menu.html" class="btn" style="margin-top:14px">Go to Menu Manager</a>
        </div>`;
      return;
    }
    if (filtered.length === 0) {
      grid.innerHTML = `<div class="card empty-state" style="grid-column:1/-1"><strong>No matching items</strong><p>Try another category or search term.</p></div>`;
      return;
    }

    grid.innerHTML = filtered.map(it => {
      const imgUrl = it.image_path ? window.PosAuth.assetUrl(it.image_path) : '';
      return `
        <button type="button" class="mcard ${it.is_available ? '' : 'soldout'}" data-id="${it.id}" ${it.is_available ? '' : 'disabled'}>
          <div>
            ${imgUrl ? `<img class="mcard-img" src="${esc(imgUrl)}" alt="" loading="lazy">` : ''}
            <div class="mcard-cat">${esc(it.category_name)}</div>
            <div class="mcard-name">${esc(it.name)}</div>
          </div>
          <div class="mcard-foot">
            <span class="mcard-price">${esc(money(it.price))}</span>
            ${it.is_available ? '' : '<span class="badge red">Sold out</span>'}
          </div>
        </button>`;
    }).join('');

    grid.querySelectorAll('.mcard:not(:disabled)').forEach(btn => {
      btn.onclick = () => addToCart(Number(btn.dataset.id));
    });
  }

  function addToCart(menuItemId) {
    const item = items.find(i => i.id === menuItemId);
    if (!item || !item.is_available) return;
    const existing = cart.find(c => c.menu_item_id === menuItemId && !c.notes);
    if (existing) {
      existing.quantity += 1;
    } else {
      cart.push({
        menu_item_id: item.id,
        item_name: item.name,
        unit_price: item.price,
        quantity: 1,
        is_taxable: item.is_taxable,
        notes: ''
      });
    }
    renderTicket();
  }

  function renderTablesSelect(selectedId = null) {
    const sel = $('tableSelect');
    const current = selectedId !== null ? String(selectedId) : sel.value;
    sel.innerHTML = '<option value="">No table</option>' + tables.map(t => {
      const label = `${t.table_number}${t.name ? ' - ' + t.name : ''} (${t.status})`;
      return `<option value="${t.id}">${esc(label)}</option>`;
    }).join('');
    if (current) sel.value = current;
  }

  function renderTicket() {
    $('ticketTitle').textContent = editingOrderId ? `Order ${editingOrderNumber}` : 'New Order';
    $('ticketSub').textContent = editingOrderId ? 'Editing open order' : (cart.length ? `${cart.reduce((a, b) => a + b.quantity, 0)} items` : 'Tap items to add');
    $('holdOrderBtn').textContent = editingOrderId ? 'Update Order' : 'Hold Order';
    $('tableSelect').hidden = orderType !== 'dine_in';

    const list = $('ticketItems');
    if (cart.length === 0) {
      list.innerHTML = `<div class="empty-state" style="padding:28px 10px"><strong>Cart is empty</strong><p>Select items from the menu to build an order.</p></div>`;
    } else {
      list.innerHTML = cart.map((line, idx) => `
        <div class="tline">
          <div class="tline-top">
            <div>
              <div class="tline-name">${esc(line.item_name)}</div>
              <div class="tline-sub num">${esc(money(line.unit_price))} each${line.notes ? ' &bull; ' + esc(line.notes) : ''}</div>
            </div>
            <strong class="num">${esc(money(line.unit_price * line.quantity))}</strong>
          </div>
          <div class="tline-ctrl">
            <div class="qty-box">
              <button type="button" data-act="dec" data-idx="${idx}" aria-label="Decrease">&minus;</button>
              <span>${line.quantity}</span>
              <button type="button" data-act="inc" data-idx="${idx}" aria-label="Increase">+</button>
            </div>
            <div style="display:flex;gap:10px;align-items:center">
              <button type="button" class="tline-note" data-act="note" data-idx="${idx}">${line.notes ? 'Edit note' : '+ Note'}</button>
              <button type="button" class="tline-del" data-act="del" data-idx="${idx}">Remove</button>
            </div>
          </div>
        </div>
      `).join('');

      list.querySelectorAll('button[data-act]').forEach(btn => {
        btn.onclick = async () => {
          const i = Number(btn.dataset.idx);
          const act = btn.dataset.act;
          if (act === 'inc') cart[i].quantity += 1;
          else if (act === 'dec') {
            cart[i].quantity -= 1;
            if (cart[i].quantity <= 0) cart.splice(i, 1);
          } else if (act === 'del') {
            cart.splice(i, 1);
          } else if (act === 'note') {
            const val = await window.PosNav.prompt('Item Note', 'e.g. No pepper, extra sauce', cart[i].notes || '');
            if (val !== null) cart[i].notes = val.trim();
          }
          renderTicket();
        };
      });
    }

    const t = computeTotals();
    const st = (session && session.settings) || {};
    $('sumSub').textContent = money(t.subtotal);
    $('rowDisc').hidden = t.discount <= 0;
    $('sumDisc').textContent = '-' + money(t.discount);
    $('rowTax').hidden = t.taxAmount <= 0;
    $('taxLabel').textContent = `${st.tax_name || 'VAT'} (${t.taxRate}%${st.tax_inclusive ? ' incl.' : ''})`;
    $('sumTax').textContent = money(t.taxAmount);
    $('rowSvc').hidden = t.serviceCharge <= 0;
    $('sumSvc').textContent = money(t.serviceCharge);
    $('sumTotal').textContent = money(t.total);

    // Mobile bar
    $('mobCount').textContent = String(cart.reduce((a, b) => a + b.quantity, 0));
    $('mobTotal').textContent = money(t.total);
    $('holdOrderBtn').disabled = cart.length === 0;
    $('payOrderBtn').disabled = cart.length === 0;
  }

  function resetTicket() {
    editingOrderId = null;
    editingRevision = null;
    editingOrderNumber = '';
    cart = [];
    orderType = 'dine_in';
    $('typeSwitch').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.type === 'dine_in'));
    $('tableSelect').value = '';
    $('customerName').value = '';
    $('orderNotes').value = '';
    $('discountType').value = 'none';
    $('discountValue').value = '';
    $('discountValue').disabled = true;
    renderTicket();
  }

  function buildOrderPayload() {
    return {
      order_type: orderType,
      table_id: orderType === 'dine_in' && $('tableSelect').value ? Number($('tableSelect').value) : null,
      customer_name: $('customerName').value.trim(),
      notes: $('orderNotes').value.trim(),
      discount_type: $('discountType').value,
      discount_value: parseFloat($('discountValue').value) || 0,
      items: cart.map(c => ({
        menu_item_id: c.menu_item_id,
        item_name: c.item_name,
        unit_price: c.unit_price,
        quantity: c.quantity,
        is_taxable: c.is_taxable,
        notes: c.notes
      }))
    };
  }

  async function saveOrderOnly() {
    if (!cart.length) return;
    $('holdOrderBtn').disabled = true;
    try {
      const payload = buildOrderPayload();
      if (editingOrderId) {
        payload.action = 'update';
        payload.id = editingOrderId;
        payload.revision = editingRevision;
      } else {
        payload.action = 'create';
      }
      const res = await window.PosAuth.api('orders.php', { method: 'POST', body: payload });
      window.PosNav.toast(res.message || 'Order saved.', 'ok');
      resetTicket();
      $('ticketPanel').classList.remove('mob-open');
      await refreshDynamic();
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    } finally {
      $('holdOrderBtn').disabled = cart.length === 0;
    }
  }

  function openCheckoutModal() {
    if (!cart.length) return;
    const t = computeTotals();
    const methods = window.PosAuth.getPaymentMethods();
    selectedPayMethod = methods[0] || 'CASH';
    renderPayMethodButtons();
    $('payTotalDisplay').textContent = money(t.total);
    $('amountTendered').value = t.total.toFixed(2);
    $('payReference').value = '';
    $('payError').hidden = true;

    // Quick tender amounts
    const candidates = [t.total];
    [500, 1000, 2000, 5000, 10000, 20000].forEach(step => {
      const rounded = Math.ceil(t.total / step) * step;
      if (rounded > t.total && !candidates.includes(rounded)) candidates.push(rounded);
    });
    $('quickCash').innerHTML = candidates.slice(0, 5).map((amt, i) => `
      <button type="button" data-amt="${amt}">${i === 0 ? 'Exact (' + esc(money(amt)) + ')' : esc(money(amt))}</button>
    `).join('');
    $('quickCash').querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        $('amountTendered').value = Number(b.dataset.amt).toFixed(2);
        updateChangeDisplay();
      };
    });

    updateChangeDisplay();
    $('checkoutModal').showModal();
  }

  function updateChangeDisplay() {
    const t = computeTotals();
    const tendered = parseFloat($('amountTendered').value) || 0;
    const change = Math.max(0, Math.round((tendered - t.total) * 100) / 100);
    $('changeDisplay').textContent = money(change);
  }

  function restorePending() {
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(pendingKey())); } catch (_) { return false; }
    if (!saved || !saved.checkout_key || !Array.isArray(saved.items)) return false;
    pendingCheckout = saved;
    cart = saved.items;
    editingOrderId = saved.id || null;
    editingRevision = saved.revision || null;
    orderType = saved.order_type;
    renderTablesSelect(saved.table_id);
    $('typeSwitch').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.type === orderType));
    $('customerName').value = saved.customer_name;
    $('orderNotes').value = saved.notes;
    $('discountType').value = saved.discount_type;
    $('discountValue').disabled = saved.discount_type === 'none';
    $('discountValue').value = saved.discount_value;
    renderTicket();
    openCheckoutModal();
    selectedPayMethod = saved.payment_method;
    renderPayMethodButtons();
    $('payTotalDisplay').textContent = money(saved.expected_total);
    $('amountTendered').value = saved.amount_tendered;
    $('payReference').value = saved.payment_reference;
    $('changeDisplay').textContent = money(saved.amount_tendered - saved.expected_total);
    $('payError').textContent = 'A payment was interrupted. Retry to finish it or recover the same receipt.';
    $('payError').hidden = false;
    lockPayment(true);
    return true;
  }

  async function confirmPayment() {
    if (paying) return;
    if (!pendingCheckout) {
      const t = computeTotals();
      const tendered = Number($('amountTendered').value);
      if (!Number.isFinite(tendered) || tendered < t.total || tendered <= 0) {
        $('payError').textContent = 'Enter a valid amount covering the order total.';
        $('payError').hidden = false;
        return;
      }
      const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
      savePending({
        ...buildOrderPayload(),
        ...(editingOrderId ? { action: 'checkout', id: editingOrderId, revision: editingRevision } : { action: 'create', pay_now: true }),
        payment_method: selectedPayMethod, amount_tendered: tendered, expected_total: t.total,
        payment_reference: $('payReference').value.trim(), checkout_key: key
      });
    }
    paying = true;
    $('payError').hidden = true;
    $('confirmPayBtn').disabled = true;
    lockPayment(true);
    let res;
    try {
      res = await window.PosAuth.api('orders.php', { method: 'POST', body: pendingCheckout });
    } catch (err) {
      // A lost response is ambiguous. Keep the exact payload until the server confirms the outcome.
      if (err.status >= 400 && err.status < 500 && err.status !== 401) {
        savePending(null);
      }
      $('payError').textContent = pendingCheckout
        ? 'Payment unconfirmed. Retry the same payment to recover its receipt. Do not collect again.'
        : err.message;
      $('payError').hidden = false;
      return;
    } finally {
      paying = false;
      $('confirmPayBtn').disabled = false;
      lockPayment(!!pendingCheckout);
    }

    savePending(null);
    lockPayment(false);
    $('checkoutModal').close();
    $('ticketPanel').classList.remove('mob-open');
    resetTicket();
    window.PosNav.toast(res.replayed ? 'Original receipt recovered.' : 'Payment completed!', 'ok');
    showReceipt(res.order, res.business || session.business, res.settings || session.settings);
    try { await refreshDynamic(); } catch (err) { window.PosNav.toast(err.message, 'error'); }
  }

  function showReceipt(order, business, settings) {
    $('receiptBody').innerHTML = window.PosNav.renderReceiptHtml(order, business, settings);
    $('receiptModal').showModal();
    if (settings && settings.auto_print_receipt) {
      setTimeout(() => window.PosNav.printReceipt(), 250);
    }
  }

  async function loadOrderIntoTicket(orderId) {
    try {
      const res = await window.PosAuth.api(`orders.php?action=detail&id=${orderId}`);
      const o = res.order;
      editingOrderId = o.id;
      editingRevision = o.revision;
      editingOrderNumber = o.order_number;
      orderType = o.order_type;
      $('typeSwitch').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.type === orderType));
      renderTablesSelect(o.table_id);
      $('customerName').value = o.customer_name || '';
      $('orderNotes').value = o.notes || '';
      $('discountType').value = o.discount_type || 'none';
      $('discountValue').disabled = $('discountType').value === 'none';
      $('discountValue').value = o.discount_value > 0 ? o.discount_value : '';
      cart = (o.items || []).map(it => ({
        menu_item_id: it.menu_item_id,
        item_name: it.item_name,
        unit_price: it.unit_price,
        quantity: it.quantity,
        is_taxable: it.is_taxable,
        notes: it.notes || ''
      }));
      renderTicket();
      $('openOrdersModal').close();
      $('ticketPanel').classList.add('mob-open');
      window.PosNav.toast(`Loaded ${o.order_number}`, 'info');
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  function renderOpenOrdersModal() {
    const body = $('openOrdersBody');
    if (openOrders.length === 0) {
      body.innerHTML = `<div class="empty-state"><strong>No open orders</strong><p>Held dine-in, takeaway, or delivery orders will appear here.</p></div>`;
      return;
    }

    const statusBadge = s => ({ open: 'blue', preparing: 'amber', ready: 'green', served: 'dark' }[s] || 'muted');
    const nextStatus = { open: 'preparing', preparing: 'ready', ready: 'served' };

    body.innerHTML = openOrders.map(o => `
      <div class="open-order-card">
        <div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <strong>${esc(o.order_number)}</strong>
            <span class="badge ${statusBadge(o.status)}">${esc(o.status)}</span>
            <span class="badge muted">${esc(o.order_type.replace('_', ' '))}${o.table_number ? ' &bull; ' + esc(o.table_number) : ''}</span>
          </div>
          <div style="font-size:.82rem;color:var(--ink-muted);margin-top:4px">
            ${o.customer_name ? esc(o.customer_name) + ' &bull; ' : ''}${o.item_count} items &bull; <strong style="color:var(--ink)" class="num">${esc(money(o.total_amount))}</strong>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${nextStatus[o.status] ? `<button type="button" class="btn sm alt" data-adv="${o.id}" data-next="${nextStatus[o.status]}">Mark ${nextStatus[o.status]}</button>` : ''}
          <button type="button" class="btn sm" data-load="${o.id}">Open / Pay</button>
          <button type="button" class="btn sm danger-outline" data-void="${o.id}">Cancel</button>
        </div>
      </div>
    `).join('');

    body.querySelectorAll('[data-load]').forEach(b => {
      b.onclick = () => loadOrderIntoTicket(Number(b.dataset.load));
    });
    body.querySelectorAll('[data-adv]').forEach(b => {
      b.onclick = async () => {
        try {
          await window.PosAuth.api('orders.php', { method: 'POST', body: { action: 'set_status', id: Number(b.dataset.adv), status: b.dataset.next, revision: openOrders.find(o => o.id === Number(b.dataset.adv)).revision } });
          await refreshDynamic();
          renderOpenOrdersModal();
        } catch (err) { window.PosNav.toast(err.message, 'error'); }
      };
    });
    body.querySelectorAll('[data-void]').forEach(b => {
      b.onclick = async () => {
        const ok = await window.PosNav.confirm('Cancel Order', 'Cancel this unpaid open order?', 'Cancel Order', true);
        if (!ok) return;
        try {
          await window.PosAuth.api('orders.php', { method: 'POST', body: { action: 'cancel', id: Number(b.dataset.void), revision: openOrders.find(o => o.id === Number(b.dataset.void)).revision } });
          if (editingOrderId === Number(b.dataset.void)) resetTicket();
          window.PosNav.toast('Order cancelled.', 'ok');
          await refreshDynamic();
          renderOpenOrdersModal();
        } catch (err) { window.PosNav.toast(err.message, 'error'); }
      };
    });
  }

  async function refreshDynamic() {
    const [tabRes, ordRes] = await Promise.all([
      window.PosAuth.api('tables.php'),
      window.PosAuth.api('orders.php?action=open')
    ]);
    tables = tabRes.tables || [];
    openOrders = ordRes.orders || [];
    $('openCount').textContent = String(openOrders.length);
    renderTablesSelect();
  }

  function initConsoleHeader(sess) {
    const { business, user } = sess;
    document.title = `${business.business_name} | Sales Console`;
    $('conBizName').textContent = business.business_name;
    $('conCashier').textContent = `${user.full_name || user.username} • ${user.role_label || window.PosAuth.formatRole(user.role)}`;

    const logoHost = $('conLogo');
    const initials = (business.business_name || 'POS').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || 'POS';
    if (business.logo_path) {
      const img = document.createElement('img');
      img.alt = business.business_name;
      img.src = window.PosAuth.assetUrl(business.logo_path);
      img.onerror = () => { logoHost.innerHTML = `<span class="con-logo-fb">${esc(initials)}</span>`; };
      logoHost.innerHTML = '';
      logoHost.appendChild(img);
    } else {
      logoHost.innerHTML = `<span class="con-logo-fb">${esc(initials)}</span>`;
    }

    const tick = () => {
      $('conClock').textContent = new Date().toLocaleTimeString('en-NG', {
        hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
      });
    };
    tick();
    setInterval(tick, 1000);

    $('closeConsoleBtn').onclick = () => {
      if (cart.length > 0 && !editingOrderId) {
        $('leaveConsoleModal').showModal();
      } else {
        window.location.href = 'dashboard.html';
      }
    };
    $('stayConsoleBtn').onclick = () => $('leaveConsoleModal').close();
    $('confirmLeaveBtn').onclick = () => { window.location.href = 'dashboard.html'; };

    if (window.PosKeyboard && window.PosKeyboard.syncToggles) {
      window.PosKeyboard.syncToggles();
    }
    document.body.classList.remove('auth-loading');
  }

  async function init() {
    session = await window.PosAuth.requireAuth();
    if (!session) return;
    if (!window.PosNav.requireRole(session, ['admin', 'manager', 'cashier', 'waiter'])) return;
    initConsoleHeader(session);

    // Bind events (debounced search for smooth performance on large menus)
    let searchTimer = null;
    $('menuSearch').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderMenuGrid, 110);
    });
    $('typeSwitch').querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        orderType = b.dataset.type;
        $('typeSwitch').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
        renderTicket();
      };
    });
    $('discountType').onchange = () => {
      const none = $('discountType').value === 'none';
      $('discountValue').disabled = none;
      if (none) $('discountValue').value = '';
      renderTicket();
    };
    $('discountValue').oninput = renderTicket;
    $('clearCartBtn').onclick = resetTicket;
    $('newOrderBtn').onclick = resetTicket;
    $('holdOrderBtn').onclick = saveOrderOnly;
    $('payOrderBtn').onclick = openCheckoutModal;
    $('openTicketMob').onclick = () => $('ticketPanel').classList.add('mob-open');
    $('closeTicketMob').onclick = () => $('ticketPanel').classList.remove('mob-open');

    $('amountTendered').oninput = updateChangeDisplay;
    $('checkoutModal').addEventListener('cancel', e => { if (pendingCheckout) e.preventDefault(); });
    $('closeCheckout').onclick = () => $('checkoutModal').close();
    $('cancelCheckout').onclick = () => $('checkoutModal').close();
    $('confirmPayBtn').onclick = confirmPayment;

    $('openOrdersBtn').onclick = async () => {
      await refreshDynamic();
      renderOpenOrdersModal();
      $('openOrdersModal').showModal();
    };
    $('closeOpenOrders').onclick = () => $('openOrdersModal').close();

    $('closeReceipt').onclick = () => $('receiptModal').close();
    $('newAfterReceipt').onclick = () => { $('receiptModal').close(); resetTicket(); };
    $('printReceiptBtn').onclick = () => window.PosNav.printReceipt();

    // Load initial data
    try {
      const [menuRes] = await Promise.all([
        window.PosAuth.api('menu.php?action=list'),
        refreshDynamic()
      ]);
      categories = menuRes.categories || [];
      items = menuRes.items || [];
      renderCategories();
      renderMenuGrid();
      renderTicket();

      if (restorePending()) return;

      // Check URL params (?order_id=X or ?table_id=Y)
      const params = new URLSearchParams(window.location.search);
      const qOrder = Number(params.get('order_id') || 0);
      const qTable = Number(params.get('table_id') || 0);
      if (qOrder > 0) {
        await loadOrderIntoTicket(qOrder);
      } else if (qTable > 0) {
        const matchTable = tables.find(t => t.id === qTable);
        if (matchTable && matchTable.open_order) {
          await loadOrderIntoTicket(matchTable.open_order.id);
        } else {
          orderType = 'dine_in';
          renderTablesSelect(qTable);
          renderTicket();
        }
      }
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  init();
})();
