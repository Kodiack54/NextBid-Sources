/**
 * Alert Routes
 *
 * Express routes for the alerts ticketing system.
 * Mount from admin/server.js: app.use('/alerts', require('../shared/alerts/routes'))
 */

const express = require('express');
const router = express.Router();
const alertService = require('./alertService');
const { Logger } = require('../logger');

const logger = new Logger('AlertRoutes');

/**
 * GET /alerts - Display alerts ticketing page
 */
router.get('/', async (req, res) => {
  try {
    const showHistory = req.query.history === 'true';
    const tradelineInfo = req.app.locals.tradelineInfo;
    const tradeline = req.app.locals.tradeline;

    // Get active alerts
    const activeAlerts = await alertService.getActiveAlerts();

    // Get alert history if requested
    let historyAlerts = [];
    if (showHistory) {
      historyAlerts = await alertService.getAlertHistory(50);
    }

    // Get counts for badges
    const counts = await alertService.getAlertCounts();

    res.render('alerts', {
      activeAlerts,
      historyAlerts,
      counts,
      showHistory,
      tradelineInfo,
      tradeline,
      currentPage: 'alerts'
    });
  } catch (error) {
    logger.error('Alerts page error', { error: error.message });
    res.render('alerts', {
      activeAlerts: [],
      historyAlerts: [],
      counts: { error: 0, warning: 0, info: 0, total: 0 },
      showHistory: false,
      tradelineInfo: req.app.locals.tradelineInfo,
      tradeline: req.app.locals.tradeline,
      currentPage: 'alerts'
    });
  }
});

/**
 * POST /alerts/:id/resolve - Resolve a single alert
 */
router.post('/:id/resolve', async (req, res) => {
  try {
    const { id } = req.params;
    const { resolved_by, resolution_notes } = req.body;

    await alertService.resolveAlert(id, resolved_by || 'admin', resolution_notes);
    logger.info(`Alert ${id} resolved`, { resolved_by, resolution_notes });

    res.redirect('/alerts');
  } catch (error) {
    logger.error('Resolve alert error', { error: error.message });
    res.redirect('/alerts?error=Failed to resolve alert');
  }
});

/**
 * POST /alerts/resolve-source - Bulk resolve alerts by source
 */
router.post('/resolve-source', async (req, res) => {
  try {
    const { source_name, alert_type, resolved_by, resolution_notes } = req.body;

    const resolved = await alertService.resolveAlertsBySource(
      source_name,
      alert_type || null,
      resolved_by || 'admin',
      resolution_notes
    );

    logger.info(`Bulk resolved ${resolved.length} alerts for ${source_name}`);
    res.redirect('/alerts');
  } catch (error) {
    logger.error('Bulk resolve error', { error: error.message });
    res.redirect('/alerts?error=Failed to resolve alerts');
  }
});

/**
 * API: GET /alerts/api/counts - Get alert counts (for header badges)
 */
router.get('/api/counts', async (req, res) => {
  try {
    const counts = await alertService.getAlertCounts();
    res.json(counts);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * API: GET /alerts/api/active - Get active alerts as JSON
 */
router.get('/api/active', async (req, res) => {
  try {
    const alerts = await alertService.getActiveAlerts();
    res.json(alerts);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
