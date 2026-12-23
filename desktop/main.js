'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('fs');
const path = require('path');

const { DATA_ROOT, DB_PATH, appendLog } = require('./server/paths');
const { createBackup, closeDb } = require('./server/db');
const { startServer } = require('./server/server');

let mainWindow = null;
let localServer = null;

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
