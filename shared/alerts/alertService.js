/**
 * Alert Service
 *
 * CRUD operations for the alerts table.
 * Uses tradeline-prefixed tables via shared/db.js
 */

const { from } = require('../db');
const { Logger } = require('../logger');

const logger = new Logger('AlertService');

/**
 * Alert types and their default severities
 */
const ALERT_TYPES = {
  category_failure: { severity: 'warning', title: 'Category Selection Issue' },
  discovery_failed: { severity: 'error', title: 'Discovery Failed' },
  api_error: { severity: 'error', title: 'API Error' },
  funds_low: { severity: 'warning', title: 'API Funds Low' },
  stage2_failed: { severity: 'error', title: 'Stage 2 Failed' },
  stage3_failed: { severity: 'error', title: 'Stage 3 Failed' },
  stage4_failed: { severity: 'error', title: 'Stage 4 Failed' },
  stale_opportunities: { severity: 'warning', title: 'Stale Opportunities' },
  source_offline: { severity: 'error', title: 'Source Offline' },
  config_error: { severity: 'error', title: 'Configuration Error' },
  storage_warning: { severity: 'error', title: 'Storage Warning' }
};

/**
 * Create or update an alert
 * Uses alert_key for deduplication - if active alert exists with same key, updates it
 */
async function createAlert({ sourceName, alertType, message, details = null, severity = null }) {
  const typeConfig = ALERT_TYPES[alertType] || { severity: 'warning', title: alertType };
  const alertSeverity = severity || typeConfig.severity;
  const title = typeConfig.title;

  // Generate dedup key: type:source:date
  const today = new Date().toISOString().split('T')[0];
  const alertKey = `${alertType}:${sourceName}:${today}`;

  try {
    // Check for existing active alert with same key
    const { data: existing } = await from('alerts')
      .select('id')
      .eq('alert_key', alertKey)
      .is('resolved_at', null)
      .maybeSingle();

    if (existing) {
      // Update existing alert
      const { data, error } = await from('alerts')
        .update({
          message,
          details,
          severity: alertSeverity,
          created_at: new Date().toISOString() // Refresh timestamp
        })
        .eq('id', existing.id)
        .select()
        .single();

      if (error) throw error;
      logger.info(`Updated existing alert: ${alertKey}`);
      return data;
    }

    // Create new alert
    const { data, error } = await from('alerts')
      .insert({
        source_name: sourceName,
        alert_type: alertType,
        severity: alertSeverity,
        title,
        message,
        details,
        alert_key: alertKey
      })
      .select()
      .single();

    if (error) throw error;
    logger.info(`Created alert: ${title} for ${sourceName}`);
    return data;

  } catch (error) {
    logger.error('Failed to create alert', { error: error.message, sourceName, alertType });
    throw error;
  }
}

/**
 * Get all active (unresolved) alerts
 */
async function getActiveAlerts() {
  try {
    const { data, error } = await from('alerts')
      .select('*')
      .is('resolved_at', null)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data || [];

  } catch (error) {
    logger.error('Failed to get active alerts', { error: error.message });
    return [];
  }
}

/**
 * Get alerts by source
 */
async function getAlertsBySource(sourceName, includeResolved = false) {
  try {
    let query = from('alerts')
      .select('*')
      .eq('source_name', sourceName)
      .order('created_at', { ascending: false });

    if (!includeResolved) {
      query = query.is('resolved_at', null);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data || [];

  } catch (error) {
    logger.error('Failed to get alerts by source', { error: error.message, sourceName });
    return [];
  }
}

/**
 * Resolve/dismiss an alert
 */
async function resolveAlert(alertId, resolvedBy, resolutionNotes = null) {
  try {
    const { data, error } = await from('alerts')
      .update({
        resolved_at: new Date().toISOString(),
        resolved_by: resolvedBy,
        resolution_notes: resolutionNotes
      })
      .eq('id', alertId)
      .select()
      .single();

    if (error) throw error;
    logger.info(`Resolved alert ${alertId} by ${resolvedBy}`);
    return data;

  } catch (error) {
    logger.error('Failed to resolve alert', { error: error.message, alertId });
    throw error;
  }
}

/**
 * Bulk resolve alerts by source (e.g., after fixing config)
 */
async function resolveAlertsBySource(sourceName, alertType, resolvedBy, resolutionNotes = null) {
  try {
    let query = from('alerts')
      .update({
        resolved_at: new Date().toISOString(),
        resolved_by: resolvedBy,
        resolution_notes: resolutionNotes
      })
      .eq('source_name', sourceName)
      .is('resolved_at', null);

    if (alertType) {
      query = query.eq('alert_type', alertType);
    }

    const { data, error } = await query.select();
    if (error) throw error;

    logger.info(`Resolved ${data?.length || 0} alerts for ${sourceName}`);
    return data || [];

  } catch (error) {
    logger.error('Failed to bulk resolve alerts', { error: error.message, sourceName });
    throw error;
  }
}

/**
 * Get alert history (resolved alerts) for audit trail
 */
async function getAlertHistory(limit = 100, offset = 0) {
  try {
    const { data, error } = await from('alerts')
      .select('*')
      .not('resolved_at', 'is', null)
      .order('resolved_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;
    return data || [];

  } catch (error) {
    logger.error('Failed to get alert history', { error: error.message });
    return [];
  }
}

/**
 * Get alert counts by severity (for dashboard badges)
 */
async function getAlertCounts() {
  try {
    const { data, error } = await from('alerts')
      .select('severity')
      .is('resolved_at', null);

    if (error) throw error;

    const counts = { error: 0, warning: 0, info: 0, total: 0 };
    (data || []).forEach(alert => {
      counts[alert.severity] = (counts[alert.severity] || 0) + 1;
      counts.total++;
    });

    return counts;

  } catch (error) {
    logger.error('Failed to get alert counts', { error: error.message });
    return { error: 0, warning: 0, info: 0, total: 0 };
  }
}

/**
 * Auto-resolve stale alerts (older than X days)
 * Called by cleanup cron job
 */
async function autoResolveStaleAlerts(daysOld = 7) {
  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysOld);

    const { data, error } = await from('alerts')
      .update({
        resolved_at: new Date().toISOString(),
        resolved_by: 'system',
        resolution_notes: `Auto-resolved after ${daysOld} days`
      })
      .is('resolved_at', null)
      .lt('created_at', cutoff.toISOString())
      .select();

    if (error) throw error;

    if (data?.length > 0) {
      logger.info(`Auto-resolved ${data.length} stale alerts`);
    }
    return data || [];

  } catch (error) {
    logger.error('Failed to auto-resolve stale alerts', { error: error.message });
    return [];
  }
}

module.exports = {
  ALERT_TYPES,
  createAlert,
  getActiveAlerts,
  getAlertsBySource,
  resolveAlert,
  resolveAlertsBySource,
  getAlertHistory,
  getAlertCounts,
  autoResolveStaleAlerts
};
