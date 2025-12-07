const fs = require('fs');
const path = require('path');
const os = require('os');

const logsDir = path.join(__dirname, '..', 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// Configuration
const MAX_LOG_SIZE_MB = 50;           // Max size per log file before rotation
const MAX_LOG_FILES = 7;              // Keep last 7 days of logs
const STORAGE_ALERT_THRESHOLD = 0.90; // Alert when disk is 90% full
const STORAGE_CHECK_INTERVAL = 60000; // Check storage every minute

const LEVELS = {
  ERROR: 'ERROR',
  WARN: 'WARN',
  INFO: 'INFO',
  DEBUG: 'DEBUG'
};

// Track storage alert state to avoid spam
let lastStorageAlert = 0;
const STORAGE_ALERT_COOLDOWN = 3600000; // 1 hour between alerts

/**
 * Check disk storage and trigger alert if over threshold
 */
function checkStorageUsage() {
  try {
    // For Windows, we'll check the logs directory size as a proxy
    const logFiles = fs.readdirSync(logsDir);
    let totalSize = 0;

    for (const file of logFiles) {
      const filePath = path.join(logsDir, file);
      const stats = fs.statSync(filePath);
      totalSize += stats.size;
    }

    const totalSizeMB = totalSize / (1024 * 1024);
    const totalSizeGB = totalSize / (1024 * 1024 * 1024);

    // Alert if logs folder exceeds 1GB (sign of runaway logging)
    if (totalSizeGB > 1 && Date.now() - lastStorageAlert > STORAGE_ALERT_COOLDOWN) {
      lastStorageAlert = Date.now();
      const alertMsg = `⚠️ STORAGE ALERT: Logs folder is ${totalSizeGB.toFixed(2)}GB! Possible runaway logging.`;
      console.error('\x1b[41m\x1b[37m' + alertMsg + '\x1b[0m');

      // Also write to a separate alert log
      const alertFile = path.join(logsDir, 'ALERTS.log');
      fs.appendFileSync(alertFile, `[${new Date().toISOString()}] ${alertMsg}\n`);

      // Trigger alert system
      try {
        const { createAlert } = require('./alerts/alertService');
        createAlert({
          sourceName: 'System',
          alertType: 'storage_warning',
          message: `Logs folder is ${totalSizeGB.toFixed(2)}GB - possible runaway logging`,
          details: { logsGB: totalSizeGB, threshold: 1 }
        });
      } catch (e) {
        // Alert system not available yet
      }
    }

    return { totalSizeMB, totalSizeGB };
  } catch (error) {
    // Silently fail - don't break logging if storage check fails
    return null;
  }
}

/**
 * Rotate log file if it exceeds max size
 */
function rotateLogIfNeeded(logFile) {
  try {
    if (!fs.existsSync(logFile)) return;

    const stats = fs.statSync(logFile);
    const sizeMB = stats.size / (1024 * 1024);

    if (sizeMB >= MAX_LOG_SIZE_MB) {
      // Rename current file with timestamp
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const rotatedFile = logFile.replace('.log', `-${timestamp}.log`);
      fs.renameSync(logFile, rotatedFile);

      // Clean up old log files
      cleanupOldLogs();
    }
  } catch (error) {
    // Silently fail - don't break logging
  }
}

/**
 * Remove log files older than MAX_LOG_FILES days
 */
function cleanupOldLogs() {
  try {
    const files = fs.readdirSync(logsDir);
    const now = Date.now();
    const maxAge = MAX_LOG_FILES * 24 * 60 * 60 * 1000; // days to ms

    for (const file of files) {
      if (file === 'ALERTS.log') continue; // Keep alerts forever

      const filePath = path.join(logsDir, file);
      const stats = fs.statSync(filePath);

      if (now - stats.mtime.getTime() > maxAge) {
        fs.unlinkSync(filePath);
      }
    }
  } catch (error) {
    // Silently fail
  }
}

/**
 * Format message for file logging (detailed JSON)
 */
function formatFileMessage(level, message, meta = {}) {
  const timestamp = new Date().toISOString();
  const metaString = Object.keys(meta).length > 0
    ? ` | ${JSON.stringify(meta)}`
    : '';

  return `[${timestamp}] [${level}] ${message}${metaString}`;
}

/**
 * Format message for console (human-readable)
 */
function formatConsoleMessage(level, message, meta = {}) {
  const time = new Date().toLocaleTimeString();
  const module = meta.module || '';
  const workerId = meta.workerId || '';

  // Build a clean, readable message
  let parts = [];

  // Add worker ID if present
  if (workerId) {
    parts.push(`[${workerId}]`);
  } else if (module && module.includes('Worker')) {
    // Extract worker ID from module name like "Worker:worker-1"
    const match = module.match(/Worker[:\-](\S+)/);
    if (match) parts.push(`[${match[1]}]`);
  }

  // Add relevant context based on what's in meta
  if (meta.domain) {
    parts.push(`${meta.domain}`);
  } else if (meta.sourceId) {
    parts.push(`source:${meta.sourceId.slice(0, 8)}`);
  }

  // Add the main message
  parts.push(message);

  // Add key details inline (not as JSON blob)
  const extras = [];
  if (meta.stage) extras.push(`stage=${meta.stage}`);
  if (meta.status) extras.push(`status=${meta.status}`);
  if (meta.success !== undefined) extras.push(meta.success ? 'OK' : 'FAILED');
  if (meta.error && typeof meta.error === 'string') extras.push(`error="${meta.error}"`);
  if (meta.count !== undefined) extras.push(`count=${meta.count}`);
  if (meta.delayMs) extras.push(`waiting ${meta.delayMs/1000}s`);
  if (meta.port) extras.push(`port=${meta.port}`);
  if (meta.pid) extras.push(`pid=${meta.pid}`);
  if (meta.role) extras.push(`role=${meta.role}`);

  if (extras.length > 0) {
    parts.push(`(${extras.join(', ')})`);
  }

  return `${time} ${parts.join(' ')}`;
}

function writeToFile(level, message, meta) {
  const logFile = path.join(logsDir, `${new Date().toISOString().split('T')[0]}.log`);
  const formattedMessage = formatFileMessage(level, message, meta);

  // Check rotation before writing
  rotateLogIfNeeded(logFile);

  fs.appendFileSync(logFile, formattedMessage + '\n', 'utf8');
}

function logToConsole(level, message, meta) {
  const colors = {
    ERROR: '\x1b[31m',    // Red
    WARN: '\x1b[33m',     // Yellow
    INFO: '\x1b[36m',     // Cyan
    DEBUG: '\x1b[90m'     // Gray
  };
  const bold = '\x1b[1m';
  const reset = '\x1b[0m';

  // Level indicators
  const levelIcons = {
    ERROR: '❌',
    WARN: '⚠️ ',
    INFO: '→',
    DEBUG: '·'
  };

  const color = colors[level] || '';
  const icon = levelIcons[level] || '';
  const formattedMessage = formatConsoleMessage(level, message, meta);

  // Make errors and warnings stand out more
  if (level === 'ERROR') {
    console.log(`${color}${bold}${icon} ${formattedMessage}${reset}`);
  } else if (level === 'WARN') {
    console.log(`${color}${icon} ${formattedMessage}${reset}`);
  } else {
    console.log(`${color}${icon} ${formattedMessage}${reset}`);
  }
}

class Logger {
  constructor(module = 'NextBid') {
    this.module = module;
  }

  log(level, message, meta = {}) {
    const enrichedMeta = { module: this.module, ...meta };

    logToConsole(level, message, enrichedMeta);
    writeToFile(level, message, enrichedMeta);
  }

  error(message, meta) {
    this.log(LEVELS.ERROR, message, meta);
  }

  warn(message, meta) {
    this.log(LEVELS.WARN, message, meta);
  }

  info(message, meta) {
    this.log(LEVELS.INFO, message, meta);
  }

  debug(message, meta) {
    if (process.env.LOG_LEVEL === 'debug') {
      this.log(LEVELS.DEBUG, message, meta);
    }
  }
}

// Start periodic storage check
setInterval(checkStorageUsage, STORAGE_CHECK_INTERVAL);

// Run initial check on startup
checkStorageUsage();

module.exports = { Logger, checkStorageUsage };
