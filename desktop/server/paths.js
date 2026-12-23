'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

/**
 * Resolves the shared application data folder in C:\ProgramData\Bakori Tech\Restaurant POS\
 * (same pattern as Copper POS's C:\ProgramData\NCH Software\Copper\).
 * Automatically falls back to %LOCALAPPDATA% only if ProgramData is not writable.
 */
function resolveDataRoot() {
  if (process.env.POS_DATA_DIR) {
    return path.resolve(process.env.POS_DATA_DIR);
  }

  const programData = process.env.PROGRAMDATA || 'C:\\ProgramData';
  const primary = path.join(programData, 'Bakori Tech', 'Restaurant POS');

  try {
    fs.mkdirSync(primary, { recursive: true });
    const probe = path.join(primary, '.write_probe');
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return primary;
  } catch (err) {
    const fallbackBase = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const fallback = path.join(fallbackBase, 'Bakori Tech', 'Restaurant POS');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

const DATA_ROOT = resolveDataRoot();
const DIRS = {
  root: DATA_ROOT,
  database: path.join(DATA_ROOT, 'database'),
  uploads: path.join(DATA_ROOT, 'uploads'),
  logos: path.join(DATA_ROOT, 'uploads', 'logos'),
  menuUploads: path.join(DATA_ROOT, 'uploads', 'menu'),
  backups: path.join(DATA_ROOT, 'backups'),
  logs: path.join(DATA_ROOT, 'logs'),
};

function ensureDirectories() {
  for (const dir of Object.values(DIRS)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const DB_PATH = path.join(DIRS.database, 'restaurant.db');
const LOG_PATH = path.join(DIRS.logs, 'app.log');

function appendLog(level, message) {
  try {
    ensureDirectories();
    const line = `[${new Date().toISOString()}] [${level}] ${message}${os.EOL}`;
    fs.appendFileSync(LOG_PATH, line, 'utf8');
  } catch (_) {
    // Ignore log write failures
  }
}

module.exports = {
  DATA_ROOT,
  DIRS,
  DB_PATH,
  LOG_PATH,
  ensureDirectories,
  appendLog,
};
