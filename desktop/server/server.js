'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const { DIRS, appendLog } = require('./paths');
const { initDb } = require('./db');
const h = require('./helpers');

const routes = {
  '/api/auth.php': require('./routes/auth'),
  '/api/menu.php': require('./routes/menu'),
  '/api/tables.php': require('./routes/tables'),
  '/api/orders.php': require('./routes/orders'),
  '/api/transactions.php': require('./routes/transactions'),
  '/api/refunds.php': require('./routes/refunds'),
  '/api/reports.php': require('./routes/reports'),
  '/api/settings.php': require('./routes/settings'),
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function serveStaticFile(res, rootDir, relPath) {
  const safeRel = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let fullPath = path.join(rootDir, safeRel);

  if (!fullPath.startsWith(path.resolve(rootDir))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
    fullPath = path.join(fullPath, 'index.html');
  }

  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(fullPath);

  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache, no-store, must-revalidate',
  });
  fs.createReadStream(fullPath).pipe(res);
}

function startServer(publicHtmlDir) {
  initDb();

  const server = http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(parsedUrl.pathname);
      const method = (req.method || 'GET').toUpperCase();

      // 1. API routes
      if (routes[pathname]) {
        const query = Object.fromEntries(parsedUrl.searchParams.entries());
        const { fields, files } = method === 'POST' ? await h.parseRequestBody(req) : { fields: {}, files: {} };
        routes[pathname](req, res, method, query, fields, files);
        return;
      }

      // 2. Uploaded business logos & menu images served directly from ProgramData
      if (pathname.startsWith('/uploads/')) {
        serveStaticFile(res, DIRS.uploads, pathname.slice('/uploads/'.length));
        return;
      }

      // 3. Static frontend UI from bundled public_html
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      serveStaticFile(res, publicHtmlDir, rel);
    } catch (err) {
      if (err instanceof h.ApiError) {
        h.sendJson(res, { success: false, message: err.message, ...err.extra }, err.status);
        return;
      }
      appendLog('ERROR', `${req.method} ${req.url} -> ${err.stack || err.message}`);
      h.sendJson(res, { success: false, message: 'Internal server error.' }, 500);
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      appendLog('INFO', `Local POS server listening at ${baseUrl}`);
      resolve({ server, port: addr.port, baseUrl });
    });
  });
}

module.exports = { startServer };
