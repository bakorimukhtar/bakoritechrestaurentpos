/**
 * public_html/pos/pages/js/settings.js
 * Restaurant POS Settings (Business, Taxes/Printers, Staff, Password) controller.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => window.PosNav.esc(s);

  let session = null;
  let isAdmin = false;
  let isManager = false;
  let usersList = [];
  let currentBusiness = null;
  let receiptTitles = {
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
  };

  function switchTab(name) {
    $('settingsTabs').querySelectorAll('button').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === name);
    });
    ['business', 'pos', 'users', 'password'].forEach(p => {
      const el = $('pane-' + p);
      if (el) el.hidden = p !== name;
    });
  }

  function showInline(id, text, ok = false) {
    const el = $(id);
    el.textContent = text;
    el.className = 'alert ' + (ok ? 'ok' : 'error');
    el.hidden = !text;
  }

  function populateBusiness(b) {
    currentBusiness = b;
    const f = $('bizForm');
    f.business_name.value = b.business_name || '';
    f.reg_number.value = b.reg_number || '';
    f.phone.value = b.phone || '';
    f.email.value = b.email || '';
    f.address.value = b.address || '';
    if (b.logo_path) {
      $('bizLogoPreview').src = window.PosAuth.assetUrl(b.logo_path);
    }
  }

  function parseMethodsCsv(csv) {
    const seen = new Set();
    return String(csv || '')
      .split(',')
      .map(s => s.trim())
      .filter(s => {
        if (!s) return false;
        const k = s.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
  }

  function renderMethodsPreview() {
    const list = parseMethodsCsv($('paymentMethodsInput').value);
    const box = $('paymentMethodsPreview');
    box.innerHTML = list.length
      ? list.map(m => `<span class="badge dark">${esc(m)}</span>`).join('')
      : '<span class="badge red">Enter at least one payment method</span>';
  }

  function syncTitleField() {
    const key = $('receiptTitleKey').value;
    $('receiptTitleVal').value = receiptTitles[key] || '';
  }

  function collectDraftPosSettings() {
    const f = $('posForm');
    const methods = parseMethodsCsv(f.payment_methods.value);
    return {
      currency_symbol: f.currency_symbol.value.trim() || '\u20A6',
      currency_code: f.currency_code.value.trim() || 'NGN',
      tax_name: f.tax_name.value.trim() || 'VAT',
      tax_rate: Number(f.tax_rate.value || 0),
      service_charge_rate: Number(f.service_charge_rate.value || 0),
      tax_inclusive: f.tax_inclusive.checked,
      printer_name: f.printer_name.value.trim(),
      paper_width: f.paper_width.value,
      receipt_header: f.receipt_header.value.trim(),
      receipt_titles: { ...receiptTitles },
      receipt_note_comment: f.receipt_note_comment.value.trim(),
      receipt_note_align: f.receipt_note_align.value,
      receipt_note_size: f.receipt_note_size.value,
      receipt_footer: f.receipt_footer.value.trim(),
      receipt_foot_align: f.receipt_foot_align.value,
      receipt_foot_size: f.receipt_foot_size.value,
      auto_print_receipt: f.auto_print_receipt.checked,
      kitchen_printer_enabled: f.kitchen_printer_enabled.checked,
      payment_methods: methods.join(','),
      payment_methods_list: methods.length ? methods : ['CASH', 'POS', 'TRANSFER']
    };
  }

  function populatePos(s) {
    const f = $('posForm');
    f.currency_symbol.value = s.currency_symbol || '\u20A6';
    f.currency_code.value = s.currency_code || 'NGN';
    f.tax_name.value = s.tax_name || 'VAT';
    f.tax_rate.value = s.tax_rate ?? 7.5;
    f.service_charge_rate.value = s.service_charge_rate ?? 0;
    f.tax_inclusive.checked = Boolean(s.tax_inclusive);
    f.printer_name.value = s.printer_name || '';
    f.paper_width.value = s.paper_width || '80mm';
    f.receipt_header.value = s.receipt_header || '';
    f.receipt_note_comment.value = s.receipt_note_comment || '';
    f.receipt_note_align.value = s.receipt_note_align || 'left';
    f.receipt_note_size.value = s.receipt_note_size || 'normal';
    f.receipt_footer.value = s.receipt_footer || '';
    f.receipt_foot_align.value = s.receipt_foot_align || 'center';
    f.receipt_foot_size.value = s.receipt_foot_size || 'normal';
    f.auto_print_receipt.checked = Boolean(s.auto_print_receipt);
    f.kitchen_printer_enabled.checked = Boolean(s.kitchen_printer_enabled);
    f.payment_methods.value = s.payment_methods || 'CASH,POS,TRANSFER';
    receiptTitles = Object.assign({}, receiptTitles, s.receipt_titles || {});
    syncTitleField();
    renderMethodsPreview();
  }

  function renderUsers() {
    const wrap = $('usersTableWrap');
    if (usersList.length === 0) {
      wrap.innerHTML = `<div class="empty-state">No staff accounts found.</div>`;
      return;
    }
    wrap.innerHTML = `
      <table class="pos-table">
        <thead>
          <tr>
            <th>Staff Member</th>
            <th>Username</th>
            <th>Role</th>
            <th>Contact</th>
            <th>Status</th>
            <th class="right">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${usersList.map(u => `
            <tr>
              <td>
                <strong>${esc(u.full_name)}</strong>
                ${u.id === session.user.id ? '<span class="badge dark" style="margin-left:6px">You</span>' : ''}
              </td>
              <td class="num">${esc(u.username)}</td>
              <td><span class="badge blue">${esc(u.role_label)}</span></td>
              <td style="font-size:.82rem">${esc(u.phone)}<div style="color:var(--ink-muted)">${esc(u.email)}</div></td>
              <td><span class="badge ${u.is_active ? 'green' : 'red'}">${u.is_active ? 'Active' : 'Inactive'}</span></td>
              <td class="right">
                ${(isAdmin || u.role !== 'admin') ? `
                  <div class="row-actions">
                    ${u.id !== session.user.id ? `<button type="button" class="btn sm ghost" data-utoggle="${u.id}">${u.is_active ? 'Deactivate' : 'Activate'}</button>` : ''}
                    <button type="button" class="btn sm alt" data-uedit="${u.id}">Edit</button>
                    ${(isAdmin && u.id !== session.user.id) ? `<button type="button" class="btn sm danger-outline" data-udel="${u.id}">Delete</button>` : ''}
                  </div>` : '<span style="color:var(--ink-muted);font-size:.78rem">Protected</span>'}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    wrap.querySelectorAll('[data-uedit]').forEach(b => {
      b.onclick = () => {
        const u = usersList.find(x => x.id === Number(b.dataset.uedit));
        if (u) openUserModal(u);
      };
    });

    wrap.querySelectorAll('[data-utoggle]').forEach(b => {
      b.onclick = async () => {
        const u = usersList.find(x => x.id === Number(b.dataset.utoggle));
        if (!u) return;
        const nextActive = !u.is_active;
        const ok = await window.PosNav.confirm(
          nextActive ? 'Activate Staff Account' : 'Deactivate Staff Account',
          nextActive
            ? `Allow ${u.full_name} (@${u.username}) to sign in again?`
            : `Mark ${u.full_name} (@${u.username}) as inactive? They will immediately be blocked from signing in while preserving their sales history.`,
          nextActive ? 'Activate' : 'Deactivate',
          !nextActive
        );
        if (!ok) return;
        try {
          await window.PosAuth.api('settings.php', {
            method: 'POST',
            body: { action: 'toggle_user_status', id: u.id, is_active: nextActive }
          });
          window.PosNav.toast(nextActive ? 'Staff account activated.' : 'Staff account marked inactive.', 'ok');
          await loadAll();
        } catch (err) {
          window.PosNav.toast(err.message, 'error');
        }
      };
    });

    wrap.querySelectorAll('[data-udel]').forEach(b => {
      b.onclick = async () => {
        const u = usersList.find(x => x.id === Number(b.dataset.udel));
        if (!u) return;
        await handleDeleteUser(u);
      };
    });
  }

  async function handleDeleteUser(u, fromModal = false) {
    const ok = await window.PosNav.confirm(
      'Delete Staff Account',
      `Permanently delete ${u.full_name} (@${u.username})? If they have past sales or refunds, their history will be reassigned to your Admin account.`,
      'Delete Permanently',
      true
    );
    if (!ok) return;
    try {
      await window.PosAuth.api('settings.php', {
        method: 'POST',
        body: { action: 'delete_user', id: u.id, force: true }
      });
      if (fromModal) $('userModal').close();
      window.PosNav.toast('Staff account deleted.', 'ok');
      await loadAll();
    } catch (err) {
      if (fromModal) {
        $('userFormErr').textContent = err.message;
        $('userFormErr').hidden = false;
      } else {
        window.PosNav.toast(err.message, 'error');
      }
    }
  }

  function openUserModal(user = null) {
    const f = $('userForm');
    f.reset();
    $('userFormErr').hidden = true;
    f.id.value = user ? user.id : '';
    f.username.value = user ? user.username : '';
    f.username.disabled = false;
    f.first_name.value = user ? user.first_name : '';
    f.last_name.value = user ? user.last_name : '';
    f.phone.value = user ? user.phone : '';
    f.email.value = user ? user.email : '';
    f.info.value = user ? user.info : '';
    f.role.value = user ? user.role : 'cashier';
    f.is_active.checked = user ? user.is_active : true;
    f.password.required = !user;

    // Managers cannot assign Administrator role
    const adminOpt = $('userRoleSelect').querySelector('option[value="admin"]');
    if (adminOpt) adminOpt.hidden = !isAdmin;

    $('userPassLabel').textContent = user ? 'New Password (leave blank to keep current)' : 'Password (8+ characters)';
    $('userActiveWrap').hidden = !user;
    $('deleteUserBtn').hidden = !user || !isAdmin || user.id === session.user.id;
    $('userModalTitle').textContent = user ? `Edit ${user.full_name}` : 'Add Staff Member';
    $('userModal').showModal();
  }

  async function loadAll() {
    const res = await window.PosAuth.api('settings.php');
    populateBusiness(res.business);
    populatePos(res.settings);
    usersList = res.users || [];
    renderUsers();
  }

  async function init() {
    session = await window.PosAuth.requireAuth();
    if (!session) return;
    window.PosNav.init(session, 'Settings');

    const role = String(session.user.role).toLowerCase();
    isAdmin = role === 'admin';
    isManager = role === 'admin' || role === 'manager';

    if (!isManager) {
      $('tabBiz').hidden = true;
      $('tabPos').hidden = true;
      $('tabUsers').hidden = true;
      switchTab('password');
    }

    $('settingsTabs').querySelectorAll('button').forEach(b => {
      b.onclick = () => switchTab(b.dataset.tab);
    });

    // Business logo live preview
    $('bizForm').logo.onchange = e => {
      const file = e.target.files[0];
      if (file) $('bizLogoPreview').src = URL.createObjectURL(file);
    };

    $('bizForm').onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      $('saveBizBtn').disabled = true;
      showInline('bizMsg', '');
      try {
        const fd = new FormData();
        fd.append('action', 'update_business');
        fd.append('business_name', f.business_name.value.trim());
        fd.append('reg_number', f.reg_number.value.trim());
        fd.append('phone', f.phone.value.trim());
        fd.append('email', f.email.value.trim());
        fd.append('address', f.address.value.trim());
        if (f.logo.files[0]) fd.append('logo', f.logo.files[0]);

        const res = await window.PosAuth.api('settings.php', { method: 'POST', body: fd });
        currentBusiness = res.business;
        window.PosNav.updateBranding(res.business);
        document.title = `${res.business.business_name} | Settings`;
        showInline('bizMsg', res.message || 'Business profile saved.', true);
        window.PosNav.toast('Business profile updated.', 'ok');
        f.logo.value = '';
      } catch (err) {
        showInline('bizMsg', err.message, false);
      } finally {
        $('saveBizBtn').disabled = false;
      }
    };

    $('paymentMethodsInput').oninput = renderMethodsPreview;
    $('receiptTitleKey').onchange = syncTitleField;
    $('receiptTitleVal').oninput = () => {
      receiptTitles[$('receiptTitleKey').value] = $('receiptTitleVal').value;
    };

    $('previewReceiptBtn').onclick = () => {
      const draft = collectDraftPosSettings();
      const firstMethod = draft.payment_methods_list[0] || 'CASH';
      const sub = 6500;
      const tax = draft.tax_inclusive
        ? Math.round((sub - sub / (1 + draft.tax_rate / 100)) * 100) / 100
        : Math.round(sub * (draft.tax_rate / 100) * 100) / 100;
      const svc = Math.round(sub * (draft.service_charge_rate / 100) * 100) / 100;
      const tot = draft.tax_inclusive ? sub + svc : sub + tax + svc;
      const paid = Math.ceil(tot / 1000) * 1000;
      const sampleOrder = {
        receipt_number: 'RCP-20261223-SAMPLE',
        order_number: 'ORD-20261223-SAMPLE',
        order_type: 'dine_in',
        table_number: 'T4',
        customer_name: 'Walk-in Guest',
        cashier_name: session.user.full_name || session.user.username,
        paid_at: new Date().toLocaleString('en-NG'),
        subtotal: sub,
        discount_amount: 0,
        tax_rate: draft.tax_rate,
        tax_amount: tax,
        service_charge: svc,
        total_amount: tot,
        paid_amount: paid,
        change_amount: Math.max(0, Math.round((paid - tot) * 100) / 100),
        refunded_amount: 0,
        items: [
          { quantity: 1, item_name: 'Jollof Rice & Grilled Chicken', line_total: 4500, notes: '' },
          { quantity: 2, item_name: 'Chilled Zobo Drink', line_total: 2000, notes: '' }
        ],
        payments: [{ method: firstMethod, amount: paid }]
      };
      $('receiptPreviewBody').innerHTML = window.PosNav.renderReceiptHtml(
        sampleOrder,
        currentBusiness || session.business,
        draft
      );
      $('receiptPreviewModal').showModal();
    };
    $('closeReceiptPreview').onclick = () => $('receiptPreviewModal').close();
    $('cancelReceiptPreview').onclick = () => $('receiptPreviewModal').close();
    $('printSampleReceiptBtn').onclick = () => window.PosNav.printReceipt();

    $('posForm').onsubmit = async e => {
      e.preventDefault();
      const draft = collectDraftPosSettings();
      if (!parseMethodsCsv($('paymentMethodsInput').value).length) {
        showInline('posMsg', 'Enter at least one payment method separated by commas.', false);
        return;
      }
      $('savePosBtn').disabled = true;
      showInline('posMsg', '');
      try {
        const res = await window.PosAuth.api('settings.php', {
          method: 'POST',
          body: {
            action: 'update_pos',
            ...draft
          }
        });
        window.PosAuth.setSettings(res.settings);
        populatePos(res.settings);
        showInline('posMsg', res.message || 'POS settings saved.', true);
        window.PosNav.toast('POS settings saved.', 'ok');
      } catch (err) {
        showInline('posMsg', err.message, false);
      } finally {
        $('savePosBtn').disabled = false;
      }
    };

    $('addUserBtn').onclick = () => openUserModal(null);
    $('closeUserModal').onclick = () => $('userModal').close();
    $('cancelUserModal').onclick = () => $('userModal').close();

    $('userForm').onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      const id = Number(f.id.value || 0);
      $('saveUserBtn').disabled = true;
      $('userFormErr').hidden = true;
      try {
        const body = {
          action: id ? 'update_user' : 'create_user',
          id,
          username: f.username.value.trim(),
          first_name: f.first_name.value.trim(),
          last_name: f.last_name.value.trim(),
          phone: f.phone.value.trim(),
          email: f.email.value.trim(),
          info: f.info.value.trim(),
          role: f.role.value,
          is_active: f.is_active.checked
        };
        if (f.password.value) body.password = f.password.value;
        await window.PosAuth.api('settings.php', { method: 'POST', body });
        $('userModal').close();
        window.PosNav.toast(id ? 'Staff account updated.' : 'Staff account created.', 'ok');
        await loadAll();
      } catch (err) {
        $('userFormErr').textContent = err.message;
        $('userFormErr').hidden = false;
      } finally {
        $('saveUserBtn').disabled = false;
      }
    };

    $('deleteUserBtn').onclick = async () => {
      const id = Number($('userForm').id.value || 0);
      const u = usersList.find(x => x.id === id);
      if (!u) return;
      await handleDeleteUser(u, true);
    };

    $('passForm').onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      $('savePassBtn').disabled = true;
      showInline('passMsg', '');
      try {
        const res = await window.PosAuth.api('settings.php', {
          method: 'POST',
          body: {
            action: 'change_password',
            current_password: f.current_password.value,
            new_password: f.new_password.value,
            verify_password: f.verify_password.value
          }
        });
        f.reset();
        showInline('passMsg', res.message || 'Password updated.', true);
        window.PosNav.toast('Password updated.', 'ok');
      } catch (err) {
        showInline('passMsg', err.message, false);
      } finally {
        $('savePassBtn').disabled = false;
      }
    };

    if (isManager) {
      try { await loadAll(); } catch (err) { window.PosNav.toast(err.message, 'error'); }
    }

    // Desktop-only integrations (ProgramData path, backup, detected Windows printers)
    if (window.PosDesktop && window.PosDesktop.isDesktop) {
      try {
        const info = await window.PosDesktop.getInfo();
        if (info && info.dataDir && $('desktopStorageBox')) {
          $('desktopDataDir').textContent = info.dataDir;
          if ($('desktopVersionTag') && info.version) {
            $('desktopVersionTag').textContent = `v${info.version}`;
          }
          $('desktopStorageBox').hidden = false;
          $('openDataDirBtn').onclick = () => window.PosDesktop.openDataFolder();
          $('backupDbBtn').onclick = async () => {
            $('backupDbBtn').disabled = true;
            try {
              const res = await window.PosDesktop.backupNow();
              if (res && res.success) {
                window.PosNav.toast('Database backup saved to backups folder.', 'ok');
              }
            } catch (err) {
              window.PosNav.toast('Backup failed: ' + err.message, 'error');
            } finally {
              $('backupDbBtn').disabled = false;
            }
          };

          let pendingUpdate = null;
          $('checkUpdateBtn').onclick = async () => {
            $('checkUpdateBtn').disabled = true;
            $('updateStatusMsg').hidden = false;
            $('updateStatusMsg').textContent = 'Checking GitHub Releases for newer version...';
            $('installUpdateBtn').hidden = true;
            try {
              const u = await window.PosDesktop.checkForUpdates();
              if (!u || !u.success) {
                $('updateStatusMsg').textContent = 'Could not check for updates (offline or network error).';
              } else if (u.hasUpdate) {
                pendingUpdate = u;
                $('updateStatusMsg').textContent = `Update available: v${u.latestVersion} (installed: v${u.currentVersion}). Your data in ProgramData will remain safe.`;
                $('installUpdateBtn').textContent = `Install v${u.latestVersion}`;
                $('installUpdateBtn').hidden = false;
              } else {
                $('updateStatusMsg').textContent = `You are running the latest version (v${u.currentVersion}).`;
              }
            } catch (err) {
              $('updateStatusMsg').textContent = 'Update check failed: ' + err.message;
            } finally {
              $('checkUpdateBtn').disabled = false;
            }
          };

          $('installUpdateBtn').onclick = async () => {
            if (!pendingUpdate) return;
            $('installUpdateBtn').disabled = true;
            $('installUpdateBtn').textContent = 'Downloading update...';
            $('updateStatusMsg').textContent = 'Backing up database and downloading installer...';
            try {
              const r = await window.PosDesktop.downloadAndInstallUpdate({
                downloadUrl: pendingUpdate.downloadUrl,
                assetName: pendingUpdate.assetName,
              });
              if (!r || !r.success) {
                $('updateStatusMsg').textContent = 'Update failed: ' + (r && r.error ? r.error : 'Unknown error');
                $('installUpdateBtn').disabled = false;
                $('installUpdateBtn').textContent = `Install v${pendingUpdate.latestVersion}`;
              }
            } catch (err) {
              $('updateStatusMsg').textContent = 'Update failed: ' + err.message;
              $('installUpdateBtn').disabled = false;
            }
          };
        }
        const printers = await window.PosDesktop.getPrinters();
        if (Array.isArray(printers) && printers.length && $('installedPrinters')) {
          $('installedPrinters').innerHTML = printers.map(p => `<option value="${esc(p.name)}">${esc(p.displayName)}</option>`).join('');
        }
      } catch (_) {}
    }
  }

  init();
})();
