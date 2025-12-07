/**
 * Worker Process - Entry Point
 *
 * A worker is a simple agent that:
 * 1. Polls for sources ready for its stage
 * 2. Claims a source
 * 3. Runs the appropriate stage
 * 4. Releases the source
 * 5. Repeats
 *
 * Each worker runs on its own port (10098, 20098, 30098, etc.)
 * Workers don't pull sources through all stages - each stage is a separate session.
 *
 * Usage:
 *   node worker/index.js --id worker-1 --port 10098
 */

require('dotenv').config();
const express = require('express');
const { Logger } = require('../shared/logger');
const { from } = require('../shared/nbs-db');
const { appendActivityLog } = require('../shared/activityLog');
const { WorkerWebSocketClient } = require('./websocket');
const { setHeadless, isHeadless } = require('../shared/browser');

// Stages
const validationStage = require('../stages/validation');
const navigationStage = require('../stages/navigation');

// Parse command line args
const args = process.argv.slice(2);
const getArg = (name, defaultVal) => {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : defaultVal;
};

const WORKER_ID = getArg('id', `worker-${Date.now()}`);
const PORT = parseInt(getArg('port', process.env.WORKER_BASE_PORT || 10098));
const ADMIN_URL = process.env.ADMIN_WS_URL || 'ws://localhost:3098';

const logger = new Logger(`Worker:${WORKER_ID}`);

// State
let isRunning = false;
let isBusy = false;
let currentSource = null;
let pollInterval = null;
let wsClient = null;

// Supervisor assignment state
// null = auto (pick any work), 'manual' = paused for user testing
// 'validation', 'navigation', 'learning', 'extraction' = only work on that stage
let supervisorRole = null;

// Watch mode - when true, browser is visible so user can see what worker is doing
let watching = false;

// Express server for health checks and manual control
const app = express();
app.use(express.json());

/**
 * Health check endpoint
 */
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    workerId: WORKER_ID,
    isBusy,
    currentSource: currentSource?.domain || null,
    uptime: process.uptime(),
    timestamp: Date.now()
  });
});

/**
 * Status endpoint
 */
app.get('/status', (req, res) => {
  res.json({
    workerId: WORKER_ID,
    isRunning,
    isBusy,
    supervisorRole,
    watching,
    currentSource: currentSource ? {
      id: currentSource.id,
      domain: currentSource.domain,
      status: currentSource.status
    } : null
  });
});

/**
 * Pause worker
 */
app.post('/pause', (req, res) => {
  logger.info('Pause requested via API');
  isRunning = false;
  res.json({ success: true, isRunning });
});

/**
 * Resume worker
 */
app.post('/resume', (req, res) => {
  logger.info('Resume requested via API');
  isRunning = true;
  res.json({ success: true, isRunning });
});

/**
 * Map source status to the stage that should run
 */
function getStageForStatus(status) {
  switch (status) {
    case 'queued':
      return { stage: validationStage, name: 'validation' };
    case 'queued_navigation':
      return { stage: navigationStage, name: 'navigation' };
    // Future stages:
    // case 'queued_learning':
    //   return { stage: learningStage, name: 'learning' };
    // case 'queued_extraction':
    //   return { stage: extractionStage, name: 'extraction' };
    default:
      return null;
  }
}

/**
 * Fetch next source ready for processing
 * Respects supervisor role assignment
 */
async function fetchNextSource() {
  // If assigned to 'manual' role, don't pick up any work
  if (supervisorRole === 'manual') {
    logger.debug('Worker in manual mode - not picking up work');
    return null;
  }

  // Map supervisor role to source status (queued_* statuses from supervisor)
  const roleToStatus = {
    validation: 'queued',
    navigation: 'queued_navigation',
    learning: 'queued_learning',
    extraction: 'queued_extraction'
  };

  // All processable statuses in priority order (earlier stages first)
  const processableStatuses = ['queued', 'queued_navigation', 'queued_learning', 'queued_extraction'];

  // Determine which status(es) to look for
  // SUPERVISOR HAS FULL CONTROL - workers only work when assigned a role
  if (!supervisorRole || !roleToStatus[supervisorRole]) {
    // No role assigned by supervisor - worker stays idle
    logger.debug('No supervisor role assigned - not picking up work');
    return null;
  }

  // Supervisor assigned a specific role - only pick that stage
  const targetStatuses = [roleToStatus[supervisorRole]];

  try {
    // Get oldest source with any target status
    const { data, error } = await from('nextsource_candidate_sources')
      .select('*')
      .in('status', targetStatuses)
      .order('updated_at', { ascending: true })
      .limit(1);

    if (error) {
      if (error.code === '42P01') {
        logger.debug('Candidate sources table not found');
        return null;
      }
      throw error;
    }

    if (!data || data.length === 0) {
      return null;
    }

    return data[0];

  } catch (error) {
    logger.error('Error fetching source', { error: error.message });
    return null;
  }
}

