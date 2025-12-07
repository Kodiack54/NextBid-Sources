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

function formatMessage(level, message, meta = {}) {
  const timestamp = new Date().toISOString();
  const metaString = Object.keys(meta).length > 0
    ? ` | ${JSON.stringify(meta)}`
    : '';

  return `[${timestamp}] [${level}] ${message}${metaString}`;
}

function writeToFile(level, message, meta) {
  const logFile = path.join(logsDir, `${new Date().toISOString().split('T')[0]}.log`);
  const formattedMessage = formatMessage(level, message, meta);

  // Check rotation before writing
  rotateLogIfNeeded(logFile);

  fs.appendFileSync(logFile, formattedMessage + '\n', 'utf8');
}

function logToConsole(level, message, meta) {
  const colors = {
    ERROR: '\x1b[31m',
    WARN: '\x1b[33m',
    INFO: '\x1b[36m',
    DEBUG: '\x1b[90m'
  };
  const reset = '\x1b[0m';

  const color = colors[level] || '';
  const formattedMessage = formatMessage(level, message, meta);

  console.log(`${color}${formattedMessage}${reset}`);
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
