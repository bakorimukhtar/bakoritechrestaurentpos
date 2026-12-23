'use strict';
// Opt-in XAMPP integration test. Uses only a newly created, isolated local schema.
const { spawn, execFileSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const verify = require('./checkout');
const db = 'bakori_qa_' + randomBytes(12).toString('hex');
const env = { ...process.env, POS_DB_NAME: db, POS_DB_HOST: '127.0.0.1', QA_PASSWORD: randomUUID() };
const options = { env, windowsHide: true, cwd: path.resolve(__dirname, '..'), encoding: 'utf8' };
const sql = program => execFileSync('php', ['-r', `
  $test = getenv("POS_DB_NAME");
  if (!preg_match('/^bakori_qa_[0-9a-f]{24}$/D', $test)) exit(2);
  putenv("POS_DB_NAME=information_schema");
  $pdo = require 'config.php';
  ${program}`], options).trim();

async function main() {
  const servers = [];
  assert.equal(sql('$pdo->exec("CREATE DATABASE $test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"); echo "created";'), 'created');
  try {
    assert.equal(sql(`
      $pdo->exec("USE $test");
      $source = file_get_contents('database/schema.sql');
      $schema = substr($source, strpos($source, '-- 1. Businesses'));
      if (preg_match('/\\b(?:USE|DATABASE)\\b/i', $schema)) exit(3);
      // Simulate the old schema, then upgrade twice to check repeatability.
      $schema = preg_replace('/^.*(?:checkout_key|checkout_hash|revision).*$/m', '', $schema);
      foreach(explode(';', $schema) as $statement) if(trim($statement) !== '') $pdo->exec($statement);
      $pdo->exec("INSERT INTO businesses(business_name,reg_number,phone,address,logo_path) VALUES ('Test','T','0','test','')");
      $pdo->exec("INSERT INTO pos_settings(business_id,tax_rate) VALUES (1,0)");
      $pdo->exec("INSERT INTO menu_items(business_id,name,price,is_taxable) VALUES (1,'A',1000,1),(1,'B',1999,1),(1,'C',500,0)");
      $pdo->prepare("INSERT INTO users(business_id,username,first_name,last_name,phone,email,password_hash) VALUES (1,'testadmin','A','B','0','test@example.invalid',?)")->execute([password_hash(getenv('QA_PASSWORD'), PASSWORD_DEFAULT)]);
      echo "ready";
    `), 'ready');
    for (let i=0; i<2; i++) assert.match(execFileSync('php', ['database/upgrade-1.0.6.php'], options), /schema ready/);
    const urls = [];
    for (let i=0; i<2; i++) {
      const probe = net.createServer();
      await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
      const address = '127.0.0.1:' + probe.address().port;
      await new Promise(resolve => probe.close(resolve));
      const server = spawn('php', ['-S', address, '-t', 'public_html'], { ...options, stdio: ['ignore','ignore','pipe'] });
      servers.push(server);
      server.stderr.on('data', data => { if (/error|warning|exception/i.test(String(data))) console.error(String(data)); });
      const url = 'http://' + address;
      for (let n=0; n<50; n++) {
        if (server.exitCode !== null) throw Error('PHP test server failed');
        try { if ((await fetch(url + '/js/pos-money.js')).ok) break; } catch (_) {}
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      urls.push(url);
    }
    await verify(urls, env.QA_PASSWORD);
    assert.equal(sql(`$pdo->exec("USE $test");
      echo $pdo->query("SELECT COUNT(*) FROM (SELECT r.id FROM refunds r JOIN refund_items i ON i.refund_id=r.id GROUP BY r.id, r.amount HAVING SUM(i.amount) <> r.amount) t")->fetchColumn();`), '0');
    console.log('PASS two PHP workers, MySQL migration and refund line reconciliation');
  } finally {
    for (const server of servers) server.kill();
    assert.equal(sql('$pdo->exec("DROP DATABASE $test"); echo "clean";'), 'clean');
    console.log('Removed isolated test schema.');
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
