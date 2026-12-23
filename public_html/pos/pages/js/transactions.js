/**
 * public_html/pos/pages/js/transactions.js
 * Restaurant POS Transactions & Receipts history controller.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => window.PosNav.esc(s);
  const money = v => window.PosAuth.formatMoney(v);

  let session = null;
  let isManager = false;
  let currentPage = 1;
  let totalPages = 1;

  function statusBadge(st) {
    if (st === 'paid') return '<span class="badge green">Paid</span>';
    if (st === 'partially_refunded') return '<span class="badge amber">Partial Refund</span>';
    if (st === 'refunded') return '<span class="badge red">Refunded</span>';
    return `<span class="badge muted">${esc(st)}</span>`;
  }

  async function openReceipt(id) {
    try {
      const res = await window.PosAuth.api(`transactions.php?action=receipt&id=${id}`);
      const r = res.receipt;
      $('receiptBody').innerHTML = window.PosNav.renderReceiptHtml(r, res.business, res.settings);
      const canRefund = isManager && r.payment_status !== 'refunded' && r.net_amount > 0;
      $('refundLink').hidden = !canRefund;
      if (canRefund) {
        $('refundLink').href = `refunds.html?receipt=${encodeURIComponent(r.receipt_number || r.order_number)}`;
      }
      $('receiptModal').showModal();
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  async function loadTransactions(page = 1) {
    currentPage = page;
    const params = new URLSearchParams({
      date_from: $('dateFrom').value,
      date_to: $('dateTo').value,
      payment_method: $('payMethod').value,
      order_type: $('orderType').value,
      status: $('statusFilter').value,
      search: $('searchInput').value.trim(),
      page: String(page),
      limit: '25'
    });

    try {
      const res = await window.PosAuth.api(`transactions.php?${params.toString()}`);
      const s = res.summary || {};
      $('kCount').textContent = String(s.total_count || 0);
      $('kGross').textContent = money(s.gross_total || 0);
      $('kRef').textContent = money(s.refunded_total || 0);
      $('kNet').textContent = money(s.net_total || 0);

      const list = res.transactions || [];
      const wrap = $('txTableWrap');

      if (list.length === 0) {
        wrap.innerHTML = `<div class="empty-state"><strong>No transactions found</strong><p>Try widening your date range or clearing filters.</p></div>`;
        $('pager').hidden = true;
        return;
      }

      wrap.innerHTML = `
        <table class="pos-table">
          <thead>
            <tr>
              <th>Receipt / Order</th>
              <th>Date &amp; Time</th>
              <th>Type</th>
              <th>Cashier</th>
              <th>Payment</th>
              <th class="right">Total</th>
              <th>Status</th>
              <th class="right">Receipt</th>
            </tr>
          </thead>
          <tbody>
            ${list.map(tx => `
              <tr>
                <td>
                  <strong class="num">${esc(tx.receipt_number || tx.order_number)}</strong>
                  <div style="font-size:.76rem;color:var(--ink-muted)">${tx.customer_name ? esc(tx.customer_name) + ' • ' : ''}${tx.item_count} items</div>
                </td>
                <td class="num" style="white-space:nowrap">${esc(tx.paid_at)}</td>
                <td>${esc(tx.order_type.replace('_', ' '))}${tx.table_number ? ' (' + esc(tx.table_number) + ')' : ''}</td>
                <td>${esc(tx.cashier_name)}</td>
                <td style="text-transform:uppercase;font-weight:600;font-size:.8rem">${esc(tx.payment_methods || '-')}</td>
                <td class="right num">
                  <strong>${esc(money(tx.total_amount))}</strong>
                  ${tx.refunded_amount > 0 ? `<div style="font-size:.74rem;color:var(--c-red)">-${esc(money(tx.refunded_amount))}</div>` : ''}
                </td>
                <td>${statusBadge(tx.payment_status)}</td>
                <td class="right"><button type="button" class="btn sm alt" data-view="${tx.id}">View</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;

      wrap.querySelectorAll('[data-view]').forEach(b => {
        b.onclick = () => openReceipt(Number(b.dataset.view));
      });

      const pg = res.pagination || { page: 1, total_pages: 1, total: list.length };
      totalPages = Math.max(1, pg.total_pages || 1);
      $('pager').hidden = totalPages <= 1;
      $('pagerInfo').textContent = `Page ${pg.page} of ${totalPages} (${pg.total} records)`;
      $('prevPage').disabled = currentPage <= 1;
      $('nextPage').disabled = currentPage >= totalPages;
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  async function init() {
    session = await window.PosAuth.requireAuth();
    if (!session) return;
    if (!window.PosNav.requireRole(session, ['admin', 'manager', 'cashier'])) return;
    window.PosNav.init(session, 'Transactions');
    isManager = ['admin', 'manager'].includes(String(session.user.role).toLowerCase());

    // Cashiers only view their own shift/today sales (hide business-wide KPI totals)
    if (!isManager) {
      const kpiStrip = document.querySelector('.kpi-grid');
      if (kpiStrip) kpiStrip.hidden = true;
    }

    const pmList = window.PosAuth.getPaymentMethods();
    $('payMethod').innerHTML = '<option value="">All methods</option>' +
      pmList.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');

    const today = new Date().toISOString().slice(0, 10);
    const d30 = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
    $('dateFrom').value = d30;
    $('dateTo').value = today;

    $('filterForm').onsubmit = e => { e.preventDefault(); loadTransactions(1); };
    $('prevPage').onclick = () => { if (currentPage > 1) loadTransactions(currentPage - 1); };
    $('nextPage').onclick = () => { if (currentPage < totalPages) loadTransactions(currentPage + 1); };
    $('closeReceipt').onclick = () => $('receiptModal').close();
    $('printReceiptBtn').onclick = () => window.PosNav.printReceipt();

    await loadTransactions(1);
  }

  init();
})();
