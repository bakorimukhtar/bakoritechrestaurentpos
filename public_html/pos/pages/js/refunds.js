/**
 * public_html/pos/pages/js/refunds.js
 * Restaurant POS Refunds lookup, processing & history controller.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => window.PosNav.esc(s);
  const money = v => window.PosAuth.formatMoney(v);

  let session = null;
  let isManager = false;
  let loadedOrder = null;
  let refundMode = 'full';

  function computeRefundAmount() {
    if (!loadedOrder) return 0;
    const max = loadedOrder.refundable_amount;
    if (refundMode === 'full') return max;
    if (refundMode === 'amount') {
      return Math.min(max, Math.max(0, parseFloat($('refundAmount').value) || 0));
    }
    let sum = 0;
    document.querySelectorAll('input[data-rf-item]').forEach(inp => {
      const qty = Math.max(0, Math.min(Number(inp.max), parseInt(inp.value, 10) || 0));
      sum += PosMoney.portion(PosMoney.cents(inp.dataset.balance), qty, Number(inp.max));
    });
    return Math.min(max, sum / 100);
  }

  function updateRefundPreview() {
    const amt = computeRefundAmount();
    $('computedRefundDisplay').textContent = money(amt);
    const disabled = !isManager || !loadedOrder || loadedOrder.refundable_amount <= 0 || amt <= 0;
    $('submitRefundBtn').disabled = disabled;
  }

  function setRefundMode(mode) {
    refundMode = mode;
    $('refundModeTabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    $('customAmountField').hidden = mode !== 'amount';
    document.querySelectorAll('input[data-rf-item]').forEach(inp => {
      inp.disabled = mode !== 'items';
      if (mode !== 'items') inp.value = '0';
    });
    if (mode === 'amount' && loadedOrder) {
      $('refundAmount').max = loadedOrder.refundable_amount;
      $('refundAmount').value = loadedOrder.refundable_amount.toFixed(2);
    }
    updateRefundPreview();
  }

  function renderOrderLookup(order) {
    loadedOrder = order;
    $('orderResult').hidden = false;
    $('refundErr').hidden = true;

    $('orderMeta').innerHTML = `
      <div><span>Receipt #</span><strong>${esc(order.receipt_number || order.order_number)}</strong></div>
      <div><span>Cashier</span><strong>${esc(order.cashier_name)}</strong></div>
      <div><span>Original Total</span><strong>${esc(money(order.total_amount))}</strong></div>
      <div><span>Already Refunded</span><strong style="color:var(--c-red)">${esc(money(order.refunded_amount))}</strong></div>
      <div><span>Remaining Refundable</span><strong style="color:var(--c-green)">${esc(money(order.refundable_amount))}</strong></div>
    `;

    $('orderItemsList').innerHTML = (order.items || []).map(it => `
      <div class="rf-item-row">
        <div>
          <strong>${esc(it.item_name)}</strong>
          <div style="font-size:.78rem;color:var(--ink-muted)">${it.quantity}x ${esc(money(it.unit_price))}${it.refunded_qty > 0 ? ` (${it.refunded_qty} already refunded)` : ''}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="num" style="font-weight:700">Remaining ${esc(money(it.remaining_amount))}</span>
          <input type="number" min="0" max="${it.remaining_qty}" value="0" data-rf-item="${it.id}" data-balance="${it.remaining_amount}" disabled title="Qty to refund">
        </div>
      </div>
    `).join('');

    $('orderItemsList').querySelectorAll('input[data-rf-item]').forEach(inp => {
      inp.oninput = updateRefundPreview;
    });

    if (order.refundable_amount <= 0) {
      $('refundErr').textContent = 'This receipt has already been fully refunded.';
      $('refundErr').hidden = false;
    } else if (!isManager) {
      $('refundErr').textContent = 'Only an Administrator or Manager can process refunds.';
      $('refundErr').hidden = false;
    }

    setRefundMode('full');
  }

  async function lookupOrder(query) {
    const q = (query || '').trim();
    if (!q) return;
    $('lookupBtn').disabled = true;
    $('lookupErr').hidden = true;
    try {
      const res = await window.PosAuth.api(`refunds.php?action=lookup&query=${encodeURIComponent(q)}`);
      renderOrderLookup(res.order);
    } catch (err) {
      loadedOrder = null;
      $('orderResult').hidden = true;
      $('lookupErr').textContent = err.message;
      $('lookupErr').hidden = false;
    } finally {
      $('lookupBtn').disabled = false;
    }
  }

  async function loadHistory() {
    const params = new URLSearchParams({
      date_from: $('dateFrom').value,
      date_to: $('dateTo').value,
      method: $('methodFilter').value,
      search: $('histSearch').value.trim()
    });
    try {
      const res = await window.PosAuth.api(`refunds.php?${params.toString()}`);
      const s = res.summary || {};
      $('kRefCount').textContent = String(s.count || 0);
      $('kRefSum').textContent = money(s.total_amount || 0);

      const list = res.refunds || [];
      const wrap = $('refundHistoryWrap');
      if (list.length === 0) {
        wrap.innerHTML = `<div class="empty-state"><strong>No refunds recorded</strong><p>Processed refunds in the selected date range will appear here.</p></div>`;
        return;
      }

      wrap.innerHTML = `
        <table class="pos-table">
          <thead>
            <tr>
              <th>Refund #</th>
              <th>Receipt #</th>
              <th>Date</th>
              <th>Method</th>
              <th>Reason</th>
              <th>Processed By</th>
              <th class="right">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${list.map(r => `
              <tr>
                <td class="num"><strong>${esc(r.refund_number)}</strong></td>
                <td class="num">${esc(r.receipt_number || r.order_number)}</td>
                <td class="num" style="white-space:nowrap">${esc(r.created_at)}</td>
                <td style="text-transform:uppercase;font-weight:600;font-size:.8rem">${esc(r.method)}</td>
                <td>${esc(r.reason)}</td>
                <td>${esc(r.processed_by_name)}</td>
                <td class="right num" style="color:var(--c-red);font-weight:800">-${esc(money(r.amount))}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  async function init() {
    session = await window.PosAuth.requireAuth();
    if (!session) return;
    if (!window.PosNav.requireRole(session, ['admin', 'manager'])) return;
    window.PosNav.init(session, 'Refunds');

    isManager = ['admin', 'manager'].includes(String(session.user.role).toLowerCase());
    if (!isManager) $('roleNotice').hidden = false;

    const pmList = window.PosAuth.getPaymentMethods();
    $('refundMethod').innerHTML = pmList.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
    $('methodFilter').innerHTML = '<option value="">All methods</option>' +
      pmList.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');

    const today = new Date().toISOString().slice(0, 10);
    const d30 = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
    $('dateFrom').value = d30;
    $('dateTo').value = today;

    $('lookupForm').onsubmit = e => { e.preventDefault(); lookupOrder($('lookupInput').value); };
    $('historyFilter').onsubmit = e => { e.preventDefault(); loadHistory(); };
    $('refundAmount').oninput = updateRefundPreview;
    $('refundModeTabs').querySelectorAll('button').forEach(b => {
      b.onclick = () => setRefundMode(b.dataset.mode);
    });

    $('refundForm').onsubmit = async e => {
      e.preventDefault();
      if (!loadedOrder || !isManager) return;
      const reason = $('refundReason').value.trim();
      if (!reason) return;

      const payload = {
        action: 'create',
        order_id: loadedOrder.id,
        expected_remaining: loadedOrder.refundable_amount,
        method: $('refundMethod').value,
        reason
      };

      if (refundMode === 'full') {
        payload.full_refund = true;
      } else if (refundMode === 'amount') {
        payload.amount = parseFloat($('refundAmount').value) || 0;
      } else {
        const items = [];
        document.querySelectorAll('input[data-rf-item]').forEach(inp => {
          const qty = Math.max(0, Math.min(Number(inp.max), parseInt(inp.value, 10) || 0));
          if (qty > 0) items.push({ order_item_id: Number(inp.dataset.rfItem), quantity: qty });
        });
        if (!items.length) {
          $('refundErr').textContent = 'Select at least one item quantity to refund.';
          $('refundErr').hidden = false;
          return;
        }
        payload.items = items;
      }

      const ok = await window.PosNav.confirm('Confirm Refund', `Process refund of ${money(computeRefundAmount())}?`, 'Process Refund', true);
      if (!ok) return;

      $('submitRefundBtn').disabled = true;
      $('refundErr').hidden = true;
      try {
        const res = await window.PosAuth.api('refunds.php', { method: 'POST', body: payload });
        window.PosNav.toast(res.message || 'Refund processed.', 'ok');
        $('refundReason').value = '';
        await Promise.all([
          lookupOrder(loadedOrder.receipt_number || loadedOrder.order_number),
          loadHistory()
        ]);
      } catch (err) {
        $('refundErr').textContent = err.message;
        $('refundErr').hidden = false;
        updateRefundPreview();
      }
    };

    const params = new URLSearchParams(window.location.search);
    const qReceipt = params.get('receipt');
    if (qReceipt) {
      $('lookupInput').value = qReceipt;
      await lookupOrder(qReceipt);
    }

    await loadHistory();
  }

  init();
})();