/**
 * Claim a source for processing
 */
async function claimSource(source) {
  // Double-check the source status matches current role assignment
  // This prevents race conditions where assignment changes between fetch and claim
  const roleToStatus = {
    validation: 'queued',
    navigation: 'queued_navigation',
    learning: 'queued_learning',
    extraction: 'queued_extraction'
  };

  if (supervisorRole && roleToStatus[supervisorRole]) {
    const expectedStatus = roleToStatus[supervisorRole];
    if (source.status !== expectedStatus) {
      logger.info('Skipping claim - role changed', {
        sourceId: source.id,
        sourceStatus: source.status,
        expectedStatus,
        supervisorRole
      });
      return false;
    }
  }

  try {
    const { error } = await from('nextsource_candidate_sources')
      .update({
        worker_id: WORKER_ID,
        updated_at: new Date().toISOString()
      })
      .eq('id', source.id)
      .eq('status', source.status); // Ensure still claimable

    if (error) {
      logger.error('Failed to claim source', { error: error.message });
      return false;
    }

    // Log the claim
    await appendActivityLog(source.id, 'claimed', WORKER_ID, {
      previous_status: source.status
    });

    logger.info('Source claimed', {
      sourceId: source.id,
      domain: source.domain,
      status: source.status
    });

    return true;

  } catch (error) {
    logger.error('Error claiming source', { error: error.message });
    return false;
  }
}

// Delay helper
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Time to wait between completing one task and claiming the next
// This gives the dashboard time to reflect the completed state
const DELAY_BETWEEN_TASKS_MS = 30000;

/**
 * Process a source through its current stage
 * Flow: claim → do → complete → release
 */
async function processSource(source) {
  const stageInfo = getStageForStatus(source.status);

  if (!stageInfo) {
    logger.warn('No stage for status', { status: source.status });
    // Release the source back to queue since we can't process it
    await releaseSource(source.id);
    return;
  }

  // Send status update: working on this task
  if (wsClient) {
    wsClient.sendStatus({
      state: stageInfo.name.toUpperCase(),
      currentTask: {
        source_id: source.id,
        source_name: source.display_name || source.name,
        url: source.initial_url || source.domain
      },
      supervisorRole,
      watching
    });
  }

  logger.info('Starting stage', {
    stage: stageInfo.name,
    sourceId: source.id,
    domain: source.domain
  });

  try {
    const result = await stageInfo.stage.run(source, WORKER_ID);

    logger.info('Stage complete', {
      stage: stageInfo.name,
      sourceId: source.id,
      success: result.success,
      status: result.status
    });

    // Release the source (clear worker_id) - the stage already updated status
    await releaseSource(source.id);

    // Send status update: idle
    if (wsClient) {
      wsClient.sendStatus({
        state: 'IDLE',
        currentTask: null,
        supervisorRole,
        watching
      });
    }

  } catch (error) {
    logger.error('Stage failed', {
      stage: stageInfo.name,
      sourceId: source.id,
      error: error.message
    });

    // Release the source even on error
    await releaseSource(source.id);

    // Send status update: error then idle
    if (wsClient) {
      wsClient.sendStatus({
        state: 'ERROR',
        currentTask: null,
        error: error.message,
        supervisorRole,
        watching
      });
    }
  }
}

/**
 * Release a source (clear worker_id assignment)
 */
async function releaseSource(sourceId) {
  try {
    await from('nextsource_candidate_sources')
      .update({ worker_id: null, updated_at: new Date().toISOString() })
      .eq('id', sourceId);
    logger.info('Released source', { sourceId });
  } catch (e) {
    logger.error('Failed to release source', { sourceId, error: e.message });
  }
}

/**
 * Main polling loop
 * Flow: claim → do → complete → release → wait 30 sec → repeat
 */
async function pollForWork() {
  if (!isRunning || isBusy) {
    return;
  }

  const source = await fetchNextSource();

  if (!source) {
    return; // Nothing to do
  }

  // Try to claim it
  const claimed = await claimSource(source);

  if (!claimed) {
    return; // Someone else got it
  }

  // Process it (claim → do → complete → release)
  isBusy = true;
  currentSource = source;

  try {
    await processSource(source);

    // Wait 30 seconds before claiming next task
    logger.info('Task complete, waiting before next task...', { delayMs: DELAY_BETWEEN_TASKS_MS });
    await delay(DELAY_BETWEEN_TASKS_MS);

  } finally {
    isBusy = false;
    currentSource = null;
  }
}

/**
 * Start the worker
 */
