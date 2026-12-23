'use strict';
// Run with Node 22.16+ or Electron in Node mode. Exercises real HTTP routes.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const money = require('../public_html/js/pos-money');

async function verify(urls, password) {
  const clients = await Promise.all(urls.map(async url => {
    let cookie = '';
    const api = async (route, body, status) => {
      const response = await fetch(url + '/api/' + route, {
        method: body ? 'POST' : 'GET', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined
      });
      const next = response.headers.get('set-cookie');
      if (next) cookie = next.split(';')[0];
      const raw = await response.text();
      assert.ok(status ? response.status === status : response.ok, route + ' ' + response.status + ' ' + raw.slice(0, 400));
      return JSON.parse(raw);
    };
    await api('auth.php', { action: 'login', username: 'testadmin', password });
    return api;
  }));
  const [a, b] = clients;
  const items = [{ menu_item_id: 1, quantity: 1 }];
  const extra = [{ menu_item_id: 2, quantity: 1 }];
  const tender = { payment_method: 'CASH', amount_tendered: 2000 };
  const create = opts => ({ action: 'create', checkout_key: randomUUID(), items, ...tender, ...opts });
  const order = async (body, client = a) => (await client('orders.php', body)).order;
  const report = () => a('reports.php');
  const detail = async id => (await a('orders.php?action=detail&id=' + id)).order;
  const lookup = async id => (await a('refunds.php?action=lookup&query=' + id)).order;
  const refund = (id, data, expected) => a('refunds.php', { action: 'create', order_id: id, method: 'CASH', reason: 'test', ...data }, expected);
  const line = (o, quantity = 1, index = 0) => ({ order_item_id: o.items[index].id, quantity });

  const first = create({});
  const [one, two] = await Promise.all([order(first), order(first, b)]);
  assert.equal(one.id, two.id);
  assert.equal(one.receipt_number, two.receipt_number);
  assert.equal(one.change_amount, 1000);
  assert.equal((await detail(one.id)).payments.length, 1);
  await a('orders.php', { ...first, amount_tendered: 3000 }, 409);
  await a('orders.php', { ...first, checkout_key: '' }, 422);
  let r = await report();
  assert.equal(r.summary.order_count, 1);
  assert.equal(r.by_payment_method[0].total_amount, 1000);
  await order(create({ payments: [{ method: 'CASH', amount: 1000 }, { method: 'POS', amount: 400 }] }));
  r = await report();
  assert.equal(r.by_payment_method.find(p => p.method === 'CASH').total_amount, 1600);
  assert.equal(r.by_payment_method.find(p => p.method === 'POS').total_amount, 400);
  console.log('PASS simultaneous retries, changed request, cash change and split tender');

  const open = await order({ action: 'create', items });
  const edit = { action: 'update', id: open.id, revision: open.revision, items: extra };
  const attempts = await Promise.allSettled([order(edit), order({ ...edit, items }, b)]);
  assert.equal(attempts.filter(i => i.status === 'fulfilled').length, 1);
  assert.match(attempts.find(i => i.status === 'rejected').reason.message, /409/);
  const saved = await detail(open.id);
  assert.equal(saved.revision, open.revision + 1);
  await b('orders.php', { ...edit, action: 'cancel' }, 409);
  await b('orders.php', { ...edit, action: 'set_status', status: 'ready' }, 409);
  const close = { ...edit, action: 'checkout', ...tender, checkout_key: randomUUID(), items: [...items, ...extra] };
  await b('orders.php', close, 409);
  close.revision = saved.revision;
  await b('orders.php', { ...close, amount_tendered: 100 }, 422);
  await b('orders.php', { ...close, amount_tendered: 4000, expected_total: 2000 }, 409);
  assert.deepEqual((await detail(open.id)).items, saved.items);
  assert.equal((await detail(open.id)).revision, saved.revision);
  close.amount_tendered = 2999;
  const held = await order(close);
  assert.equal(held.total_amount, 2999);
  assert.equal(held.revision, saved.revision + 1);
  assert.equal(held.payment_status, 'paid');
  assert.equal((await order(close)).receipt_number, held.receipt_number);
  await b('orders.php', { ...edit, action: 'cancel', revision: held.revision }, 409);
  assert.equal((await detail(open.id)).payments.length, 1);
  const voidable = await order({ action: 'create', items });
  await a('orders.php', {action:'set_status', id:voidable.id, status:'ready', revision:voidable.revision});
  const latest = (await a('orders.php?action=open')).orders.find(o => o.id === voidable.id);
  await b('orders.php', {action:'cancel', id:latest.id, revision:latest.revision});
  assert.equal((await detail(latest.id)).payment_status, 'void');
  console.log('PASS stale edits, locked checkout, rollback, receipt recovery and cancellation');

  const settings = { action: 'update_pos', tax_rate: 7.5, tax_inclusive: false, service_charge_rate: 0 };
  await a('settings.php', settings);
  const total = money.totals([{ unit_price: 1999, quantity: 1, is_taxable: true }], 'none', 0, settings).total;
  assert.equal(total, 2148.93);
  const vat = await order(create({ items: extra, amount_tendered: total, expected_total: total }));
  assert.equal(vat.total_amount, total);
  await refund(vat.id, { items: [line(vat), line(vat)] }, 422);
  assert.equal((await refund(vat.id, { items: [line(vat)] })).refund.amount, total);
  assert.equal((await lookup(vat.id)).refundable_amount, 0);
  const disc = await order(create({ discount_type: 'percent', discount_value: 20 }));
  assert.equal((await refund(disc.id, { items: [line(disc)] })).refund.amount, 860);
  await a('settings.php', { ...settings, service_charge_rate: 5 });
  const mixed = await order(create({ items: [{menu_item_id: 1, quantity: 3}, {menu_item_id: 3, quantity: 1}],
    discount_type: 'fixed', discount_value: 101.11, amount_tendered: 5000 }));
  const preview = await lookup(mixed.id);
  const quote = money.portion(money.cents(preview.items[0].remaining_amount), 1, 3) / 100;
  const part = await refund(mixed.id, { items: [line(mixed)] });
  assert.equal(part.refund.amount, quote);
  await refund(mixed.id, { amount: 10, expected_remaining: mixed.total_amount }, 409);
  await refund(mixed.id, { amount: 10 });
  await a('settings.php', { ...settings, tax_rate: 0 });
  await refund(mixed.id, { items: [line(mixed, 2), line(mixed, 1, 1)] });
  assert.equal((await lookup(mixed.id)).refundable_amount, 0);
  await a('settings.php', { ...settings, tax_inclusive: true });
  const inclusive = await order(create({}));
  assert.equal(inclusive.total_amount, 1000);
  assert.equal(inclusive.tax_amount, 69.77);
  await refund(inclusive.id, {full_refund:true});
  assert.equal((await lookup(inclusive.id)).items[0].remaining_qty, 0);
  console.log('PASS exact VAT, inclusive tax, discounted and mixed refunds, partial quantities, duplicate lines and service charges');
  return (await report()).summary.order_count;
}

