'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');

const { DATA_ROOT, DB_PATH, appendLog } = require('./server/paths');
const { createBackup, closeDb } = require('./server/db');
const { startServer } = require('./server/server');

const GITHUB_OWNER = 'bakorimukhtar';
const GITHUB_REPO = 'bakoritechrestaurentpos';

let mainWindow = null;
let localServer = null;
let localBaseUrl = '';

// Prevent multiple simultaneous POS instances
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getPublicHtmlDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'public_html');
  }
  return path.resolve(__dirname, '..', 'public_html');
}

function getAppIconPath() {
  const candidates = [
    path.join(__dirname, 'build', 'icon.ico'),
    path.join(getPublicHtmlDir(), 'assets', 'icon.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function createMainWindow() {
  const publicDir = getPublicHtmlDir();
  const { server, baseUrl } = await startServer(publicDir);
  localServer = server;
  localBaseUrl = baseUrl;

  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 380,
    minHeight: 600,
    backgroundColor: '#0c0c0c',
    title: 'Bakori Restaurant POS',
    icon: getAppIconPath(),
    fullscreen: true,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.setFullScreen(true);
    mainWindow.show();
    mainWindow.focus();
  });

  // Allow F11 fullscreen and F5/Ctrl+R reload
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r')) {
      mainWindow.webContents.reload();
      event.preventDefault();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(baseUrl)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(baseUrl + '/');
}

// ---------- IPC Handlers ----------
ipcMain.handle('pos:getInfo', () => ({
  isDesktop: true,
  version: app.getVersion(),
  dataDir: DATA_ROOT,
  dbPath: DB_PATH,
}));

ipcMain.handle('pos:openDataFolder', async () => {
  const err = await shell.openPath(DATA_ROOT);
  return { success: !err, error: err || null };
});

ipcMain.handle('pos:backupNow', () => {
  const filePath = createBackup('manual');
  return { success: true, filePath };
});

ipcMain.handle('pos:getPrinters', async event => {
  try {
    const printers = await event.sender.getPrintersAsync();
    return printers.map(p => ({
      name: p.name,
      displayName: p.displayName || p.name,
      isDefault: Boolean(p.isDefault),
    }));
  } catch (err) {
    return [];
  }
});

ipcMain.handle('pos:savePdf', async (event, defaultFileName) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const safeName = String(defaultFileName || 'Sales_Report.pdf').replace(/[<>:"/\\|?*]+/g, '_');

  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Save Report as PDF',
    defaultPath: path.join(app.getPath('documents'), safeName),
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });

  if (canceled || !filePath) {
    return { success: false, canceled: true };
  }

  const pdfBuffer = await event.sender.printToPDF({
    pageSize: 'A4',
    printBackground: true,
    landscape: false,
    margins: {
      top: 0.4,
      bottom: 0.4,
      left: 0.4,
      right: 0.4,
    },
  });

  fs.writeFileSync(filePath, pdfBuffer);
  return { success: true, filePath };
});

ipcMain.handle('pos:toggleFullscreen', event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  const next = !win.isFullScreen();
  win.setFullScreen(next);
  return next;
});

ipcMain.handle('pos:isFullscreen', event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? win.isFullScreen() : false;
});

ipcMain.handle('pos:quit', () => {
  app.quit();
});