async function start() {
  logger.info('Starting worker', { workerId: WORKER_ID, port: PORT });

  // Start HTTP server
  app.listen(PORT, () => {
    logger.info(`Worker API listening on port ${PORT}`);
  });

  // Connect to admin dashboard via WebSocket
  wsClient = new WorkerWebSocketClient(WORKER_ID, ADMIN_URL);
  try {
    await wsClient.connect();
    logger.info('Connected to admin dashboard');

    // Register listeners for admin commands
    wsClient.on('pause', (msg) => {
      logger.info('Pause command received from admin');
      isRunning = false;
      wsClient.sendStatus({ state: 'PAUSED', currentTask: null });
    });

    wsClient.on('resume', (msg) => {
      logger.info('Resume command received from admin');
      // Only resume if worker has a valid work role assigned
      const workRoles = ['validation', 'navigation', 'learning', 'extraction'];
      if (workRoles.includes(supervisorRole)) {
        isRunning = true;
        wsClient.sendStatus({ state: 'IDLE', currentTask: null, supervisorRole });
        logger.info('Worker resumed with role', { role: supervisorRole });
      } else {
        logger.info('Resume ignored - no valid work role assigned', { role: supervisorRole });
        wsClient.sendStatus({ state: 'PAUSED', currentTask: null, supervisorRole, message: 'No role assigned' });
      }
    });

    wsClient.on('stop', (msg) => {
      logger.info('Stop command received from admin');
      stop().then(() => process.exit(0));
    });

    wsClient.on('supervisor_assignment', (msg) => {
      const newRole = msg.role;
      logger.info('Supervisor assignment received', { role: newRole, assignedBy: msg.assignedBy });

      supervisorRole = newRole || null;

      // Workers only run when explicitly assigned a work role
      const workRoles = ['validation', 'navigation', 'learning', 'extraction'];
      if (workRoles.includes(newRole)) {
        // Assigned a specific work role = resume and do that work
        isRunning = true;
        logger.info('Worker resumed with role assignment', { role: newRole });
      } else {
        // No role, 'manual', or anything else = stay paused
        isRunning = false;
        logger.info('Worker paused', { role: newRole || 'none' });
      }

      // Update status to reflect new assignment
      let state = 'PAUSED';
      if (newRole === 'manual') state = 'MANUAL';
      else if (isRunning) state = 'IDLE';

      wsClient.sendStatus({
        state,
        currentTask: null,
        supervisorRole: newRole || null,
        watching
      });
    });

    // Watch command - toggle browser visibility
    wsClient.on('watch', (msg) => {
      const newWatching = msg.watching !== undefined ? msg.watching : !watching;
      logger.info('Watch mode changed', { watching: newWatching, previous: watching });

      watching = newWatching;
      // Set headless mode (opposite of watching - headless=true means invisible)
      setHeadless(!watching);

      // Send updated status
      wsClient.sendStatus({
        state: isRunning ? (isBusy ? 'BUSY' : 'IDLE') : (supervisorRole === 'manual' ? 'MANUAL' : 'PAUSED'),
        currentTask: currentSource ? {
          source_id: currentSource.id,
          source_name: currentSource.display_name || currentSource.name,
          url: currentSource.listing_url || currentSource.domain
        } : null,
        supervisorRole,
        watching
      });
    });

    // Send initial status - start PAUSED
    wsClient.sendStatus({
      state: 'PAUSED',
      currentTask: null,
      supervisorRole,
      watching
    });

    // Start heartbeat interval
    setInterval(() => {
      wsClient.sendHeartbeat();
    }, 30000); // Heartbeat every 30 seconds
  } catch (error) {
    logger.warn('Failed to connect to admin dashboard', { error: error.message });
    // Continue without WebSocket - worker can still function
  }

  // Start polling - but start PAUSED until role is assigned
  // Workers wait for supervisor assignment before picking up work
  isRunning = false;
  pollInterval = setInterval(pollForWork, 10000); // Poll every 10 seconds

  logger.info('Worker started (PAUSED - waiting for role assignment)', { workerId: WORKER_ID, port: PORT });
}

/**
 * Stop the worker
 */
async function stop() {
  logger.info('Stopping worker');
  isRunning = false;

  if (pollInterval) {
    clearInterval(pollInterval);
  }

  // Close WebSocket connection
  if (wsClient) {
    wsClient.close();
  }

  logger.info('Worker stopped');
}

// Handle shutdown signals
process.on('SIGINT', async () => {
  logger.info('Received SIGINT');
  await stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  logger.info('Received SIGTERM');
  await stop();
  process.exit(0);
});

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { error: error.message, stack: error.stack });
  stop().then(() => process.exit(1));
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection', { reason: reason?.message || reason });
});

// Start the worker
start().catch(error => {
  logger.error('Failed to start worker', { error: error.message });
  process.exit(1);
});

module.exports = { start, stop };