async function desktop() {
  const tmp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tmp, 'bakori-qa-'));
  process.env.POS_DATA_DIR = root;
  const database = require('../desktop/server/db');
  const { DIRS } = require('../desktop/server/paths');
  const { DatabaseSync } = require('node:sqlite');
  let server;
  try {
    const db = database.initDb();
    const daily = () => path.join(DIRS.backups, fs.readdirSync(DIRS.backups).find(n => n.startsWith('restaurant_daily_')));
    function check(file, sales) {
      const restored = new DatabaseSync(file, { readOnly: true });
      try {
        assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
        assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM orders WHERE paid_at IS NOT NULL').get().n, sales);
        assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM (SELECT r.id FROM refunds r JOIN refund_items i ON i.refund_id=r.id GROUP BY r.id HAVING ROUND(SUM(i.amount),2) <> ROUND(r.amount,2))').get().n, 0);
      } finally { restored.close(); }
    }
    check(daily(), 0);
    const pwd = randomUUID();
    db.exec("INSERT INTO businesses(business_name,reg_number,phone,address,logo_path) VALUES ('Test','T','0','test',''); INSERT INTO pos_settings(business_id,tax_rate) VALUES (1,0); INSERT INTO menu_items(business_id,name,price,is_taxable) VALUES (1,'A',1000,1),(1,'B',1999,1),(1,'C',500,0)");
    db.prepare("INSERT INTO users(business_id,username,first_name,last_name,phone,email,password_hash) VALUES (1,'testadmin','A','B','0','test@example.invalid',?)").run(require('../desktop/server/helpers').hashPassword(pwd));
    const app = await require('../desktop/server/server').startServer(path.resolve(__dirname, '../public_html'));
    server = app.server;
    const count = await verify([app.baseUrl, app.baseUrl], pwd);
    check(database.createBackup(), count);
    database.closeDb();
    check(daily(), count);
    database.initDb();
    check(daily(), count);
    console.log('PASS fresh daily backup, WAL manual snapshot, close, restart and line amount reconciliation');
  } finally {
    if (server) server.close();
    database.closeDb();
    if (path.dirname(fs.realpathSync(root)) === tmp && path.basename(root).startsWith('bakori-qa-')) {
      fs.rmSync(root, {recursive:true});
    }
  }
}
module.exports = verify;
if (require.main === module) desktop().catch(e => { console.error(e); process.exitCode = 1; });