// Dedicated offscreen thermal receipt printing (exact 80mm/58mm sizing, silent when printer is set)
ipcMain.handle('pos:printReceipt', async (_event, payload = {}) => {
  const receiptHtml = String(payload.html || '');
  const deviceName = String(payload.printerName || '').trim();
  const paperWidth = payload.paperWidth === '58mm' ? '58mm' : '80mm';
  const widthPx = paperWidth === '58mm' ? 220 : 304;
  const widthMicrons = paperWidth === '58mm' ? 58000 : 80000;

  if (!receiptHtml) {
    return { success: false, error: 'Empty receipt content.' };
  }

  const printWin = new BrowserWindow({
    width: widthPx,
    height: 700,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const fullDoc = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<base href="${localBaseUrl}/pos/pages/">
<style>
  @page { size: ${paperWidth} auto; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: "Segoe UI", Arial, sans-serif;
    color: #000;
    background: #fff;
    width: ${paperWidth};
    padding: 3mm 2.5mm;
    font-size: 11px;
    line-height: 1.38;
  }
  .receipt-paper { border: 0 !important; padding: 0 !important; max-width: 100% !important; width: 100% !important; }
  .receipt-center { text-align: center; }
  .receipt-logo { max-height: 46px; max-width: 130px; object-fit: contain; margin: 0 auto 6px; display: block; }
  .receipt-hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  .receipt-row { display: flex; justify-content: space-between; gap: 8px; }
  .receipt-row.bold { font-weight: 800; font-size: 13px; }
  .num { font-variant-numeric: tabular-nums; }
</style>
</head>
<body>${receiptHtml}</body>
</html>`;

  try {
    await printWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(fullDoc));
    // Wait briefly for logo images to decode cleanly
    await printWin.webContents.executeJavaScript(`
      Promise.all(Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; })))
    `);

    const contentHeightPx = await printWin.webContents.executeJavaScript('document.body.scrollHeight');
    const heightMicrons = Math.max(80000, Math.ceil(contentHeightPx * 265) + 12000);

    return await new Promise(resolve => {
      const opts = {
        silent: Boolean(deviceName),
        printBackground: true,
        margins: { marginType: 'none' },
        pageSize: { width: widthMicrons, height: heightMicrons },
      };
      if (deviceName) opts.deviceName = deviceName;

      printWin.webContents.print(opts, (success, failureReason) => {
        try { printWin.destroy(); } catch (_) {}
        resolve({ success, printer: deviceName || 'Dialog', error: failureReason || null });
      });
    });
  } catch (err) {
    try { printWin.destroy(); } catch (_) {}
    return { success: false, error: err.message };
  }
});

// GitHub Releases Update Checker & Seamless In-Place Downloader
function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function fetchJsonHttps(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Bakori-Restaurant-POS' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(fetchJsonHttps(res.headers.location));
      }
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
  });
}

function downloadFileHttps(url, destPath) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Bakori-Restaurant-POS' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(downloadFileHttps(res.headers.location, destPath));
      }
      if (res.statusCode !== 200) return reject(new Error(`Download failed (HTTP ${res.statusCode})`));
      const ws = fs.createWriteStream(destPath);
      res.pipe(ws);
      ws.on('finish', () => ws.close(() => resolve(destPath)));
      ws.on('error', reject);
    });
    req.on('error', reject);
  });
}

ipcMain.handle('pos:checkForUpdates', async () => {
  const currentVersion = app.getVersion();
  try {
    const rel = await fetchJsonHttps(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`);
    const latestVersion = String(rel.tag_name || '').replace(/^v/i, '');
    const exeAsset = (rel.assets || []).find(a => /\.exe$/i.test(a.name || ''));
    const hasUpdate = Boolean(latestVersion && exeAsset && compareSemver(latestVersion, currentVersion) > 0);
    return {
      success: true,
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      hasUpdate,
      downloadUrl: exeAsset ? exeAsset.browser_download_url : null,
      assetName: exeAsset ? exeAsset.name : null,
      releaseUrl: rel.html_url || null,
    };
  } catch (err) {
    return { success: false, currentVersion, error: err.message };
  }
});

ipcMain.handle('pos:downloadAndInstallUpdate', async (_event, payload = {}) => {
  const url = String(payload.downloadUrl || '');
  const assetName = String(payload.assetName || 'Bakori-Restaurant-POS-Update.exe').replace(/[<>:"/\\|?*]+/g, '_');
  if (!url.startsWith('https://github.com/')) {
    return { success: false, error: 'Invalid update URL.' };
  }
  try {
    createBackup('pre-update');
    const dest = path.join(os.tmpdir(), assetName);
    await downloadFileHttps(url, dest);

    const stat = fs.statSync(dest);
    if (!stat.isFile() || stat.size < 1024 * 1024) {
      throw new Error('Downloaded installer appears incomplete. Please try again.');
    }

    // Use ShellExecuteEx via Electron shell.openPath so Windows UAC elevation works
    // cleanly for perMachine NSIS installers (child_process.spawn fails with EACCES).
    const openErr = await shell.openPath(dest);
    if (openErr) {
      shell.showItemInFolder(dest);
      return { success: false, error: openErr };
    }

    setTimeout(() => app.quit(), 600);
    return { success: true };
  } catch (err) {
    appendLog('ERROR', `Update install failed: ${err.message}`);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:printSilent', (event, deviceName) => {
  return new Promise(resolve => {
    const opts = { printBackground: true };
    if (deviceName && String(deviceName).trim() !== '') {
      opts.silent = true;
      opts.deviceName = String(deviceName).trim();
    } else {
      opts.silent = false;
    }
    event.sender.print(opts, (success, failureReason) => {
      resolve({ success, error: failureReason || null });
    });
  });
});

// ---------- App Lifecycle ----------
app.whenReady().then(async () => {
  try {
    await createMainWindow();
  } catch (err) {
    appendLog('FATAL', `Startup failed: ${err.stack || err.message}`);
    dialog.showErrorBox('Bakori Restaurant POS - Startup Error', err.message || String(err));
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (localServer) {
    try { localServer.close(); } catch (_) {}
    localServer = null;
  }
  closeDb();
});
