// Shared by the browser and the desktop server. Keep money in minor units
// and percentages in basis points until the final display conversion.
(function (root) {
  'use strict';
  function cents(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || Math.abs(n) >= 1e12) throw new RangeError('Invalid amount.');
    const [whole, fraction = ''] = Math.abs(n).toFixed(6).split('.');
    return Math.sign(n) * (Number(whole) * 100 + Number(fraction.slice(0, 2)) + (fraction[2] >= '5' ? 1 : 0));
  }

  function portion(amount, part, total) {
    if (!total) return 0;
    return Number((BigInt(amount) * BigInt(part) + BigInt(Math.floor(total / 2))) / BigInt(total));
  }

  function totals(items, type, value, settings) {
    let sub = 0, taxable = 0;
    for (const line of items) {
      const amount = cents(line.unit_price) * line.quantity;
      sub += amount;
      if (line.is_taxable) taxable += amount;
    }
    const discountValue = Math.max(0, cents(value));
    const discount = type === 'percent' ? portion(sub, Math.min(10000, discountValue), 10000)
      : type === 'fixed' ? Math.min(sub, discountValue) : 0;
    const net = sub - discount;
    const base = portion(net, taxable, sub);
    const rate = cents(settings.tax_rate || 0);
    const service = portion(net, cents(settings.service_charge_rate || 0), 10000);
    const tax = portion(base, rate, settings.tax_inclusive ? 10000 + rate : 10000);
    return {
      subtotal: sub / 100, discount: discount / 100, taxRate: rate / 100,
      taxAmount: tax / 100, serviceCharge: service / 100,
      total: (net + service + (settings.tax_inclusive ? 0 : tax)) / 100,
    };
  }

  // Spread rounded totals cumulatively so the last line absorbs any residual cent.
  function allocate(amount, weights) {
    const total = weights.reduce((sum, w) => sum + w, 0);
    let accumulated = 0, previous = 0;
    return weights.map(w => {
      const next = portion(amount, accumulated += w, total);
      const share = next - previous;
      previous = next;
      return share;
    });
  }

  function refundableLines(order, items, balance) {
    const prices = items.map(i => cents(i.line_total));
    const base = cents(order.subtotal) - cents(order.discount_amount) + cents(order.service_charge);
    const shares = allocate(base, prices);
    // Infer exclusive tax from the original receipt, never from today's settings.
    const taxes = allocate(Math.max(0, cents(order.total_amount) - base),
      items.map((i, n) => Number(i.is_taxable) ? prices[n] : 0));
    const weights = items.map((i, n) => {
      i.remaining_qty = Math.max(0, Number(i.quantity) - Number(i.refunded_qty));
      return Math.max(0, shares[n] + taxes[n] - cents(i.refunded_value || 0)) * (i.remaining_qty ? 1 : 0);
    });
    // Previous amount-only refunds reduce the remaining item pool proportionally.
    const amounts = allocate(cents(balance), weights.some(Boolean) ? weights : items.map(i => i.remaining_qty));
    return items.map((i, n) => ({ ...i, remaining_amount: amounts[n] / 100 }));
  }

  const api = { cents, portion, totals, refundableLines };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PosMoney = api;
})(globalThis);
