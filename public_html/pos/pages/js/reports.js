/**
 * public_html/pos/pages/js/reports.js
 * Restaurant POS Reports & Analytics controller.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => window.PosNav.esc(s);
  const money = v => window.PosAuth.formatMoney(v);

  function renderBars(containerId, rows, labelFn, valueFn, subFn, emptyMsg) {
    const el = $(containerId);
    if (!rows || rows.length === 0) {
      el.innerHTML = `<div class="empty-state" style="padding:20px">${esc(emptyMsg)}</div>`;
      return;
    }
    const max = Math.max(...rows.map(valueFn), 1);
    el.innerHTML = `<div class="bar-list">` + rows.map(r => {
      const val = valueFn(r);
      const pct = Math.max(2, Math.round((val / max) * 100));
      return `
        <div class="bar-row">
          <div class="bar-meta">
            <span><strong>${esc(labelFn(r))}</strong> ${subFn ? `<small style="color:var(--ink-muted)">(${esc(subFn(r))})</small>` : ''}</span>
            <strong>${esc(money(val))}</strong>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>`;
    }).join('') + `</div>`;
  }

  async function loadReport(queryStr) {
    try {
      const res = await window.PosAuth.api(`reports.php?${queryStr}`);
      const s = res.summary || {};
      const f = res.filters || {};

      $('dateFrom').value = f.date_from || '';
      $('dateTo').value = f.date_to || '';
      $('rangeSubtitle').textContent = `Showing performance from ${f.date_from} to ${f.date_to}`;

      $('kNet').textContent = money(s.net_sales);
      $('kOpenSnap').textContent = `${s.open_orders_count || 0} open (${money(s.open_orders_value || 0)})`;
      $('kGross').textContent = money(s.gross_sales);
      $('kOrders').textContent = `${s.order_count || 0} completed order${s.order_count === 1 ? '' : 's'}`;
      $('kAvg').textContent = money(s.avg_order_value);
      $('kItems').textContent = `${s.items_sold || 0} items sold`;
      $('kTax').textContent = money(s.tax_collected);
      $('kSvc').textContent = `Service: ${money(s.service_charges)}`;
      $('kDisc').textContent = money(s.discounts);
      $('kRef').textContent = money(s.refunds_total);
      $('kRefCnt').textContent = `${s.refunds_count || 0} refund${s.refunds_count === 1 ? '' : 's'}`;

      renderBars(
        'dailyChart',
        res.daily_sales,
        r => r.date,
        r => r.gross_sales,
        r => `${r.order_count} orders`,
        'No sales recorded in this date range.'
      );
      renderBars(
        'paymentChart',
        res.by_payment_method,
        r => r.method.toUpperCase(),
        r => r.total_amount,
        r => `${r.payment_count} payments`,
        'No payment records yet.'
      );
      renderBars(
        'orderTypeChart',
        res.by_order_type,
        r => r.order_type.replace('_', ' ').toUpperCase(),
        r => r.gross_sales,
        r => `${r.order_count} orders`,
        'No order type data yet.'
      );
      renderBars(
        'categoryChart',
        res.by_category,
        r => r.category_name,
        r => r.revenue,
        r => `${r.quantity_sold} sold`,
        'No category sales yet.'
      );

      // Top items table
      const top = res.top_items || [];
      $('topItemsWrap').innerHTML = top.length === 0
        ? `<div class="empty-state" style="padding:24px">No items sold in this period.</div>`
        : `<table class="pos-table">
            <thead><tr><th>Item</th><th class="right">Qty Sold</th><th class="right">Revenue</th></tr></thead>
            <tbody>${top.map(it => `
              <tr>
                <td><strong>${esc(it.item_name)}</strong></td>
                <td class="right num">${it.quantity_sold}</td>
                <td class="right num"><strong>${esc(money(it.revenue))}</strong></td>
              </tr>`).join('')}
            </tbody>
          </table>`;

      // Staff performance table
      const staff = res.by_staff || [];
      $('staffWrap').innerHTML = staff.length === 0
        ? `<div class="empty-state" style="padding:24px">No staff sales recorded in this period.</div>`
        : `<table class="pos-table">
            <thead><tr><th>Staff Member</th><th>Role</th><th class="right">Orders</th><th class="right">Sales</th></tr></thead>
            <tbody>${staff.map(st => `
              <tr>
                <td><strong>${esc(st.staff_name)}</strong></td>
                <td><span class="badge muted">${esc(st.role_label)}</span></td>
                <td class="right num">${st.order_count}</td>
                <td class="right num"><strong>${esc(money(st.gross_sales))}</strong></td>
              </tr>`).join('')}
            </tbody>
          </table>`;
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  async function init() {
    const session = await window.PosAuth.requireAuth();
    if (!session) return;
    if (!window.PosNav.requireRole(session, ['admin', 'manager'])) return;
    window.PosNav.init(session, 'Reports');

    $('periodTabs').querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        $('periodTabs').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
        loadReport(`period=${encodeURIComponent(b.dataset.period)}`);
      };
    });

    $('applyDatesBtn').onclick = () => {
      $('periodTabs').querySelectorAll('button').forEach(x => x.classList.remove('active'));
      const df = $('dateFrom').value;
      const dt = $('dateTo').value;
      loadReport(`date_from=${encodeURIComponent(df)}&date_to=${encodeURIComponent(dt)}`);
    };

    const openPrintPage = autoMode => {
      const df = $('dateFrom').value;
      const dt = $('dateTo').value;
      const qs = new URLSearchParams({ date_from: df, date_to: dt });
      if (autoMode) qs.set('auto', autoMode);
      window.location.href = `print-report.html?${qs.toString()}`;
    };

    $('printReportBtn').onclick = () => openPrintPage('');
    $('downloadPdfBtn').onclick = () => openPrintPage('pdf');

    await loadReport('period=today');
  }

  init();
})();
