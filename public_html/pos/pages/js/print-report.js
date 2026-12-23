/**
 * public_html/pos/pages/js/print-report.js
 * Renders an official A4 business letterhead Sales & Performance Report
 * with direct PDF download and clean browser printing.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => window.PosNav.esc(s);
  const money = v => window.PosAuth.formatMoney(v);

  let session = null;
  let activeRange = { date_from: '', date_to: '' };

  function initials(name) {
    return String(name || 'POS')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0] || '')
      .join('')
      .toUpperCase() || 'POS';
  }

  function pct(part, total) {
    if (!total || total <= 0) return '0.0%';
    return ((part / total) * 100).toFixed(1) + '%';
  }

  function renderLetterhead(business, user) {
    $('rptBizName').textContent = business.business_name;
    $('rptBizAddress').textContent = business.address || '';
    $('rptBizPhone').textContent = business.phone || '-';
    $('rptBizEmail').textContent = business.email || '-';
    $('rptBizReg').textContent = business.reg_number || '-';

    const logoWrap = $('rptLogoWrap');
    if (business.logo_path) {
      const img = document.createElement('img');
      img.alt = business.business_name;
      img.src = window.PosAuth.assetUrl(business.logo_path);
      img.onerror = () => {
        logoWrap.innerHTML = `<span class="rpt-logo-fb">${esc(initials(business.business_name))}</span>`;
      };
      logoWrap.innerHTML = '';
      logoWrap.appendChild(img);
    } else {
      logoWrap.innerHTML = `<span class="rpt-logo-fb">${esc(initials(business.business_name))}</span>`;
    }

    const prep = `${user.full_name || user.username} (${user.role_label || window.PosAuth.formatRole(user.role)})`;
    $('rptPreparedBy').textContent = prep;
    $('sigPrepared').textContent = `Prepared By: ${user.full_name || user.username}`;
    $('rptFootLeft').textContent = `${business.business_name}${business.reg_number ? ' • Reg No: ' + business.reg_number : ''} • Official POS Report`;
  }

  function renderSimpleTable(containerId, headers, rowsHtml, emptyText, footHtml = '') {
    const el = $(containerId);
    if (!rowsHtml) {
      el.innerHTML = `<div style="padding:14px;font-size:.8rem;color:#5c5c5c;border:1px solid #e2e2de">${esc(emptyText)}</div>`;
      return;
    }
    el.innerHTML = `
      <table class="rpt-table">
        <thead><tr>${headers.map(h => `<th class="${h.r ? 'r' : ''}">${esc(h.label)}</th>`).join('')}</tr></thead>
        <tbody>${rowsHtml}</tbody>
        ${footHtml ? `<tfoot>${footHtml}</tfoot>` : ''}
      </table>`;
  }

  async function loadReport(dateFrom, dateTo) {
    const qs = new URLSearchParams();
    if (dateFrom) qs.set('date_from', dateFrom);
    if (dateTo) qs.set('date_to', dateTo);

    try {
      const [rep, ref] = await Promise.all([
        window.PosAuth.api(`reports.php?${qs.toString()}`),
        window.PosAuth.api(`refunds.php?${qs.toString()}`)
      ]);

      const s = rep.summary || {};
      const f = rep.filters || {};
      const st = rep.settings || session.settings || {};
      window.PosAuth.setSettings(st);

      activeRange = { date_from: f.date_from, date_to: f.date_to };
      $('prDateFrom').value = f.date_from;
      $('prDateTo').value = f.date_to;

      const periodLabel = f.date_from === f.date_to ? f.date_from : `${f.date_from} to ${f.date_to}`;
      $('rptPeriod').textContent = periodLabel;
      $('rptGenerated').textContent = new Date().toLocaleString('en-NG', {
        year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
      $('rptRef').textContent = `RPT-${(f.date_to || '').replace(/-/g, '')}`;
      $('rptCurrencyNote').textContent = `Currency: ${st.currency_code || 'NGN'} (${st.currency_symbol || '\u20A6'})`;
      document.title = `${session.business.business_name} - Sales Report (${periodLabel})`;

      // KPIs
      $('rNet').textContent = money(s.net_sales);
      $('rOpenNote').textContent = `${s.open_orders_count || 0} open orders (${money(s.open_orders_value || 0)})`;
      $('rGross').textContent = money(s.gross_sales);
      $('rOrders').textContent = `${s.order_count || 0} completed order${s.order_count === 1 ? '' : 's'}`;
      $('rAvg').textContent = money(s.avg_order_value);
      $('rItems').textContent = `${s.items_sold || 0} items sold`;
      $('rTax').textContent = money(s.tax_collected);
      $('rSvc').textContent = `Service Charge: ${money(s.service_charges)}`;
      $('rDisc').textContent = money(s.discounts);
      $('rRef').textContent = money(s.refunds_total);
      $('rRefCnt').textContent = `${s.refunds_count || 0} refund${s.refunds_count === 1 ? '' : 's'}`;

      const gross = Number(s.gross_sales || 0);

      // 2. Payment Methods
      const payRows = rep.by_payment_method || [];
      const payTotal = payRows.reduce((a, b) => a + Number(b.total_amount || 0), 0);
      renderSimpleTable(
        'rPaymentTable',
        [{ label: 'Method' }, { label: 'Count', r: true }, { label: 'Amount', r: true }, { label: 'Share', r: true }],
        payRows.map(r => `
          <tr>
            <td><strong>${esc(String(r.method).toUpperCase())}</strong></td>
            <td class="r">${r.payment_count}</td>
            <td class="r">${esc(money(r.total_amount))}</td>
            <td class="r">${pct(r.total_amount, payTotal)}</td>
          </tr>`).join(''),
        'No payments recorded in this period.',
        payRows.length ? `<tr><td>Total</td><td class="r">${payRows.reduce((a, b) => a + b.payment_count, 0)}</td><td class="r">${esc(money(payTotal))}</td><td class="r">100%</td></tr>` : ''
      );

      // 3. Order Types
      const typeRows = rep.by_order_type || [];
      renderSimpleTable(
        'rOrderTypeTable',
        [{ label: 'Order Type' }, { label: 'Orders', r: true }, { label: 'Sales', r: true }, { label: 'Share', r: true }],
        typeRows.map(r => `
          <tr>
            <td><strong>${esc(r.order_type.replace('_', ' ').toUpperCase())}</strong></td>
            <td class="r">${r.order_count}</td>
            <td class="r">${esc(money(r.gross_sales))}</td>
            <td class="r">${pct(r.gross_sales, gross)}</td>
          </tr>`).join(''),
        'No orders recorded in this period.'
      );

      // 4. Daily Sales
      const dailyRows = rep.daily_sales || [];
      const dailyMax = Math.max(...dailyRows.map(r => Number(r.gross_sales || 0)), 1);
      renderSimpleTable(
        'rDailyTable',
        [{ label: 'Date' }, { label: 'Orders', r: true }, { label: 'Gross Sales', r: true }],
        dailyRows.map(r => `
          <tr>
            <td>
              <strong class="num">${esc(r.date)}</strong>
              <div class="mini-bar"><i style="width:${Math.max(4, Math.round((r.gross_sales / dailyMax) * 100))}%"></i></div>
            </td>
            <td class="r">${r.order_count}</td>
            <td class="r">${esc(money(r.gross_sales))}</td>
          </tr>`).join(''),
        'No daily sales in this period.'
      );

      // 5. Category Breakdown
      const catRows = rep.by_category || [];
      renderSimpleTable(
        'rCategoryTable',
        [{ label: 'Category' }, { label: 'Qty', r: true }, { label: 'Revenue', r: true }],
        catRows.map(r => `
          <tr>
            <td><strong>${esc(r.category_name)}</strong></td>
            <td class="r">${r.quantity_sold}</td>
            <td class="r">${esc(money(r.revenue))}</td>
          </tr>`).join(''),
        'No category sales in this period.'
      );

      // 6. Top Selling Items
      const topRows = rep.top_items || [];
      const topQty = topRows.reduce((a, b) => a + Number(b.quantity_sold || 0), 0);
      const topRev = topRows.reduce((a, b) => a + Number(b.revenue || 0), 0);
      renderSimpleTable(
        'rTopItemsTable',
        [{ label: '#' }, { label: 'Menu Item' }, { label: 'Qty Sold', r: true }, { label: 'Revenue', r: true }, { label: 'Share', r: true }],
        topRows.map((r, i) => `
          <tr>
            <td class="num">${i + 1}</td>
            <td><strong>${esc(r.item_name)}</strong></td>
            <td class="r">${r.quantity_sold}</td>
            <td class="r">${esc(money(r.revenue))}</td>
            <td class="r">${pct(r.revenue, gross)}</td>
          </tr>`).join(''),
        'No menu items sold in this period.',
        topRows.length ? `<tr><td colspan="2">Total (Top ${topRows.length})</td><td class="r">${topQty}</td><td class="r">${esc(money(topRev))}</td><td class="r">${pct(topRev, gross)}</td></tr>` : ''
      );

      // 7. Staff Performance
      const staffRows = rep.by_staff || [];
      renderSimpleTable(
        'rStaffTable',
        [{ label: 'Staff Member' }, { label: 'Role' }, { label: 'Orders', r: true }, { label: 'Gross Sales', r: true }],
        staffRows.map(r => `
          <tr>
            <td><strong>${esc(r.staff_name)}</strong></td>
            <td>${esc(r.role_label)}</td>
            <td class="r">${r.order_count}</td>
            <td class="r">${esc(money(r.gross_sales))}</td>
          </tr>`).join(''),
        'No staff sales in this period.'
      );

      // 8. Refunds Breakdown (if any)
      const refRows = ref.refunds || [];
      $('rRefundsSection').hidden = refRows.length === 0;
      if (refRows.length > 0) {
        const refTotal = refRows.reduce((a, b) => a + Number(b.amount || 0), 0);
        renderSimpleTable(
          'rRefundsTable',
          [{ label: 'Refund #' }, { label: 'Receipt #' }, { label: 'Date' }, { label: 'Method' }, { label: 'Reason' }, { label: 'By' }, { label: 'Amount', r: true }],
          refRows.map(r => `
            <tr>
              <td class="num"><strong>${esc(r.refund_number)}</strong></td>
              <td class="num">${esc(r.receipt_number || r.order_number)}</td>
              <td class="num">${esc(r.created_at)}</td>
              <td>${esc(String(r.method).toUpperCase())}</td>
              <td>${esc(r.reason)}</td>
              <td>${esc(r.processed_by_name)}</td>
              <td class="r" style="color:#c5362b">-${esc(money(r.amount))}</td>
            </tr>`).join(''),
          '',
          `<tr><td colspan="6">Total Refunded</td><td class="r" style="color:#c5362b">-${esc(money(refTotal))}</td></tr>`
        );
      }
    } catch (err) {
      window.PosNav.toast(err.message, 'error');
    }
  }

  async function downloadPdf() {
    const btn = $('prPdfBtn');
    const safeBiz = (session.business.business_name || 'Restaurant')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    const rangeTag = activeRange.date_from === activeRange.date_to
      ? activeRange.date_from
      : `${activeRange.date_from}_to_${activeRange.date_to}`;
    const filename = `${safeBiz}_Sales_Report_${rangeTag}.pdf`;

    // Native 100% offline vector PDF export when running inside Bakori Desktop App
    if (window.PosDesktop && typeof window.PosDesktop.savePdf === 'function') {
      btn.disabled = true;
      btn.textContent = 'Saving PDF...';
      try {
        const res = await window.PosDesktop.savePdf(filename);
        if (res && res.success) {
          window.PosNav.toast('PDF saved successfully!', 'ok');
        }
      } catch (err) {
        window.PosNav.toast('Could not save PDF: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Download PDF';
      }
      return;
    }

    if (typeof window.html2pdf === 'undefined') {
      window.PosNav.toast('PDF library unavailable offline — opening Print / Save as PDF instead.', 'info');
      window.print();
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Generating PDF...';
    try {
      const sheet = $('reportSheet');
      await window.html2pdf()
        .set({
          margin: [10, 10, 10, 10],
          filename,
          image: { type: 'jpeg', quality: 0.98 },
          html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', scrollY: 0 },
          jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
          pagebreak: { mode: ['avoid-all', 'css', 'legacy'] }
        })
        .from(sheet)
        .save();
      window.PosNav.toast('PDF downloaded!', 'ok');
    } catch (err) {
      window.PosNav.toast('Direct PDF export failed — opening Print / Save as PDF.', 'error');
      window.print();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Download PDF';
    }
  }

  async function init() {
    session = await window.PosAuth.requireAuth();
    if (!session) return;
    if (!window.PosNav.requireRole(session, ['admin', 'manager'])) return;

    renderLetterhead(session.business, session.user);
    document.body.classList.remove('auth-loading');

    const params = new URLSearchParams(window.location.search);
    const today = new Date().toISOString().slice(0, 10);
    const df = params.get('date_from') || today;
    const dt = params.get('date_to') || today;

    $('prRefreshBtn').onclick = () => loadReport($('prDateFrom').value, $('prDateTo').value);
    $('prPrintBtn').onclick = () => window.print();
    $('prPdfBtn').onclick = downloadPdf;

    await loadReport(df, dt);

    if (params.get('auto') === 'pdf') {
      setTimeout(downloadPdf, 350);
    } else if (params.get('auto') === 'print') {
      setTimeout(() => window.print(), 350);
    }
  }

  init();
})();
