/**
 * public_html/pos/pages/js/tables.js
 * Restaurant POS Tables & Floor Management controller.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => window.PosNav.esc(s);
  const money = v => window.PosAuth.formatMoney(v);

  let session = null;
  let isManager = false;
  let allTables = [];
  let sections = [];
  let activeSection = '';

  const STATUS_COLOR = {
    available: '#0f8a5f',
    occupied: '#c5362b',
    reserved: '#b4571b',
    cleaning: '#2563a8'
  };
  const STATUS_BADGE = {
    available: 'green',
    occupied: 'red',
    reserved: 'amber',
    cleaning: 'blue'
  };

  function renderSections() {
    const tabs = $('sectionTabs');
    const list = [''].concat(sections);
    tabs.innerHTML = list.map(sec => `
      <button type="button" class="tab ${activeSection === sec ? 'active' : ''}" data-sec="${esc(sec)}">
        ${esc(sec || 'All Sections')}
      </button>
    `).join('');
    tabs.querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        activeSection = b.dataset.sec;
        renderSections();
        renderGrid();
      };
    });
  }

  function renderGrid() {
    const statusFilter = $('statusFilter').value;
    const filtered = allTables.filter(t => {
      if (activeSection && t.section !== activeSection) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      return true;
    });

    const grid = $('tablesGrid');
    if (allTables.length === 0) {
      grid.innerHTML = `
        <div class="card empty-state" style="grid-column:1/-1">
          <strong>No dining tables configured yet</strong>
          <p>${isManager ? 'Click "+ Add Table" to set up your restaurant floor plan.' : 'Ask an administrator or manager to add dining tables.'}</p>
        </div>`;
      return;
    }
    if (filtered.length === 0) {
      grid.innerHTML = `<div class="card empty-state" style="grid-column:1/-1"><strong>No tables match this filter</strong></div>`;
      return;
    }

    grid.innerHTML = filtered.map(t => {
      const ord = t.open_order;
      const consoleHref = ord
        ? `console.html?order_id=${ord.id}`
        : `console.html?table_id=${t.id}`;
      return `
        <article class="tcard" style="--tc:${STATUS_COLOR[t.status] || '#0c0c0c'}">
          <div class="tcard-head">
            <div>
              <div class="tcard-num">${esc(t.table_number)}</div>
              <div class="tcard-sub">${esc(t.name ? t.name + ' • ' : '')}${esc(t.section)} &bull; ${t.capacity} seats</div>
            </div>
            <span class="badge ${STATUS_BADGE[t.status] || 'muted'}">${esc(t.status)}</span>
          </div>

          ${ord ? `
            <div class="tcard-order">
              <div style="display:flex;justify-content:space-between;gap:8px">
                <span>${esc(ord.order_number)}</span>
                <span class="badge dark">${esc(ord.status)}</span>
              </div>
              <strong>${esc(money(ord.total_amount))}</strong>
              <span style="color:var(--ink-muted)">${ord.item_count} item${ord.item_count === 1 ? '' : 's'} &bull; Opened ${esc(ord.opened_at.slice(11, 16))}</span>
            </div>
          ` : `<div style="font-size:.82rem;color:var(--ink-muted)">No active order on this table.</div>`}

          <div class="tcard-foot">
            <a href="${consoleHref}" class="btn sm" style="flex:1">${ord ? 'Open Order' : 'Start Order'}</a>
            <select data-status-id="${t.id}" aria-label="Change table status">
              ${['available', 'occupied', 'reserved', 'cleaning'].map(st => `<option value="${st}" ${t.status === st ? 'selected' : ''}>${st[0].toUpperCase() + st.slice(1)}</option>`).join('')}
            </select>
            ${isManager ? `<button type="button" class="btn sm alt" data-edit="${t.id}">Edit</button>` : ''}
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('select[data-status-id]').forEach(sel => {
      sel.onchange = async () => {
        try {
          await window.PosAuth.api('tables.php', {
            method: 'POST',
            body: { action: 'set_status', id: Number(sel.dataset.statusId), status: sel.value }
          });
          window.PosNav.toast('Table status updated.', 'ok');
          await loadTables();
        } catch (err) {
          window.PosNav.toast(err.message, 'error');
        }
      };
    });

    grid.querySelectorAll('button[data-edit]').forEach(btn => {
      btn.onclick = () => {
        const t = allTables.find(x => x.id === Number(btn.dataset.edit));
        if (t) openTableModal(t);
      };
    });
  }

  function openTableModal(table = null) {
    const f = $('tableForm');
    f.reset();
    $('tableFormErr').hidden = true;
    f.id.value = table ? table.id : '';
    f.table_number.value = table ? table.table_number : '';
    f.name.value = table ? table.name : '';
    f.section.value = table ? table.section : 'Main Hall';
    f.capacity.value = table ? table.capacity : 4;
    f.status.value = table ? table.status : 'available';
    $('tableModalTitle').textContent = table ? `Edit Table ${table.table_number}` : 'Add Table';
    $('deleteTableBtn').hidden = !table;
    $('tableModal').showModal();
  }

  async function loadTables() {
    try {
      const res = await window.PosAuth.api('tables.php');
      allTables = res.tables || [];
      sections = res.sections || [];
      const s = res.summary || {};
      $('kTotal').textContent = String(s.total || 0);
      $('kAvail').textContent = String(s.available || 0);
      $('kOcc').textContent = String(s.occupied || 0);
      $('kRes').textContent = String(s.reserved || 0);
      $('kClean').textContent = String(s.cleaning || 0);
      if (activeSection && !sections.includes(activeSection)) activeSection = '';
      renderSections();
      renderGrid();
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  async function init() {
    session = await window.PosAuth.requireAuth();
    if (!session) return;
    window.PosNav.init(session, 'Tables');

    isManager = ['admin', 'manager'].includes(String(session.user.role).toLowerCase());
    if (isManager) $('addTableBtn').hidden = false;

    $('refreshBtn').onclick = loadTables;
    $('statusFilter').onchange = renderGrid;
    $('addTableBtn').onclick = () => openTableModal(null);
    $('closeTableModal').onclick = () => $('tableModal').close();
    $('cancelTableModal').onclick = () => $('tableModal').close();

    $('tableForm').onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      const id = Number(f.id.value || 0);
      $('saveTableBtn').disabled = true;
      $('tableFormErr').hidden = true;
      try {
        await window.PosAuth.api('tables.php', {
          method: 'POST',
          body: {
            action: id ? 'update' : 'create',
            id,
            table_number: f.table_number.value.trim(),
            name: f.name.value.trim(),
            section: f.section.value.trim(),
            capacity: Number(f.capacity.value),
            status: f.status.value
          }
        });
        $('tableModal').close();
        window.PosNav.toast(id ? 'Table updated.' : 'Table added.', 'ok');
        await loadTables();
      } catch (err) {
        $('tableFormErr').textContent = err.message;
        $('tableFormErr').hidden = false;
      } finally {
        $('saveTableBtn').disabled = false;
      }
    };

    $('deleteTableBtn').onclick = async () => {
      const id = Number($('tableForm').id.value || 0);
      if (!id) return;
      const ok = await window.PosNav.confirm('Delete Table', 'Delete this dining table permanently?', 'Delete', true);
      if (!ok) return;
      try {
        await window.PosAuth.api('tables.php', { method: 'POST', body: { action: 'delete', id } });
        $('tableModal').close();
        window.PosNav.toast('Table deleted.', 'ok');
        await loadTables();
      } catch (err) {
        $('tableFormErr').textContent = err.message;
        $('tableFormErr').hidden = false;
      }
    };

    await loadTables();
  }

  init();
})();
