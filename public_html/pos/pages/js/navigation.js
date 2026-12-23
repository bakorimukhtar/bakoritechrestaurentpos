/**
 * public_html/pos/pages/js/navigation.js
 * Shared Bakori Tech header, navigation bar, mobile drawer, sign-out modal,
 * toast notifications, and receipt rendering helper for all Restaurant POS pages.
 */
window.PosNav = (() => {
  const NAV_ITEMS = [
    { href: 'dashboard.html',    label: 'Dashboard',    roles: null, icon: 'M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z' },
    { href: 'console.html',      label: 'Sales Console',roles: ['admin', 'manager', 'cashier', 'waiter'], icon: 'M3 4h2l2.5 11h11L21 7H6M9 20h.01M17 20h.01' },
    { href: 'tables.html',       label: 'Tables',       roles: null, icon: 'M3 9h18M5 9l-1 11M19 9l1 11M7 4h10l4 5H3z' },
    { href: 'menu.html',         label: 'Menu',         roles: ['admin', 'manager'], icon: 'M12 6c-2-2-5-2-9-1v14c4-1 7-1 9 1 2-2 5-2 9-1V5c-4-1-7-1-9 1zM12 6v14' },
    { href: 'transactions.html', label: 'Transactions', roles: ['admin', 'manager', 'cashier'], icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6' },
    { href: 'refunds.html',      label: 'Refunds',      roles: ['admin', 'manager'], icon: 'M9 7L4 12l5 5M4 12h10a6 6 0 016 6' },
    { href: 'reports.html',      label: 'Reports',      roles: ['admin', 'manager'], icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
    { href: 'settings.html',     label: 'Settings',     roles: null, icon: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4' }
  ];

  function canRole(role, allowed) {
    if (!allowed || !allowed.length) return true;
    return allowed.includes(String(role || '').toLowerCase());
  }

  function requireRole(session, allowed) {
    const role = String(session && session.user && session.user.role || '').toLowerCase();
    if (!canRole(role, allowed)) {
      window.location.replace('dashboard.html');
      return false;
    }
    return true;
  }

  /**
   * Non-blocking Bakori Tech confirmation modal (replaces native window.confirm
   * which causes focus freeze bugs in Electron on Windows).
   */
  function confirmDialog(title, message, okLabel = 'Confirm', danger = false) {
    return new Promise(resolve => {
      let dlg = document.getElementById('posConfirmModal');
      if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'posConfirmModal';
        dlg.className = 'pos-modal sm';
        dlg.innerHTML = `
          <div class="modal-head"><h3 id="posCfgTitle"></h3></div>
          <div class="modal-body"><p id="posCfgMsg" style="line-height:1.45"></p></div>
          <div class="modal-foot">
            <button type="button" class="btn alt" id="posCfgCancel">Cancel</button>
            <button type="button" class="btn" id="posCfgOk">Confirm</button>
          </div>`;
        document.body.appendChild(dlg);
      }
      document.getElementById('posCfgTitle').textContent = title;
      document.getElementById('posCfgMsg').textContent = message;
      const okBtn = document.getElementById('posCfgOk');
      const cancelBtn = document.getElementById('posCfgCancel');
      okBtn.textContent = okLabel;
      okBtn.className = 'btn' + (danger ? ' danger' : '');

      const cleanup = val => {
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        dlg.oncancel = null;
        if (dlg.open) dlg.close();
        resolve(val);
      };
      okBtn.onclick = () => cleanup(true);
      cancelBtn.onclick = () => cleanup(false);
      dlg.oncancel = e => { e.preventDefault(); cleanup(false); };
      dlg.showModal();
    });
  }

  /**
   * Non-blocking Bakori Tech text input modal (replaces native window.prompt).
   */
  function promptDialog(title, placeholder = '', defaultVal = '') {
    return new Promise(resolve => {
      let dlg = document.getElementById('posPromptModal');
      if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'posPromptModal';
        dlg.className = 'pos-modal sm';
        dlg.innerHTML = `
          <div class="modal-head"><h3 id="posPrmTitle"></h3></div>
          <form id="posPrmForm">
            <div class="modal-body">
              <input type="text" id="posPrmInput" maxlength="300">
            </div>
            <div class="modal-foot">
              <button type="button" class="btn alt" id="posPrmCancel">Cancel</button>
              <button type="submit" class="btn">Save</button>
            </div>
          </form>`;
        document.body.appendChild(dlg);
      }
      document.getElementById('posPrmTitle').textContent = title;
      const inp = document.getElementById('posPrmInput');
      const form = document.getElementById('posPrmForm');
      const cancelBtn = document.getElementById('posPrmCancel');
      inp.placeholder = placeholder;
      inp.value = defaultVal || '';

      const cleanup = val => {
        form.onsubmit = null;
        cancelBtn.onclick = null;
        dlg.oncancel = null;
        if (dlg.open) dlg.close();
        resolve(val);
      };
      form.onsubmit = e => { e.preventDefault(); cleanup(inp.value); };
      cancelBtn.onclick = () => cleanup(null);
      dlg.oncancel = e => { e.preventDefault(); cleanup(null); };
      dlg.showModal();
      setTimeout(() => inp.focus(), 30);
    });
  }

  let clockTimer = null;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function initials(name) {
    return String(name || 'POS')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(s => s[0] || '')
      .join('')
      .toUpperCase() || 'POS';
  }

  function toast(message, type = 'info') {
    let stack = document.getElementById('posToastStack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'posToastStack';
      stack.className = 'pos-toast-stack';
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = `pos-toast ${type}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function updateBranding(business) {
    if (!business) return;
    const bizEl = document.getElementById('phBizName');
    const logoBox = document.getElementById('phLogoBox');
    if (bizEl) bizEl.textContent = business.business_name;
    if (logoBox) {
      if (business.logo_path) {
        const img = document.createElement('img');
        img.alt = business.business_name;
        img.src = window.PosAuth.assetUrl(business.logo_path);
        img.onerror = () => {
          logoBox.innerHTML = `<span class="ph-logo-fallback">${esc(initials(business.business_name))}</span>`;
        };
        logoBox.innerHTML = '';
        logoBox.appendChild(img);
      } else {
        logoBox.innerHTML = `<span class="ph-logo-fallback">${esc(initials(business.business_name))}</span>`;
      }
    }
  }

  function init(session, pageTitle) {
    const { user, business } = session;
    const currentFile = (window.location.pathname.split('/').pop() || 'dashboard.html').toLowerCase();

    document.title = `${business.business_name} | ${pageTitle}`;

    const userRole = String(user.role || '').toLowerCase();
    const visibleItems = NAV_ITEMS.filter(item => canRole(userRole, item.roles));
    const navLinksHtml = visibleItems.map(item => `
      <a href="${item.href}" class="${currentFile === item.href ? 'active' : ''}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${item.icon}"/></svg>
        <span>${esc(item.label)}</span>
      </a>
    `).join('');

    const headerHost = document.getElementById('posHeader');
    if (headerHost) {
      headerHost.className = 'pos-header';
      headerHost.innerHTML = `
        <div class="pos-header-top">
          <div class="ph-left">
            <button type="button" class="ph-menu-btn" id="phMenuBtn" aria-label="Open menu">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
            </button>
            <a href="dashboard.html" class="ph-brand" title="Back to Dashboard">
              <div class="ph-logo-box" id="phLogoBox"></div>
              <div class="ph-titles">
                <span class="ph-biz" id="phBizName"></span>
                <span class="ph-page">${esc(pageTitle)}</span>
              </div>
            </a>
          </div>
          <div class="ph-right">
            <button type="button" class="ph-kbd-btn" data-osk-toggle title="Toggle touchscreen keyboard"></button>
            <div class="ph-clock" id="phClock"></div>
            <div class="ph-user">
              <b>${esc(user.full_name || user.username)}</b>
              <span>${esc(user.role_label || window.PosAuth.formatRole(user.role))}</span>
            </div>
            <button type="button" class="ph-out-btn" id="phSignOutBtn">Sign out</button>
          </div>
        </div>
        <nav class="pos-nav" aria-label="POS Navigation">${navLinksHtml}</nav>
      `;
    }

    // Mobile drawer + Sign out dialog
    if (!document.getElementById('posDrawer')) {
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="pos-drawer-backdrop" id="posDrawerBackdrop"></div>
        <aside class="pos-drawer" id="posDrawer" aria-label="Mobile navigation">
          <div class="pos-drawer-head">
            <strong>${esc(business.business_name)}</strong>
            <button type="button" class="pos-drawer-close" id="posDrawerClose" aria-label="Close menu">&times;</button>
          </div>
          <nav class="pos-drawer-links">${navLinksHtml}</nav>
          <div class="pos-drawer-foot">
            <div class="pos-drawer-user">
              <b>${esc(user.full_name || user.username)}</b>
              <span>${esc(user.role_label || window.PosAuth.formatRole(user.role))}</span>
            </div>
            <button type="button" class="btn alt block" id="drawerSignOutBtn">Sign out</button>
          </div>
        </aside>
        <dialog class="pos-modal sm" id="posSignOutDialog">
          <div class="modal-head"><h3>Sign out of the POS?</h3></div>
          <div class="modal-body"><p>You will need to sign in again to continue using the POS.</p></div>
          <div class="modal-foot">
            <button type="button" class="btn alt" id="posStayBtn">Stay signed in</button>
            <button type="button" class="btn" id="posLeaveBtn">Sign out</button>
          </div>
        </dialog>
      `;
      document.body.appendChild(wrap);
    }

    // Footer
    if (!document.querySelector('.pos-footer')) {
      const f = document.createElement('footer');
      f.className = 'pos-footer';
      f.textContent = 'Powered by Bakori Tech Ltd';
      document.body.appendChild(f);
    }

    updateBranding(business);

    // Live clock
    const tick = () => {
      const el = document.getElementById('phClock');
      if (el) {
        el.textContent = new Date().toLocaleTimeString('en-NG', {
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
        });
      }
    };
    tick();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(tick, 1000);

    // Drawer events
    const drawer = document.getElementById('posDrawer');
    const backdrop = document.getElementById('posDrawerBackdrop');
    const closeDrawer = () => {
      drawer && drawer.classList.remove('open');
      backdrop && backdrop.classList.remove('open');
    };
    const openDrawer = () => {
      drawer && drawer.classList.add('open');
      backdrop && backdrop.classList.add('open');
    };
    document.getElementById('phMenuBtn')?.addEventListener('click', openDrawer);
    document.getElementById('posDrawerClose')?.addEventListener('click', closeDrawer);
    backdrop?.addEventListener('click', closeDrawer);

    // Sign out events
    const dialog = document.getElementById('posSignOutDialog');
    const openSignOut = () => { closeDrawer(); dialog && dialog.showModal(); };
    document.getElementById('phSignOutBtn')?.addEventListener('click', openSignOut);
    document.getElementById('drawerSignOutBtn')?.addEventListener('click', openSignOut);
    document.getElementById('posStayBtn')?.addEventListener('click', () => dialog && dialog.close());
    document.getElementById('posLeaveBtn')?.addEventListener('click', async e => {
      e.currentTarget.disabled = true;
      await window.PosAuth.logout();
    });

    if (window.PosKeyboard && window.PosKeyboard.syncToggles) {
      window.PosKeyboard.syncToggles();
    }
    document.body.classList.remove('auth-loading');
  }

  function renderReceiptHtml(order, business, settings) {
    const st = settings || {};
    const titles = Object.assign({
      receipt_title: 'Receipt',
      receipt_label: 'Receipt #',
      order_label: 'Order #',
      cashier_label: 'Cashier',
      customer_label: 'Customer',
      date_label: 'Date',
      subtotal_label: 'Subtotal',
      discount_label: 'Discount',
      service_label: 'Service Charge',
      total_label: 'TOTAL',
      paid_label: 'Paid',
      change_label: 'Change'
    }, st.receipt_titles || {});

    const fontMap = { small: '.74rem', normal: '.84rem', large: '1rem' };
    const noteAlign = st.receipt_note_align || 'left';
    const noteSize  = fontMap[st.receipt_note_size || 'normal'] || '.84rem';
    const footAlign = st.receipt_foot_align || 'center';
    const footSize  = fontMap[st.receipt_foot_size || 'normal'] || '.84rem';
    const paperMax  = st.paper_width === '58mm' ? '260px' : '340px';

    const money = v => window.PosAuth.formatMoney(v, st.currency_symbol);
    const logoUrl = business && business.logo_path ? window.PosAuth.assetUrl(business.logo_path) : '';
    const itemsHtml = (order.items || []).map(it => `
      <div class="receipt-row">
        <span>${it.quantity}x ${esc(it.item_name)}</span>
        <span class="num">${esc(money(it.line_total))}</span>
      </div>
      ${it.notes ? `<div style="font-size:.74rem;color:#555;padding-left:10px">Note: ${esc(it.notes)}</div>` : ''}
    `).join('');

    const paymentsHtml = (order.payments || []).map(p => `
      <div class="receipt-row">
        <span>${esc(titles.paid_label)} (${esc(String(p.method).toUpperCase())})</span>
        <span class="num">${esc(money(p.amount))}</span>
      </div>
    `).join('');

    return `
      <div class="receipt-paper" style="max-width:${paperMax}">
        <div class="receipt-center">
          ${logoUrl ? `<img class="receipt-logo" src="${esc(logoUrl)}" alt="">` : ''}
          <strong style="font-size:1.05rem">${esc(business.business_name)}</strong>
          <div style="font-size:.78rem;color:#444">${esc(business.address)}</div>
          <div style="font-size:.78rem;color:#444">Tel: ${esc(business.phone)}${business.reg_number ? ' &bull; ' + esc(business.reg_number) : ''}</div>
          ${st.receipt_header ? `<div style="margin-top:6px;font-weight:600">${esc(st.receipt_header)}</div>` : ''}
          <div style="margin-top:8px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;font-size:.92rem">${esc(titles.receipt_title)}</div>
        </div>
        <hr class="receipt-hr">
        <div class="receipt-row"><span>${esc(titles.receipt_label)}:</span><strong class="num">${esc(order.receipt_number || order.order_number)}</strong></div>
        <div class="receipt-row"><span>${esc(titles.order_label)}:</span><span class="num">${esc(order.order_number)}</span></div>
        <div class="receipt-row"><span>Type:</span><span>${esc(order.order_type.replace('_', ' ').toUpperCase())}${order.table_number ? ' (Table ' + esc(order.table_number) + ')' : ''}</span></div>
        ${order.customer_name ? `<div class="receipt-row"><span>${esc(titles.customer_label)}:</span><span>${esc(order.customer_name)}</span></div>` : ''}
        <div class="receipt-row"><span>${esc(titles.cashier_label)}:</span><span>${esc(order.cashier_name)}</span></div>
        <div class="receipt-row"><span>${esc(titles.date_label)}:</span><span class="num">${esc(order.paid_at || order.opened_at)}</span></div>
        <hr class="receipt-hr">
        ${itemsHtml}
        <hr class="receipt-hr">
        <div class="receipt-row"><span>${esc(titles.subtotal_label)}</span><span class="num">${esc(money(order.subtotal))}</span></div>
        ${order.discount_amount > 0 ? `<div class="receipt-row"><span>${esc(titles.discount_label)}</span><span class="num">-${esc(money(order.discount_amount))}</span></div>` : ''}
        ${order.tax_amount > 0 ? `<div class="receipt-row"><span>${esc(st.tax_name || 'Tax')} (${order.tax_rate}%)</span><span class="num">${esc(money(order.tax_amount))}</span></div>` : ''}
        ${order.service_charge > 0 ? `<div class="receipt-row"><span>${esc(titles.service_label)}</span><span class="num">${esc(money(order.service_charge))}</span></div>` : ''}
        <div class="receipt-row bold" style="margin-top:6px"><span>${esc(titles.total_label)}</span><span class="num">${esc(money(order.total_amount))}</span></div>
        <hr class="receipt-hr">
        ${paymentsHtml}
        ${order.change_amount > 0 ? `<div class="receipt-row"><span>${esc(titles.change_label)}</span><span class="num">${esc(money(order.change_amount))}</span></div>` : ''}
        ${order.refunded_amount > 0 ? `<div class="receipt-row" style="color:#c5362b;font-weight:700"><span>Refunded</span><span class="num">-${esc(money(order.refunded_amount))}</span></div>` : ''}
        ${st.receipt_note_comment ? `
          <hr class="receipt-hr">
          <div style="text-align:${esc(noteAlign)};font-size:${esc(noteSize)};font-weight:700;white-space:pre-line">${esc(st.receipt_note_comment)}</div>
        ` : ''}
        <hr class="receipt-hr">
        <div style="text-align:${esc(footAlign)};font-size:${esc(footSize)};white-space:pre-line">${esc(st.receipt_footer || 'Thank you for dining with us!')}</div>
        <div class="receipt-center" style="color:#666;font-size:.72rem;margin-top:8px">Powered by Bakori Tech Ltd</div>
      </div>
    `;
  }

  async function printReceipt(customHtml) {
    if (window.PosDesktop && typeof window.PosDesktop.printReceipt === 'function') {
      const openPaper = document.querySelector('dialog[open] .receipt-paper') || document.querySelector('.receipt-paper');
      const html = customHtml || (openPaper ? openPaper.outerHTML : '');
      const st = (window.PosAuth && window.PosAuth.getSettings && window.PosAuth.getSettings()) || {};
      if (html) {
        const res = await window.PosDesktop.printReceipt({
          html,
          printerName: st.printer_name || '',
          paperWidth: st.paper_width || '80mm',
        });
        if (res && res.success) {
          toast(st.printer_name ? `Receipt sent to ${st.printer_name}` : 'Receipt printed.', 'ok');
        } else if (res && res.error && res.error !== 'cancelled') {
          toast('Print error: ' + res.error, 'error');
        }
        return;
      }
    }

    document.body.classList.add('printing-receipt');
    window.print();
    setTimeout(() => document.body.classList.remove('printing-receipt'), 500);
  }

  return { init, esc, toast, updateBranding, renderReceiptHtml, printReceipt, confirm: confirmDialog, prompt: promptDialog, requireRole, canRole };
})();
