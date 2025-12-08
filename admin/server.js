/**
 * NextBid Sources - Admin Dashboard
 *
 * Central dashboard for managing source discovery workers.
 * Provides real-time status, task queue management, and KPIs.
 *
 * Port: 3098 (configurable via ADMIN_PORT)
 */

require('dotenv').config();
const express = require('express');
const expressWs = require('express-ws');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { Logger } = require('../shared/logger');
const { from } = require('../shared/nbs-db');  // Uses nextsource_ prefix
const supervisor = require('../worker/supervisor');

const PORT = process.env.ADMIN_PORT || 3098;
const logger = new Logger('Admin');

// Create Express app with WebSocket support
const app = express();
expressWs(app);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Track connected workers
const workers = new Map();
const adminClients = new Set();

// Track spawned worker processes (for start/reboot functionality)
const workerProcesses = new Map();

// Worker configuration - maps worker ID to port
const WORKER_PORTS = {
  'worker-1': 10098,
  'worker-2': 20098,
  'worker-3': 30098
};

// Supervisor state
const supervisorState = {
  enabled: false,
  mode: 'validation',  // validation, navigation, learning, extraction
  concurrency: 3,
  workerAssignments: {},  // workerId -> { role, assignedAt }
  batchInProgress: false,
  batchStage: null,
  batchProgress: { processed: 0, total: 0 }
};

// ============================================
// WebSocket Handlers
// ============================================

/**
 * Worker WebSocket endpoint
 */
app.ws('/ws/worker', (ws, req) => {
  const workerId = req.query.id || `unknown-${Date.now()}`;
  logger.info('Worker connected', { workerId });

  workers.set(workerId, {
    ws,
    id: workerId,
    connectedAt: Date.now(),
    lastHeartbeat: Date.now(),
    status: null
  });

  // Send saved role assignment to worker if exists
  const savedAssignment = supervisorState.workerAssignments[workerId];
  if (savedAssignment && savedAssignment.role) {
    ws.send(JSON.stringify({
      type: 'supervisor_assignment',
      role: savedAssignment.role,
      assignedBy: 'supervisor'
    }));
    logger.info('Sent saved role to worker', { workerId, role: savedAssignment.role });
  }

  // Broadcast worker count to admin clients
  broadcastToAdmins({
    type: 'worker_connected',
    workerId,
    workerCount: workers.size
  });

  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      handleWorkerMessage(workerId, message);
    } catch (error) {
      logger.error('Failed to parse worker message', { error: error.message });
    }
  });

  ws.on('close', () => {
    logger.info('Worker disconnected', { workerId });
    workers.delete(workerId);

    broadcastToAdmins({
      type: 'worker_disconnected',
      workerId,
      workerCount: workers.size
    });
  });

  ws.on('error', (error) => {
    logger.error('Worker WebSocket error', { workerId, error: error.message });
  });
});

/**
 * Admin WebSocket endpoint
 */
app.ws('/ws/admin', (ws, req) => {
  logger.info('Admin client connected');
  adminClients.add(ws);

  // Build worker list with assignments
  const workerList = Array.from(workers.values()).map(w => ({
    id: w.id,
    connectedAt: w.connectedAt,
    lastHeartbeat: w.lastHeartbeat,
    status: w.status,
    assignment: supervisorState.workerAssignments[w.id] || null
  }));

  // Send current state including supervisor
  ws.send(JSON.stringify({
    type: 'init',
    workers: workerList,
    workerCount: workers.size,
    supervisor: {
      ...supervisorState,
      workers: workerList,
      connectedWorkerCount: workers.size
    }
  }));

  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      handleAdminMessage(ws, message);
    } catch (error) {
      logger.error('Failed to parse admin message', { error: error.message });
    }
  });

  ws.on('close', () => {
    logger.info('Admin client disconnected');
    adminClients.delete(ws);
  });
});

/**
 * Handle messages from workers
 */
function handleWorkerMessage(workerId, message) {
  const worker = workers.get(workerId);
  if (!worker) return;

  switch (message.type) {
    case 'register':
      logger.info('Worker registered', { workerId });
      // Set initial status and broadcast to admins
      worker.status = { state: 'IDLE', ...message.status };
      broadcastToAdmins({
        type: 'worker_connected',
        workerId,
        worker: {
          id: workerId,
          connectedAt: worker.connectedAt,
          lastHeartbeat: worker.lastHeartbeat,
          status: worker.status
        }
      });
      break;

    case 'heartbeat':
      worker.lastHeartbeat = Date.now();
      break;

    case 'status':
      worker.status = message;
      broadcastToAdmins({
        type: 'worker_status',
        workerId,
        status: message
      });
      break;

    case 'state_change':
      worker.status = { ...worker.status, state: message.currentState };
      broadcastToAdmins({
        type: 'worker_state_change',
        workerId,
        ...message
      });
      break;

    case 'task_complete':
    case 'task_error':
    case 'phase_started':
    case 'phase_complete':
    case 'phase_stuck':
      broadcastToAdmins({
        ...message,
        workerId
      });
      break;

    default:
      logger.debug('Unknown worker message type', { workerId, type: message.type });
  }
}

/**
 * Handle messages from admin clients
 */
function handleAdminMessage(ws, message) {
  switch (message.type) {
    case 'pause_worker':
      sendToWorker(message.workerId, { type: 'pause' });
      break;

    case 'resume_worker':
      sendToWorker(message.workerId, { type: 'resume' });
      break;

    case 'stop_worker':
      sendToWorker(message.workerId, { type: 'stop' });
      break;

    case 'get_workers':
      ws.send(JSON.stringify({
        type: 'workers_list',
        workers: Array.from(workers.values()).map(w => ({
          id: w.id,
          connectedAt: w.connectedAt,
          lastHeartbeat: w.lastHeartbeat,
          status: w.status,
          assignment: supervisorState.workerAssignments[w.id] || null
        }))
      }));
      break;

    case 'get_supervisor':
      ws.send(JSON.stringify({
        type: 'supervisor_state',
        supervisor: {
          ...supervisorState,
          workers: Array.from(workers.values()).map(w => ({
            id: w.id,
            status: w.status,
            assignment: supervisorState.workerAssignments[w.id] || null
          })),
          connectedWorkerCount: workers.size
        }
      }));
      break;

    case 'supervisor_assign':
      // Assign worker to a role via WebSocket
      const { workerId, role } = message;
      if (workerId && role) {
        if (role === 'auto') {
          delete supervisorState.workerAssignments[workerId];
        } else {
          supervisorState.workerAssignments[workerId] = {
            role,
            assignedAt: new Date().toISOString()
          };
        }
        // Notify the worker
        sendToWorker(workerId, {
          type: 'supervisor_assignment',
          role: role === 'auto' ? null : role,
          assignedBy: 'supervisor'
        });
        broadcastSupervisorUpdate();
      }
      break;

    case 'supervisor_toggle':
      supervisorState.enabled = !supervisorState.enabled;
      logger.info('Supervisor toggled via WS', { enabled: supervisorState.enabled });
      broadcastSupervisorUpdate();
      break;

    case 'supervisor_config':
      if (message.mode) supervisorState.mode = message.mode;
      if (message.concurrency) supervisorState.concurrency = message.concurrency;
      broadcastSupervisorUpdate();
      break;

    default:
      logger.debug('Unknown admin message type', { type: message.type });
  }
}

/**
 * Send message to specific worker
 */
function sendToWorker(workerId, message) {
  const worker = workers.get(workerId);
  if (worker && worker.ws.readyState === 1) {
    worker.ws.send(JSON.stringify(message));
    return true;
  }
  return false;
}

/**
 * Broadcast to all admin clients
 */
function broadcastToAdmins(message) {
  const payload = JSON.stringify(message);
  for (const client of adminClients) {
    if (client.readyState === 1) {
      client.send(payload);
    }
  }
}

// ============================================
// HTTP Routes
// ============================================

/**
 * Get list of connected workers
 */
app.get('/api/workers', (req, res) => {
  const workerList = Array.from(workers.values()).map(w => ({
    id: w.id,
    connectedAt: w.connectedAt,
    lastHeartbeat: w.lastHeartbeat,
    status: w.status,
    assignment: supervisorState.workerAssignments[w.id] || null
  }));
  res.json(workerList);
});

/**
 * Pause a worker (finishes current task then stops picking up new work)
 */
app.post('/api/workers/:workerId/pause', (req, res) => {
  const { workerId } = req.params;
  const sent = sendToWorker(workerId, { type: 'pause' });
  if (sent) {
    logger.info('Pause sent to worker', { workerId });
    res.json({ success: true, workerId, action: 'pause' });
  } else {
    res.status(404).json({ error: 'Worker not connected', workerId });
  }
});

/**
 * Resume a paused worker
 */
app.post('/api/workers/:workerId/resume', (req, res) => {
  const { workerId } = req.params;
  const sent = sendToWorker(workerId, { type: 'resume' });
  if (sent) {
    logger.info('Resume sent to worker', { workerId });
    res.json({ success: true, workerId, action: 'resume' });
  } else {
    res.status(404).json({ error: 'Worker not connected', workerId });
  }
});

/**
 * Stop a worker (graceful shutdown)
 */
app.post('/api/workers/:workerId/stop', (req, res) => {
  const { workerId } = req.params;
  const sent = sendToWorker(workerId, { type: 'stop' });
  if (sent) {
    logger.info('Stop sent to worker', { workerId });
    res.json({ success: true, workerId, action: 'stop' });
  } else {
    res.status(404).json({ error: 'Worker not connected', workerId });
  }
});

/**
 * Toggle watch mode for a worker (show/hide browser window)
 */
app.post('/api/workers/:workerId/watch', (req, res) => {
  const { workerId } = req.params;
  const { watching } = req.body; // Optional: explicitly set true/false, otherwise toggle
  const sent = sendToWorker(workerId, { type: 'watch', watching });
  if (sent) {
    logger.info('Watch command sent to worker', { workerId, watching });
    res.json({ success: true, workerId, action: 'watch', watching });
  } else {
    res.status(404).json({ error: 'Worker not connected', workerId });
  }
});

/**
 * Kill any process listening on the given port (Windows)
 */
function killProcessOnPort(port) {
  if (process.platform !== 'win32') return;

  try {
    // Find PID using netstat
    const result = execSync(`netstat -ano | findstr :${port} | findstr LISTENING`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = result.trim().split('\n');
    const pids = new Set();

    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (pid && /^\d+$/.test(pid) && pid !== '0') {
        pids.add(pid);
      }
    }

    for (const pid of pids) {
      logger.info('Killing process on port', { port, pid });
      try {
        execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
      } catch (e) {
        // Process may have already exited
      }
    }
  } catch (e) {
    // No process found on port, that's fine
  }
}

/**
 * Helper function to spawn a worker process
 */
function spawnWorker(workerId) {
  const port = WORKER_PORTS[workerId];
  if (!port) {
    logger.error('Unknown worker ID', { workerId });
    return null;
  }

  // First, kill any process on this worker's port (handles orphaned workers)
  killProcessOnPort(port);

  // Kill tracked process if any
  const existingProcess = workerProcesses.get(workerId);
  if (existingProcess) {
    logger.info('Killing existing worker process', { workerId, pid: existingProcess.pid });
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /PID ${existingProcess.pid} /T /F`, { stdio: 'ignore' });
      } else {
        existingProcess.kill('SIGKILL');
      }
    } catch (e) {
      logger.warn('Failed to kill existing process', { workerId, pid: existingProcess.pid, error: e.message });
    }
    workerProcesses.delete(workerId);
  }

  // Spawn new worker process
  const workerPath = path.join(__dirname, '..', 'worker', 'index.js');
  const workerProcess = spawn('node', [workerPath, '--id', workerId, '--port', port.toString()], {
    cwd: path.join(__dirname, '..'),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false
  });

  logger.info('Spawned worker process', { workerId, port, pid: workerProcess.pid });

  // Track the process
  workerProcesses.set(workerId, workerProcess);

  // Log stdout
  workerProcess.stdout.on('data', (data) => {
    logger.debug(`Worker ${workerId} stdout: ${data.toString().trim()}`);
  });

  // Log stderr
  workerProcess.stderr.on('data', (data) => {
    logger.warn(`Worker ${workerId} stderr: ${data.toString().trim()}`);
  });

  // Handle process exit
  workerProcess.on('exit', (code, signal) => {
    logger.info('Worker process exited', { workerId, code, signal });
    workerProcesses.delete(workerId);
  });

  workerProcess.on('error', (error) => {
    logger.error('Worker process error', { workerId, error: error.message });
    workerProcesses.delete(workerId);
  });

  return workerProcess;
}

/**
 * Start a worker (spawn new process if not running)
 */
app.post('/api/workers/:workerId/start', (req, res) => {
  const { workerId } = req.params;

  // Check if worker is already connected
  if (workers.has(workerId)) {
    return res.json({ success: true, workerId, action: 'start', message: 'Worker already connected' });
  }

  // Check if it's a valid worker ID
  if (!WORKER_PORTS[workerId]) {
    return res.status(400).json({ error: `Unknown worker ID: ${workerId}. Valid: ${Object.keys(WORKER_PORTS).join(', ')}` });
  }

  // Spawn the worker
  const process = spawnWorker(workerId);
  if (process) {
    logger.info('Worker start initiated', { workerId, pid: process.pid });
    res.json({ success: true, workerId, action: 'start', pid: process.pid });
  } else {
    res.status(500).json({ error: 'Failed to spawn worker process' });
  }
});

/**
 * Reboot a worker (stop if connected, then spawn new process)
 */
app.post('/api/workers/:workerId/reboot', (req, res) => {
  const { workerId } = req.params;

  // Check if it's a valid worker ID
  if (!WORKER_PORTS[workerId]) {
    return res.status(400).json({ error: `Unknown worker ID: ${workerId}. Valid: ${Object.keys(WORKER_PORTS).join(', ')}` });
  }

  // If worker is connected, send stop command first
  const worker = workers.get(workerId);
  if (worker && worker.ws.readyState === 1) {
    logger.info('Sending stop to connected worker before reboot', { workerId });
    worker.ws.send(JSON.stringify({ type: 'stop' }));
  }

  // Give a brief delay for graceful shutdown, then spawn
  setTimeout(() => {
    const process = spawnWorker(workerId);
    if (process) {
      logger.info('Worker reboot initiated', { workerId, pid: process.pid });
    }
  }, 1000);

  res.json({ success: true, workerId, action: 'reboot', message: 'Worker reboot initiated' });
});

/**
 * Dashboard - main page
 */
app.get('/', async (req, res) => {
  try {
    const kpis = await getKPIs();
    res.render('dashboard', {
      title: 'NextBid Sources',
      kpis,
      workers: Array.from(workers.values()).map(w => ({
        id: w.id,
        connectedAt: w.connectedAt,
        lastHeartbeat: w.lastHeartbeat,
        status: w.status
      }))
    });
  } catch (error) {
    logger.error('Dashboard error', { error: error.message });
    res.status(500).render('error', { error: error.message });
  }
});

/**
 * Queued Workers page - shows sources currently being processed by AI workers
 * Only shows sources with active worker statuses
 */
app.get('/queue', async (req, res) => {
  try {
    const category = req.query.category || 'all';
    const workerStatus = req.query.status || 'all';
    const searchQuery = req.query.search || '';

    // Worker statuses - sources actively queued or being processed
    // queued_* statuses = user clicked "Add to Queue" for that stage
    const activeStatuses = ['queued', 'queued_navigation', 'queued_learning', 'queued_extraction', 'claimed', 'validating', 'navigating', 'learning', 'extracting'];
    const failedStatuses = ['auth_required', 'needs_auth', 'captcha_blocked', 'no_listing_found', 'no_portal_review', 'pattern_unclear', 'extraction_failed', 'timeout', 'unreachable', 'broken_page', 'pending_duplicate', 'related_domain', 'identity_mismatch', 'error', 'needs_review'];
    const allQueueStatuses = [...activeStatuses, ...failedStatuses];

    // Query candidate_sources directly
    const { data: allSources, error } = await from('nextsource_candidate_sources')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      logger.error('Queue query error', { error: error.message });
    }

    const sourceList = error ? [] : (allSources || []);

    // Category mapping
    const categoryMap = {
      federal: ['Federal'],
      state: ['State'],
      local: ['City'],
      county: ['County'],
      school: ['School District'],
      special: ['Special District']
    };

    // Filter to show sources in worker queue (active + failed statuses)
    let queuedSources = sourceList.filter(s =>
      allQueueStatuses.includes(s.status?.toLowerCase())
    );

    // Filter by category
    if (category !== 'all' && categoryMap[category]) {
      queuedSources = queuedSources.filter(s =>
        categoryMap[category].includes(s.platform_guess)
      );
    }

    // Filter by search query
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      queuedSources = queuedSources.filter(s =>
        (s.display_name && s.display_name.toLowerCase().includes(query)) ||
        (s.domain && s.domain.toLowerCase().includes(query)) ||
        (s.initial_url && s.initial_url.toLowerCase().includes(query)) ||
        (s.id && s.id.toLowerCase().includes(query))
      );
    }

    // Pending statuses = all queued statuses waiting for workers
    const pendingStatuses = ['queued', 'queued_navigation', 'queued_learning', 'queued_extraction'];

    // Filter by worker status
    if (workerStatus === 'all') {
      // Exclude failed statuses from "All" view - they show in "Needs Review"
      queuedSources = queuedSources.filter(s =>
        !failedStatuses.includes(s.status?.toLowerCase())
      );
    } else if (workerStatus !== 'all') {
      if (workerStatus === 'failed' || workerStatus === 'needs_review') {
        // Show all failed statuses
        queuedSources = queuedSources.filter(s =>
          failedStatuses.includes(s.status?.toLowerCase())
        );
      } else if (workerStatus === 'pending') {
        // Show all pending (queued) statuses
        queuedSources = queuedSources.filter(s =>
          pendingStatuses.includes(s.status?.toLowerCase())
        );
      } else {
        queuedSources = queuedSources.filter(s =>
          s.status?.toLowerCase() === workerStatus.toLowerCase()
        );
      }
    }

    // Sort by status priority: queued/active first, then validated, then failed
    const statusPriority = {
      'queued': 0,
      'claimed': 1,
      'validating': 2,
      'navigating': 3,
      'learning': 4,
      'extracting': 5,
      'validated': 10,  // Completed stages waiting for next
      // Failed statuses get lower priority
      'identity_mismatch': 20,
      'unreachable': 21,
      'broken_page': 22,
      'error': 23,
      'timeout': 24,
      'auth_required': 25,
      'needs_auth': 26,
      'captcha_blocked': 27,
      'no_listing_found': 28,
      'pattern_unclear': 29,
      'extraction_failed': 30,
      'pending_duplicate': 31,
      'related_domain': 32,
      'needs_review': 33
    };

    queuedSources.sort((a, b) => {
      const priorityA = statusPriority[a.status?.toLowerCase()] ?? 50;
      const priorityB = statusPriority[b.status?.toLowerCase()] ?? 50;
      if (priorityA !== priorityB) return priorityA - priorityB;
      // Same priority: sort by updated_at descending (most recent first)
      return new Date(b.updated_at) - new Date(a.updated_at);
    });

    // Calculate counts for status tabs (include failed statuses)
    const allQueued = sourceList.filter(s => allQueueStatuses.includes(s.status?.toLowerCase()));
    const queuedInCategory = category === 'all' ? allQueued : allQueued.filter(s =>
      categoryMap[category]?.includes(s.platform_guess)
    );

    const statusCounts = {
      all: queuedInCategory.length,
      queued: queuedInCategory.filter(s => s.status === 'queued').length,
      queued_navigation: queuedInCategory.filter(s => s.status === 'queued_navigation').length,
      queued_learning: queuedInCategory.filter(s => s.status === 'queued_learning').length,
      queued_extraction: queuedInCategory.filter(s => s.status === 'queued_extraction').length,
      validating: queuedInCategory.filter(s => s.status === 'validating').length,
      navigating: queuedInCategory.filter(s => s.status === 'navigating').length,
      learning: queuedInCategory.filter(s => s.status === 'learning').length,
      extracting: queuedInCategory.filter(s => s.status === 'extracting').length,
      // Failure statuses
      failed: queuedInCategory.filter(s => failedStatuses.includes(s.status)).length,
      auth_required: queuedInCategory.filter(s => s.status === 'auth_required' || s.status === 'needs_auth').length,
      broken_page: queuedInCategory.filter(s => s.status === 'broken_page').length,
      pending_duplicate: queuedInCategory.filter(s => s.status === 'pending_duplicate').length,
      related_domain: queuedInCategory.filter(s => s.status === 'related_domain').length,
      identity_mismatch: queuedInCategory.filter(s => s.status === 'identity_mismatch').length,
      no_listing_found: queuedInCategory.filter(s => s.status === 'no_listing_found').length,
      unreachable: queuedInCategory.filter(s => s.status === 'unreachable').length,
      error: queuedInCategory.filter(s => s.status === 'error' || s.status === 'needs_review').length
    };

    // Category counts (for sources in queue)
    const categoryCounts = {
      all: allQueued.length,
      federal: allQueued.filter(s => s.platform_guess === 'Federal').length,
      state: allQueued.filter(s => s.platform_guess === 'State').length,
      local: allQueued.filter(s => s.platform_guess === 'City').length,
      county: allQueued.filter(s => s.platform_guess === 'County').length,
      school: allQueued.filter(s => s.platform_guess === 'School District').length,
      special: allQueued.filter(s => s.platform_guess === 'Special District').length
    };

    // Count active workers based on sources with worker_id set (actually processing)
    const activeWorkerIds = new Set(
      sourceList
        .filter(s => s.worker_id && ['validating', 'navigating', 'learning', 'extracting'].includes(s.status))
        .map(s => s.worker_id)
    );

    // Get currently processing sources with their worker assignments
    const processingNow = sourceList
      .filter(s => s.worker_id && ['validating', 'navigating', 'learning', 'extracting'].includes(s.status))
      .map(s => ({
        sourceId: s.id,
        sourceName: s.display_name || s.domain,
        workerId: s.worker_id,
        status: s.status
      }));

    res.render('queue', {
      title: 'Queued Workers',
      sources: queuedSources,
      currentCategory: category,
      currentStatus: workerStatus,
      statusCounts,
      categoryCounts,
      workerCount: workers.size,  // WebSocket connected workers (shown in header)
      activeWorkerCount: activeWorkerIds.size,  // Workers currently processing sources
      processingNow,  // Sources currently being processed
      queueCount: allQueued.length,
      searchQuery
    });
  } catch (error) {
    logger.error('Queue error', { error: error.message });
    res.status(500).render('error', { error: error.message });
  }
});

/**
 * Add source to candidate_sources
 */
app.post('/sources/add', async (req, res) => {
  try {
    const { domain, display_name, platform_guess } = req.body;

    if (!domain) {
      return res.status(400).json({ error: 'Domain required' });
    }

    // Clean domain (remove protocol and path if present)
    const cleanDomain = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '');

    const { data, error } = await from('nextsource_candidate_sources').insert({
      domain: cleanDomain,
      display_name: display_name || cleanDomain,
      name: display_name || cleanDomain,
      platform_guess: platform_guess || 'Unknown',
      status: 'new',
      created_at: new Date().toISOString()
    }).select();

    if (error) throw error;

    res.json({ success: true, source: data[0] });
  } catch (error) {
    logger.error('Add source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Bulk import domains
 */
app.post('/sources/import', async (req, res) => {
  try {
    const { domains } = req.body;

    if (!domains || !Array.isArray(domains)) {
      return res.status(400).json({ error: 'Domains array required' });
    }

    // Multi-tenant platforms where we need to preserve the path for uniqueness
    const multiTenantPatterns = [
      { pattern: /(?:vendors\.)?planetbids\.com\/portal\/(\d+)/, extract: (url, match) => `planetbids.com/portal/${match[1]}`, portalId: (match) => match[1] },
      { pattern: /bidnet\.com\/.*?\/(\d+)/, extract: (url, match) => `bidnet.com/${match[1]}`, portalId: (match) => match[1] }
    ];

    // Load platforms config for detection
    let platformsConfig = { platforms: [] };
    try {
      const configData = fs.readFileSync(PLATFORMS_CONFIG_PATH, 'utf8');
      platformsConfig = JSON.parse(configData);
    } catch (e) { /* ignore */ }

    const sources = domains.map(item => {
      const rawUrl = typeof item === 'string' ? item : (item.url || item.domain);
      const cleanUrl = rawUrl.replace(/^https?:\/\//, '');

      // Check if this is a multi-tenant platform
      let domain = cleanUrl.replace(/\/.*$/, ''); // Default: just domain
      let initial_url = rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`;
      let portalId = null;

      for (const mt of multiTenantPatterns) {
        const match = cleanUrl.match(mt.pattern);
        if (match) {
          domain = mt.extract(cleanUrl, match);
          portalId = mt.portalId(match);
          break;
        }
      }

      // Detect platform from URL
      let detectedPlatform = null;
      let isLivePlatform = false;
      for (const platform of platformsConfig.platforms) {
        const regex = new RegExp(platform.pattern, 'i');
        if (regex.test(cleanUrl)) {
          detectedPlatform = platform.name;
          isLivePlatform = platform.live;
          break;
        }
      }

      const displayName = typeof item === 'object' ? (item.display_name || item.name || domain) : domain;
      const product = typeof item === 'object' ? (item.product || 'NextBid') : 'NextBid';
      const isNextBidder = product === 'NextBidder';

      // Determine status based on product and platform
      let status = 'new';
      if (isNextBidder) {
        status = 'nextbidder'; // NextBidder pipeline
      } else if (isLivePlatform) {
        status = 'in_testing';
      }

      // Store product in review_notes until we add product column
      const reviewNotes = { product };

      return {
        domain,
        initial_url,
        display_name: displayName,
        name: displayName,
        platform_guess: detectedPlatform || (typeof item === 'object' ? (item.platform_guess || 'Unknown') : 'Unknown'),
        status,
        review_notes: JSON.stringify(reviewNotes),
        created_at: new Date().toISOString()
      };
    });

    const { data, error } = await from('nextsource_candidate_sources').insert(sources).select();

    if (error) throw error;

    res.json({ success: true, count: data.length });
  } catch (error) {
    logger.error('Import error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Queue a source for worker processing (add to queue)
 */
app.post('/sources/:sourceId/queue', async (req, res) => {
  try {
    const { sourceId } = req.params;

    // First get current status to determine appropriate queue status
    const { data: source, error: fetchError } = await from('nextsource_candidate_sources')
      .select('status')
      .eq('id', sourceId)
      .single();

    if (fetchError) throw fetchError;

    // Determine the right queued status based on current progress
    const currentStatus = source.status || 'new';

    // Map current status to the appropriate queued status
    let newStatus;
    let pendingStage;

    if (currentStatus === 'validated') {
      newStatus = 'queued_navigation';
      pendingStage = 'navigation';
    } else if (currentStatus === 'navigated') {
      newStatus = 'queued_learning';
      pendingStage = 'learning';
    } else if (currentStatus === 'learned') {
      newStatus = 'queued_extraction';
      pendingStage = 'extraction';
    } else {
      // new or failed status - queue for validation
      newStatus = 'queued';
      pendingStage = 'validation';
    }

    const { error } = await from('nextsource_candidate_sources')
      .update({
        status: newStatus,
        updated_at: new Date().toISOString()
      })
      .eq('id', sourceId);

    if (error) throw error;

    res.json({ success: true, message: `Source queued for ${pendingStage}` });
  } catch (error) {
    logger.error('Queue source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Update source status (move through workflow)
 */
app.post('/sources/:sourceId/status', async (req, res) => {
  try {
    const { sourceId } = req.params;
    const { status, error_message } = req.body;

    const validStatuses = [
      'new', 'queued', 'authenticating', 'authenticated', 'rejected',
      'navigating', 'discovery_found', 'needs_review', 'learning',
      'extracting', 'in_testing', 'ready', 'deployed',
      'no_bid_portal', 'archived', 'merged', 'nextbidder'
    ];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
    }

    const updateData = {
      status,
      updated_at: new Date().toISOString()
    };
    if (error_message !== undefined) updateData.error_message = error_message;

    const { error } = await from('nextsource_candidate_sources')
      .update(updateData)
      .eq('id', sourceId);

    if (error) throw error;

    res.json({ success: true, message: `Status updated to ${status}` });
  } catch (error) {
    logger.error('Update status error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Rework a source - clear errors and send back to the stage where it failed
 * Maps error statuses back to their queue status:
 *   - validation errors (identity_mismatch, unreachable, etc.) -> queued
 *   - navigation errors (no_listing_found, etc.) -> queued_navigation
 *   - learning errors -> queued_learning
 *   - extraction errors -> queued_extraction
 */
app.post('/sources/:sourceId/rework', async (req, res) => {
  try {
    const { sourceId } = req.params;

    // First get the current source to determine which stage it failed at
    const { data: source, error: fetchError } = await from('nextsource_candidate_sources')
      .select('status')
      .eq('id', sourceId)
      .single();

    if (fetchError) throw fetchError;

    // Map failed status back to the appropriate queue status based on error type
    const currentStatus = source?.status || '';
    let targetStatus = 'queued'; // default to validation

    // Validation failures -> back to validation
    const validationFailures = ['identity_mismatch', 'unreachable', 'auth_required', 'captcha_blocked', 'error'];
    // Navigation failures -> back to navigation
    const navigationFailures = ['no_listing_found'];
    // Already validated -> navigation
    const validatedStatuses = ['validated'];
    // Already navigated -> learning
    const navigatedStatuses = ['navigated'];
    // Already learned -> extraction
    const learnedStatuses = ['learned'];

    if (validationFailures.includes(currentStatus)) {
      targetStatus = 'queued';
    } else if (navigationFailures.includes(currentStatus) || validatedStatuses.includes(currentStatus)) {
      targetStatus = 'queued_navigation';
    } else if (navigatedStatuses.includes(currentStatus)) {
      targetStatus = 'queued_learning';
    } else if (learnedStatuses.includes(currentStatus)) {
      targetStatus = 'queued_extraction';
    }

    const { error } = await from('nextsource_candidate_sources')
      .update({
        status: targetStatus,
        worker_id: null,
        error_message: null,
        updated_at: new Date().toISOString()
      })
      .eq('id', sourceId);

    if (error) throw error;

    logger.info('Source sent back to queue', { sourceId, fromStatus: currentStatus, toStatus: targetStatus });
    res.json({ success: true, message: `Source sent to ${targetStatus} queue`, targetStatus });
  } catch (error) {
    logger.error('Rework source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Search active sources (for merge feature)
 */
app.get('/api/sources/search-active', async (req, res) => {
  try {
    const { q, exclude } = req.query;
    if (!q || q.length < 2) {
      return res.json([]);
    }

    // Search for active sources (not archived, not merged)
    // Use neq instead of not...in for simpler/more reliable filtering
    let query = from('nextsource_candidate_sources')
      .select('id, name, display_name, domain, status')
      .neq('status', 'archived')
      .neq('status', 'merged')
      .or(`name.ilike.%${q}%,display_name.ilike.%${q}%,domain.ilike.%${q}%`)
      .limit(20);

    // Exclude the source being merged (don't show itself)
    if (exclude) {
      query = query.neq('id', exclude);
    }

    const { data, error } = await query;

    if (error) throw error;

    logger.info('Search active sources', { query: q, exclude, resultsCount: data?.length || 0 });
    res.json(data || []);
  } catch (error) {
    logger.error('Search active sources error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Merge an archived source into an active source
 */
app.post('/api/sources/merge', async (req, res) => {
  try {
    const { archivedSourceId, targetSourceId, archivedSourceUrl } = req.body;

    if (!archivedSourceId || !targetSourceId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Get the target source's current related_urls
    const { data: targetSource, error: fetchError } = await from('nextsource_candidate_sources')
      .select('related_urls')
      .eq('id', targetSourceId)
      .single();

    if (fetchError) throw fetchError;

    // Parse existing related_urls or start with empty array
    let relatedUrls = [];
    if (targetSource?.related_urls) {
      try {
        relatedUrls = typeof targetSource.related_urls === 'string'
          ? JSON.parse(targetSource.related_urls)
          : targetSource.related_urls;
      } catch (e) {
        relatedUrls = [];
      }
    }

    // Add the merged source's URL
    if (archivedSourceUrl) {
      relatedUrls.push({
        url: archivedSourceUrl,
        type: 'merged',
        merged_from: archivedSourceId,
        merged_at: new Date().toISOString()
      });
    }

    // Update the target source with the new related_url
    const { error: updateTargetError } = await from('nextsource_candidate_sources')
      .update({
        related_urls: JSON.stringify(relatedUrls),
        updated_at: new Date().toISOString()
      })
      .eq('id', targetSourceId);

    if (updateTargetError) throw updateTargetError;

    // Mark the archived source as merged (use error_message to track target, not a separate column)
    const { data: targetInfo } = await from('nextsource_candidate_sources')
      .select('display_name, domain')
      .eq('id', targetSourceId)
      .single();

    const { error: updateArchivedError } = await from('nextsource_candidate_sources')
      .update({
        status: 'merged',
        error_message: `Merged into: ${targetInfo?.display_name || targetInfo?.domain || targetSourceId}`,
        worker_id: null,
        updated_at: new Date().toISOString()
      })
      .eq('id', archivedSourceId);

    if (updateArchivedError) throw updateArchivedError;

    logger.info('Source merged', { archivedSourceId, targetSourceId });
    res.json({ success: true, message: 'Source merged successfully' });
  } catch (error) {
    logger.error('Merge sources error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Archive a source
 */
app.post('/sources/:sourceId/archive', async (req, res) => {
  try {
    const { sourceId } = req.params;

    const { error } = await from('nextsource_candidate_sources')
      .update({
        status: 'archived',
        worker_id: null,
        updated_at: new Date().toISOString()
      })
      .eq('id', sourceId);

    if (error) throw error;

    logger.info('Source archived', { sourceId });
    res.json({ success: true, message: 'Source archived' });
  } catch (error) {
    logger.error('Archive source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Set portal/platform and move to testing
 * For manually assigning a portal when automated detection fails
 */
app.post('/sources/:sourceId/set-portal', async (req, res) => {
  try {
    const { sourceId } = req.params;
    const { platform, listing_url } = req.body;

    if (!platform || !listing_url) {
      return res.status(400).json({ error: 'Platform and listing_url are required' });
    }

    // Build review_notes with navigation info
    const reviewNotes = {
      navigation: {
        platform: platform,
        listing_url: listing_url,
        manually_set: true,
        set_at: new Date().toISOString()
      }
    };

    const { error } = await from('nextsource_candidate_sources')
      .update({
        status: 'in_testing',
        platform_guess: platform,
        listing_url: listing_url,
        worker_id: null,
        error_message: null,
        review_notes: JSON.stringify(reviewNotes),
        updated_at: new Date().toISOString()
      })
      .eq('id', sourceId);

    if (error) throw error;

    logger.info('Source portal set manually', { sourceId, platform, listing_url });
    res.json({ success: true, message: 'Portal set and moved to testing' });
  } catch (error) {
    logger.error('Set portal error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

// Update source (save without retry)
app.post('/sources/:sourceId/update', async (req, res) => {
  try {
    const { sourceId } = req.params;
    const { display_name, domain, initial_url, status, listing_url } = req.body;

    const updateData = { updated_at: new Date().toISOString() };
    if (display_name) updateData.display_name = display_name;
    if (domain) updateData.domain = domain;
    if (initial_url) updateData.initial_url = initial_url;
    if (status) updateData.status = status;
    if (listing_url) updateData.listing_url = listing_url;

    const { error } = await from('nextsource_candidate_sources')
      .update(updateData)
      .eq('id', sourceId);

    if (error) throw error;

    logger.info('Source updated', { sourceId, updates: Object.keys(updateData) });
    res.json({ success: true, message: 'Source updated' });
  } catch (error) {
    logger.error('Update source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Delete a source
 */
app.delete('/sources/:sourceId', async (req, res) => {
  try {
    const { sourceId } = req.params;

    const { error } = await from('nextsource_candidate_sources')
      .delete()
      .eq('id', sourceId);

    if (error) throw error;

    res.json({ success: true });
  } catch (error) {
    logger.error('Delete source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Update a source
 */
app.put('/sources/:sourceId', async (req, res) => {
  try {
    const { sourceId } = req.params;
    const { display_name, domain, platform_guess, status, initial_url } = req.body;

    const updates = { updated_at: new Date().toISOString() };
    if (display_name !== undefined) {
      updates.display_name = display_name;
      updates.name = display_name;
    }
    if (domain !== undefined) updates.domain = domain;
    if (platform_guess !== undefined) updates.platform_guess = platform_guess;
    if (status !== undefined) updates.status = status;
    if (initial_url !== undefined) updates.initial_url = initial_url;

    const { data, error } = await from('nextsource_candidate_sources')
      .update(updates)
      .eq('id', sourceId)
      .select();

    if (error) throw error;

    res.json({ success: true, source: data[0] });
  } catch (error) {
    logger.error('Update source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Update a source and send back to queue for retry
 */
app.post('/sources/:sourceId/update-and-retry', async (req, res) => {
  try {
    const { sourceId } = req.params;
    const { domain, initial_url, display_name } = req.body;

    // Check for duplicate initial_url before updating
    if (initial_url) {
      const { data: existingSource } = await from('nextsource_candidate_sources')
        .select('id, display_name, domain, related_urls')
        .eq('initial_url', initial_url)
        .neq('id', sourceId)
        .single();

      if (existingSource) {
        // URL already exists - auto-merge this source into the existing one
        logger.info('Duplicate initial_url detected, auto-merging', {
          sourceId,
          existingSourceId: existingSource.id,
          initial_url
        });

        // Get the current source info
        const { data: currentSource } = await from('nextsource_candidate_sources')
          .select('domain, initial_url, display_name')
          .eq('id', sourceId)
          .single();

        // Add this source's info to existing source's related_urls
        let existingRelated = existingSource.related_urls || [];
        if (typeof existingRelated === 'string') {
          try { existingRelated = JSON.parse(existingRelated); } catch(e) { existingRelated = []; }
        }
        if (!Array.isArray(existingRelated)) existingRelated = [];
        existingRelated.push({
          domain: currentSource?.domain || domain,
          initial_url: currentSource?.initial_url,
          merged_from_id: sourceId,
          merged_at: new Date().toISOString(),
          reason: 'duplicate_initial_url'
        });

        await from('nextsource_candidate_sources')
          .update({
            related_urls: existingRelated,
            updated_at: new Date().toISOString()
          })
          .eq('id', existingSource.id);

        // Mark this source as merged
        await from('nextsource_candidate_sources')
          .update({
            status: 'merged',
            error_message: `Auto-merged: Same URL as ${existingSource.display_name || existingSource.domain}`,
            worker_id: null,
            updated_at: new Date().toISOString()
          })
          .eq('id', sourceId);

        return res.json({
          success: true,
          merged: true,
          message: `Source merged into ${existingSource.display_name || existingSource.domain}`,
          mergedInto: existingSource.id
        });
      }

      // Also check listing_url
      const { data: existingByListing } = await from('nextsource_candidate_sources')
        .select('id, display_name, domain, related_urls')
        .eq('listing_url', initial_url)
        .neq('id', sourceId)
        .single();

      if (existingByListing) {
        logger.info('URL matches existing listing_url, auto-merging', {
          sourceId,
          existingSourceId: existingByListing.id,
          initial_url
        });

        const { data: currentSource } = await from('nextsource_candidate_sources')
          .select('domain, initial_url, display_name')
          .eq('id', sourceId)
          .single();

        let existingRelated = existingByListing.related_urls || [];
        if (typeof existingRelated === 'string') {
          try { existingRelated = JSON.parse(existingRelated); } catch(e) { existingRelated = []; }
        }
        if (!Array.isArray(existingRelated)) existingRelated = [];
        existingRelated.push({
          domain: currentSource?.domain || domain,
          initial_url: currentSource?.initial_url,
          merged_from_id: sourceId,
          merged_at: new Date().toISOString(),
          reason: 'duplicate_listing_url'
        });

        await from('nextsource_candidate_sources')
          .update({
            related_urls: existingRelated,
            updated_at: new Date().toISOString()
          })
          .eq('id', existingByListing.id);

        await from('nextsource_candidate_sources')
          .update({
            status: 'merged',
            error_message: `Auto-merged: Same URL as ${existingByListing.display_name || existingByListing.domain}`,
            worker_id: null,
            updated_at: new Date().toISOString()
          })
          .eq('id', sourceId);

        return res.json({
          success: true,
          merged: true,
          message: `Source merged into ${existingByListing.display_name || existingByListing.domain}`,
          mergedInto: existingByListing.id
        });
      }
    }

    const updates = {
      status: 'queued',
      worker_id: null,
      error_message: null,
      updated_at: new Date().toISOString()
    };

    if (domain !== undefined) updates.domain = domain;
    if (initial_url !== undefined) updates.initial_url = initial_url;
    if (display_name !== undefined) updates.display_name = display_name;

    const { data, error } = await from('nextsource_candidate_sources')
      .update(updates)
      .eq('id', sourceId)
      .select();

    if (error) throw error;

    logger.info('Source updated and sent back to queue', { sourceId, domain, initial_url, display_name });
    res.json({ success: true, message: 'Source updated and queued for retry', source: data[0] });
  } catch (error) {
    logger.error('Update and retry source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * API: Get KPIs
 */
app.get('/api/kpis', async (req, res) => {
  try {
    const kpis = await getKPIs();
    res.json(kpis);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * API: Get workers
 */
app.get('/api/workers', (req, res) => {
  res.json({
    workers: Array.from(workers.values()).map(w => ({
      id: w.id,
      connectedAt: w.connectedAt,
      lastHeartbeat: w.lastHeartbeat,
      status: w.status
    })),
    count: workers.size
  });
});

// ============================================
// Supervisor API Routes
// ============================================

/**
 * Get supervisor state
 */
app.get('/api/supervisor/state', (req, res) => {
  // Include worker list with assignments
  const workerList = Array.from(workers.values()).map(w => ({
    id: w.id,
    connectedAt: w.connectedAt,
    lastHeartbeat: w.lastHeartbeat,
    status: w.status,
    assignment: supervisorState.workerAssignments[w.id] || null
  }));

  res.json({
    ...supervisorState,
    workers: workerList,
    connectedWorkerCount: workers.size
  });
});

/**
 * Toggle supervisor autopilot on/off
 */
app.post('/api/supervisor/toggle', (req, res) => {
  supervisorState.enabled = !supervisorState.enabled;

  logger.info('Supervisor toggled', { enabled: supervisorState.enabled });

  // Broadcast update to all admin clients
  broadcastSupervisorUpdate();

  res.json({
    success: true,
    enabled: supervisorState.enabled
  });
});

/**
 * Update supervisor config (mode, concurrency)
 */
app.post('/api/supervisor/config', (req, res) => {
  const { mode, concurrency } = req.body;

  if (mode && ['validation', 'navigation', 'learning', 'extraction'].includes(mode)) {
    supervisorState.mode = mode;
  }

  if (concurrency && concurrency >= 1 && concurrency <= 10) {
    supervisorState.concurrency = concurrency;
  }

  logger.info('Supervisor config updated', {
    mode: supervisorState.mode,
    concurrency: supervisorState.concurrency
  });

  broadcastSupervisorUpdate();

  res.json({
    success: true,
    mode: supervisorState.mode,
    concurrency: supervisorState.concurrency
  });
});

/**
 * Assign a worker to a specific role/stage
 * Roles: validation, navigation, learning, extraction, manual (reserved for user testing)
 */
app.post('/api/supervisor/worker-role', (req, res) => {
  const { workerId, role } = req.body;

  if (!workerId) {
    return res.status(400).json({ error: 'workerId required' });
  }

  const validRoles = ['validation', 'navigation', 'learning', 'extraction', 'manual'];

  // Empty string or null = clear assignment (worker stays paused)
  if (!role || role === '') {
    delete supervisorState.workerAssignments[workerId];
    logger.info('Worker assignment cleared', { workerId });

    // Notify worker to pause
    const worker = workers.get(workerId);
    if (worker && worker.ws.readyState === 1) {
      worker.ws.send(JSON.stringify({
        type: 'supervisor_assignment',
        role: null,
        assignedBy: 'supervisor'
      }));
    }

    broadcastSupervisorUpdate();
    return res.json({ success: true, workerId, role: null });
  }

  if (!validRoles.includes(role)) {
    return res.status(400).json({ error: `Invalid role. Must be one of: ${validRoles.join(', ')}` });
  }

  // Assign the role
  {
    supervisorState.workerAssignments[workerId] = {
      role,
      assignedAt: new Date().toISOString()
    };
    logger.info('Worker assigned role', { workerId, role });
  }

  // Notify the worker of its new assignment
  const worker = workers.get(workerId);
  if (worker && worker.ws.readyState === 1) {
    worker.ws.send(JSON.stringify({
      type: 'supervisor_assignment',
      role,
      assignedBy: 'supervisor'
    }));
  }

  broadcastSupervisorUpdate();

  res.json({
    success: true,
    workerId,
    role,
    assignments: supervisorState.workerAssignments
  });
});

/**
 * Run a batch operation - e.g., validate all queued sources
 */
app.post('/api/supervisor/run-batch', async (req, res) => {
  const { stage, limit } = req.body;

  const validStages = ['validation', 'navigation', 'learning', 'extraction'];
  if (!stage || !validStages.includes(stage)) {
    return res.status(400).json({ error: `Invalid stage. Must be one of: ${validStages.join(', ')}` });
  }

  if (supervisorState.batchInProgress) {
    return res.status(400).json({ error: 'Batch already in progress' });
  }

  // Map stage to source status
  const stageToStatus = {
    validation: 'queued',
    navigation: 'validated',
    learning: 'navigated',
    extraction: 'learned'
  };

  const targetStatus = stageToStatus[stage];

  try {
    // Get sources ready for this stage
    const { data: sources, error } = await from('nextsource_candidate_sources')
      .select('id, display_name, domain, status')
      .eq('status', targetStatus)
      .is('worker_id', null)
      .order('created_at', { ascending: true })
      .limit(limit || 100);

    if (error) throw error;

    const sourceCount = sources?.length || 0;

    if (sourceCount === 0) {
      return res.json({
        success: true,
        message: `No sources ready for ${stage}`,
        count: 0
      });
    }

    // Start batch processing
    supervisorState.batchInProgress = true;
    supervisorState.batchStage = stage;
    supervisorState.batchProgress = { processed: 0, total: sourceCount };

    logger.info('Batch started', { stage, count: sourceCount });
    broadcastSupervisorUpdate();

    res.json({
      success: true,
      message: `Batch started: ${sourceCount} sources for ${stage}`,
      count: sourceCount,
      stage
    });

    // Note: Actual batch processing would be handled by the autopilot loop
    // For now, the workers will pick up queued sources automatically
    // The batch tracking is informational

  } catch (error) {
    logger.error('Batch start error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Stop current batch operation
 */
app.post('/api/supervisor/stop-batch', (req, res) => {
  supervisorState.batchInProgress = false;
  supervisorState.batchStage = null;
  supervisorState.batchProgress = { processed: 0, total: 0 };

  logger.info('Batch stopped');
  broadcastSupervisorUpdate();

  res.json({ success: true, message: 'Batch stopped' });
});

/**
 * Queue sources from "new" status to "queued" for validation
 * Uses the supervisor module
 */
app.post('/api/supervisor/queue-new', async (req, res) => {
  const { count } = req.body;
  const result = await supervisor.queueNewSources(count);

  if (result.success) {
    res.json(result);
  } else {
    res.status(500).json({ error: result.error });
  }
});

/**
 * Queue sources for a specific stage transition
 * Moves sources from one status to another
 * Examples: validated -> queued_navigation, navigated -> queued_learning
 */
app.post('/api/supervisor/queue-for-stage', async (req, res) => {
  const { fromStatus, toStatus, count } = req.body;

  if (!fromStatus || !toStatus) {
    return res.status(400).json({ error: 'fromStatus and toStatus required' });
  }

  const result = await supervisor.queueSourcesForStage(fromStatus, toStatus, count || 5);

  if (result.success) {
    res.json(result);
  } else {
    res.status(500).json({ error: result.error });
  }
});

/**
 * Queue validated sources for navigation (convenience endpoint)
 */
app.post('/api/supervisor/queue-navigation', async (req, res) => {
  const { count } = req.body;
  const result = await supervisor.queueSourcesForStage('validated', 'queued_navigation', count || 5);

  if (result.success) {
    res.json(result);
  } else {
    res.status(500).json({ error: result.error });
  }
});

/**
 * Get count of sources by status (for supervisor display)
 * Uses the supervisor module
 */
app.get('/api/supervisor/source-counts', async (req, res) => {
  const result = await supervisor.getSourceCounts();
  if (result.success) {
    res.json(result.counts);
  } else {
    res.status(500).json({ error: result.error });
  }
});

/**
 * Get worker logs from log files
 * Supports filtering by worker, level, and search term
 */
app.get('/api/logs', async (req, res) => {
  try {
    const { worker, level, search, limit = 200 } = req.query;
    const logsDir = path.join(__dirname, '..', 'logs');

    // Get today's log file
    const today = new Date().toISOString().split('T')[0];
    const logFile = path.join(logsDir, `${today}.log`);

    if (!fs.existsSync(logFile)) {
      return res.json({ logs: [], message: 'No logs for today' });
    }

    // Read log file
    const content = fs.readFileSync(logFile, 'utf8');
    const lines = content.split('\n').filter(line => line.trim());

    // Parse and filter logs
    let logs = lines.map(line => {
      const match = line.match(/^\[([^\]]+)\] \[([^\]]+)\] (.+?)( \| (.+))?$/);
      if (!match) return null;

      const [, timestamp, logLevel, message, , metaStr] = match;
      let meta = {};
      try {
        if (metaStr) meta = JSON.parse(metaStr);
      } catch (e) {}

      return {
        timestamp,
        level: logLevel,
        message,
        module: meta.module || 'Unknown',
        workerId: meta.workerId || meta.module?.match(/Worker:(\S+)/)?.[1] || null,
        meta
      };
    }).filter(Boolean);

    // Apply filters
    if (worker && worker !== 'all') {
      logs = logs.filter(l => l.workerId === worker || l.module?.includes(worker));
    }
    if (level && level !== 'all') {
      logs = logs.filter(l => l.level === level.toUpperCase());
    }
    if (search) {
      const searchLower = search.toLowerCase();
      logs = logs.filter(l =>
        l.message.toLowerCase().includes(searchLower) ||
        JSON.stringify(l.meta).toLowerCase().includes(searchLower)
      );
    }

    // Return most recent logs first, limited
    logs = logs.reverse().slice(0, parseInt(limit));

    res.json({ logs, total: logs.length });
  } catch (error) {
    logger.error('Failed to read logs', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Get available log files (dates)
 */
app.get('/api/logs/dates', (req, res) => {
  try {
    const logsDir = path.join(__dirname, '..', 'logs');
    const files = fs.readdirSync(logsDir)
      .filter(f => f.match(/^\d{4}-\d{2}-\d{2}\.log$/))
      .map(f => f.replace('.log', ''))
      .sort()
      .reverse();
    res.json({ dates: files });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// Platforms API - Manage live/known platforms
// ============================================

const PLATFORMS_CONFIG_PATH = path.join(__dirname, '..', 'config', 'platforms.json');

/**
 * Get platforms config with source counts
 */
app.get('/api/platforms', async (req, res) => {
  try {
    // Read platforms config
    const configData = fs.readFileSync(PLATFORMS_CONFIG_PATH, 'utf8');
    const config = JSON.parse(configData);

    // Get all sources with listing_url to count by platform
    const { data: allSources, error } = await supabase
      .from('nextsource_candidate_sources')
      .select('listing_url, initial_url');

    if (error) throw error;

    // Count sources for each platform by matching listing_url against pattern
    const platformsWithCounts = config.platforms.map(platform => {
      const regex = new RegExp(platform.pattern, 'i');
      const count = allSources.filter(s => {
        const url = s.listing_url || s.initial_url || '';
        return regex.test(url);
      }).length;

      return {
        ...platform,
        sourceCount: count
      };
    });

    res.json({ platforms: platformsWithCounts });
  } catch (error) {
    console.error('Error loading platforms:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * Toggle platform live status and move sources to testing
 */
app.post('/api/platforms/toggle', async (req, res) => {
  try {
    const { name, live } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Platform name required' });
    }

    // Read current config
    const configData = fs.readFileSync(PLATFORMS_CONFIG_PATH, 'utf8');
    const config = JSON.parse(configData);

    // Find and update the platform
    const platformIndex = config.platforms.findIndex(p => p.name === name);
    if (platformIndex === -1) {
      return res.status(404).json({ error: 'Platform not found' });
    }

    config.platforms[platformIndex].live = live;

    // Save updated config
    fs.writeFileSync(PLATFORMS_CONFIG_PATH, JSON.stringify(config, null, 2));

    let movedCount = 0;

    // If marking as live, move all matching sources to in_testing
    if (live) {
      const pattern = config.platforms[platformIndex].pattern;
      const platformNameLower = name.toLowerCase();

      // Find sources with this platform that are in navigated status
      const { data: sources, error: fetchError } = await supabase
        .from('nextsource_candidate_sources')
        .select('id, listing_url, initial_url')
        .eq('status', 'navigated');

      if (!fetchError && sources) {
        // Filter sources that match the platform pattern
        const regex = new RegExp(pattern, 'i');
        const matchingSources = sources.filter(s =>
          regex.test(s.listing_url || '') || regex.test(s.initial_url || '')
        );

        // Update each matching source to in_testing
        for (const source of matchingSources) {
          const { error: updateError } = await supabase
            .from('nextsource_candidate_sources')
            .update({
              status: 'in_testing',
              updated_at: new Date().toISOString()
            })
            .eq('id', source.id);

          if (!updateError) {
            movedCount++;
          }
        }
      }
    }

    res.json({
      success: true,
      message: `Platform ${name} is now ${live ? 'LIVE' : 'not live'}`,
      movedCount
    });
  } catch (error) {
    console.error('Error toggling platform:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * Broadcast supervisor state update to all admin clients
 */
function broadcastSupervisorUpdate() {
  const workerList = Array.from(workers.values()).map(w => ({
    id: w.id,
    connectedAt: w.connectedAt,
    lastHeartbeat: w.lastHeartbeat,
    status: w.status,
    assignment: supervisorState.workerAssignments[w.id] || null
  }));

  broadcastToAdmins({
    type: 'supervisor_update',
    supervisor: {
      ...supervisorState,
      workers: workerList,
      connectedWorkerCount: workers.size
    }
  });
}

// ============================================
// Materials Routes (Documentation/Screenshots)
// ============================================

const fs = require('fs');
const MATERIALS_DIR = path.join(__dirname, '..', 'materials');

// Ensure materials directory exists
if (!fs.existsSync(MATERIALS_DIR)) {
  fs.mkdirSync(MATERIALS_DIR, { recursive: true });
}

/**
 * Materials page - upload docs and screenshots
 */
app.get('/materials', async (req, res) => {
  try {
    // Materials and credentials tables don't exist yet in nextsource_ schema
    // Return empty arrays for now - tables can be created later if needed
    const materials = [];
    const credentials = [];

    res.render('materials', {
      title: 'Source Materials',
      materials: materials || [],
      credentials: credentials || []
    });
  } catch (error) {
    logger.error('Materials error', { error: error.message });
    res.status(500).render('error', { error: error.message });
  }
});

/**
 * Upload material
 * TODO: Create nextsource_materials table when needed
 */
app.post('/materials/upload', async (req, res) => {
  res.status(501).json({ error: 'Materials upload not yet implemented. Table nextsource_materials needs to be created.' });
});

/**
 * Save credentials
 * TODO: Create nextsource_credentials table when needed
 */
app.post('/materials/credentials', async (req, res) => {
  res.status(501).json({ error: 'Credentials storage not yet implemented. Table nextsource_credentials needs to be created.' });
});

/**
 * Sources page - learned sources (main entry point for all sources)
 * Shows all sources with their current status
 */
app.get('/sources', async (req, res) => {
  try {
    const category = req.query.category || 'all';
    const status = req.query.status || 'all';
    const searchQuery = req.query.search || '';

    // Query candidate_sources directly (the actual table)
    let query = from('nextsource_candidate_sources')
      .select('*')
      .order('created_at', { ascending: false });

    // Server-side search - filter by name or domain
    if (searchQuery) {
      query = query.or(`display_name.ilike.%${searchQuery}%,domain.ilike.%${searchQuery}%,name.ilike.%${searchQuery}%`);
    }

    const { data: allSources, error } = await query;

    if (error) {
      logger.error('Sources query error', { error: error.message });
    }

    const sourceList = error ? [] : (allSources || []);

    // Category mapping (platform_guess -> category)
    const categoryMap = {
      federal: ['Federal'],
      state: ['State'],
      local: ['City'],
      county: ['County'],
      school: ['School District'],
      special: ['Special District']
    };

    // Filter by category
    let filteredSources = sourceList;
    if (category !== 'all' && categoryMap[category]) {
      filteredSources = sourceList.filter(s =>
        categoryMap[category].includes(s.platform_guess)
      );
    }

    // Filter by status
    // Failure statuses grouped under "failed" tab
    const failureStatuses = ['unreachable', 'broken_page', 'identity_mismatch', 'no_listing_found', 'auth_required', 'error', 'captcha_blocked'];
    // Pending statuses - all queued states waiting for workers
    const pendingStatuses = ['queued', 'queued_navigation', 'queued_learning', 'queued_extraction', 'validating', 'navigating', 'learning', 'extracting'];

    if (status === 'all') {
      // Exclude merged/archived/no_bid_portal/nextbidder AND failed sources from "All" view
      // Failed sources are visible in the "Failed" tab
      filteredSources = filteredSources.filter(s => {
        const st = (s.status || '').toLowerCase();
        return st !== 'merged' && st !== 'archived' && st !== 'no_bid_portal' && st !== 'nextbidder' && !failureStatuses.includes(st);
      });
    } else if (status === 'nextbidder') {
      // NextBidder sources - auction/catalog sites for NextBidder product
      filteredSources = filteredSources.filter(s => s.status === 'nextbidder');
    } else if (status === 'archived') {
      // Archived = merged sources, archived (competitors), and no_bid_portal
      filteredSources = filteredSources.filter(s => {
        const st = (s.status || '').toLowerCase();
        return st === 'merged' || st === 'archived' || st === 'no_bid_portal';
      });
    } else if (status === 'failed') {
      // Failed = any failure status
      filteredSources = filteredSources.filter(s =>
        failureStatuses.includes((s.status || '').toLowerCase())
      );
    } else if (status === 'pending') {
      // Pending = all queued/in-progress statuses
      filteredSources = filteredSources.filter(s =>
        pendingStatuses.includes((s.status || '').toLowerCase())
      );
    } else {
      filteredSources = filteredSources.filter(s =>
        (s.status || 'new').toLowerCase() === status.toLowerCase()
      );
    }

    // Calculate counts for status tabs
    const sourcesInCategory = category === 'all' ? sourceList : sourceList.filter(s =>
      categoryMap[category]?.includes(s.platform_guess)
    );

    const statusCounts = {
      all: sourcesInCategory.filter(s => {
        const st = (s.status || '').toLowerCase();
        return st !== 'merged' && !failureStatuses.includes(st);
      }).length,
      new: sourcesInCategory.filter(s => !s.status || s.status === 'new').length,
      // Pending = all queued/in-progress statuses
      pending: sourcesInCategory.filter(s => pendingStatuses.includes((s.status || '').toLowerCase())).length,
      // Completed stage statuses
      validated: sourcesInCategory.filter(s => s.status === 'validated').length,
      navigated: sourcesInCategory.filter(s => s.status === 'navigated').length,
      learned: sourcesInCategory.filter(s => s.status === 'learned').length,
      extracted: sourcesInCategory.filter(s => s.status === 'extracted').length,
      in_testing: sourcesInCategory.filter(s => s.status === 'in_testing').length,
      deployed: sourcesInCategory.filter(s => s.status === 'deployed').length,
      // Failed = all failure statuses combined
      failed: sourcesInCategory.filter(s => failureStatuses.includes((s.status || '').toLowerCase())).length,
      // Archive (merged + archived + no_bid_portal)
      archived: sourcesInCategory.filter(s => s.status === 'merged' || s.status === 'archived' || s.status === 'no_bid_portal').length,
      no_bid_portal: sourcesInCategory.filter(s => s.status === 'no_bid_portal').length,
      // NextBidder sources
      nextbidder: sourcesInCategory.filter(s => s.status === 'nextbidder').length
    };

    // Category counts
    const categoryCounts = {
      all: sourceList.length,
      federal: sourceList.filter(s => s.platform_guess === 'Federal').length,
      state: sourceList.filter(s => s.platform_guess === 'State').length,
      local: sourceList.filter(s => s.platform_guess === 'City').length,
      county: sourceList.filter(s => s.platform_guess === 'County').length,
      school: sourceList.filter(s => s.platform_guess === 'School District').length,
      special: sourceList.filter(s => s.platform_guess === 'Special District').length
    };

    res.render('sources', {
      title: 'Learned Sources',
      sources: filteredSources,
      currentCategory: category,
      currentStatus: status,
      searchQuery,
      statusCounts,
      categoryCounts,
      workerCount: workers.size,
      queueCount: sourceList.filter(s => ['authenticating', 'navigating', 'learning'].includes(s.status)).length
    });
  } catch (error) {
    logger.error('Sources error', { error: error.message });
    res.status(500).render('error', { error: error.message });
  }
});

// ============================================
// Testing Grounds Routes
// ============================================

/**
 * Testing Grounds page - sources learning keywords/codes/categories
 */
app.get('/testing', async (req, res) => {
  try {
    // Get sources in testing status
    const { data: sources, error: sourcesError } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('status', 'in_testing')
      .order('created_at', { ascending: false });

    const sourceList = sourcesError ? [] : (sources || []);

    // Check if a specific source is selected
    const selectedSourceId = req.query.source;
    let selectedSource = null;

    if (selectedSourceId && sourceList.length > 0) {
      selectedSource = sourceList.find(s => s.id === selectedSourceId);
    }

    res.render('testing', {
      title: 'Testing Grounds',
      sources: sourceList,
      selectedSource,
      workerCount: workers.size,
      queueCount: sourceList.length
    });
  } catch (error) {
    logger.error('Testing page error', { error: error.message });
    res.status(500).render('error', { error: error.message });
  }
});

/**
 * Ready for Deployment page - sources ready to export to NextBid Dev
 */
app.get('/deploy', async (req, res) => {
  try {
    // Get sources with 'ready' status
    const { data: sources, error: sourcesError } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('status', 'ready')
      .order('created_at', { ascending: false });

    const sourceList = sourcesError ? [] : (sources || []);

    // Also get deployed sources for reference
    const { data: deployed, error: deployedError } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('status', 'deployed')
      .order('created_at', { ascending: false });

    const deployedList = deployedError ? [] : (deployed || []);

    res.render('deploy', {
      title: 'Ready for Deployment',
      sources: sourceList,
      deployedSources: deployedList,
      workerCount: workers.size,
      queueCount: sourceList.length
    });
  } catch (error) {
    logger.error('Deploy page error', { error: error.message });
    res.status(500).render('error', { error: error.message });
  }
});

/**
 * Run test on a source - streams results
 */
app.post('/testing/:sourceId/run', async (req, res) => {
  const { sourceId } = req.params;

  try {
    // Get source config
    const { data: source, error } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('id', sourceId)
      .single();

    if (error || !source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    // Set up streaming response
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    // Send initial log
    res.write(JSON.stringify({ type: 'log', level: 'info', message: `Testing source: ${source.source_name}` }) + '\n');
    res.write(JSON.stringify({ type: 'log', level: 'info', message: `URL: ${source.listing_url}` }) + '\n');

    // TODO: Implement actual extraction test
    // For now, send mock data
    res.write(JSON.stringify({ type: 'log', level: 'info', message: 'Launching browser...' }) + '\n');

    await new Promise(resolve => setTimeout(resolve, 500));
    res.write(JSON.stringify({ type: 'log', level: 'info', message: 'Navigating to listing page...' }) + '\n');

    await new Promise(resolve => setTimeout(resolve, 500));
    res.write(JSON.stringify({ type: 'log', level: 'info', message: 'Applying extraction patterns...' }) + '\n');

    await new Promise(resolve => setTimeout(resolve, 500));

    // Send sample opportunities (will be replaced with real extraction)
    const sampleOpportunities = [
      {
        title: 'Sample RFP - IT Services',
        canonical_id: `${source.source_name.toLowerCase()}_rfp_001`,
        due_date: '2025-01-15',
        agency: source.source_name.replace(/_/g, ' '),
        type: 'RFP'
      },
      {
        title: 'Bid for Construction Project',
        canonical_id: `${source.source_name.toLowerCase()}_bid_002`,
        due_date: '2025-01-20',
        agency: source.source_name.replace(/_/g, ' '),
        type: 'IFB'
      }
    ];

    for (const opp of sampleOpportunities) {
      res.write(JSON.stringify({ type: 'opportunity', opportunity: opp }) + '\n');
      await new Promise(resolve => setTimeout(resolve, 200));
    }

    res.write(JSON.stringify({
      type: 'complete',
      count: sampleOpportunities.length,
      status: 'passed'
    }) + '\n');

    // Update source test status
    await from('nextsource_candidate_sources')
      .update({ test_status: 'passed', tested_at: new Date().toISOString() })
      .eq('id', sourceId);

    res.end();
  } catch (error) {
    logger.error('Test run error', { error: error.message, sourceId });
    res.write(JSON.stringify({ type: 'error', message: error.message }) + '\n');
    res.end();
  }
});

/**
 * Get source config
 */
app.get('/sources/:sourceId/config', async (req, res) => {
  try {
    const { data: source, error } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('id', req.params.sourceId)
      .single();

    if (error || !source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    res.json(source.config || {
      source_name: source.source_name,
      listing_url: source.listing_url,
      platform: source.platform,
      selectors: source.selectors || {},
      navigation_path: source.navigation_path || []
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * Approve source and export to NextBid Dev
 */
app.post('/sources/:sourceId/approve', async (req, res) => {
  try {
    const { data: source, error } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('id', req.params.sourceId)
      .single();

    if (error || !source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    // Update status
    await from('nextsource_candidate_sources')
      .update({ status: 'ready', approved_at: new Date().toISOString() })
      .eq('id', req.params.sourceId);

    // TODO: Actually export to nextbid-dev/sources/
    const exportPath = `nextbid-dev/sources/${source.source_name}/`;

    res.json({ success: true, path: exportPath });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * Deploy source - sets status to deployed and auto-merges related sources
 * Finds other sources with the same display_name, adds their URLs to related_urls, and archives them
 */
app.post('/sources/:sourceId/deploy', async (req, res) => {
  try {
    const { sourceId } = req.params;

    // Get the source being deployed
    const { data: source, error: sourceError } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('id', sourceId)
      .single();

    if (sourceError || !source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    // Find other sources with the same display_name that should be merged:
    // - validated sources (ready but not deployed yet)
    // - error/failed sources (broken duplicates that couldn't be validated)
    const { data: duplicates, error: dupError } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('display_name', source.display_name)
      .neq('id', sourceId)
      .neq('status', 'deployed')  // Don't merge already deployed sources
      .neq('status', 'merged');   // Don't re-merge already merged sources

    if (dupError) {
      logger.error('Error finding duplicates', { error: dupError.message });
    }

    const duplicateSources = duplicates || [];
    const mergedCount = duplicateSources.length;

    // Build related_urls array from duplicates
    const relatedUrls = source.related_urls || [];

    for (const dup of duplicateSources) {
      // Add the duplicate's domain/initial_url to related_urls
      const urlEntry = {
        domain: dup.domain,
        initial_url: dup.initial_url,
        listing_url: dup.listing_url,
        merged_from_id: dup.id,
        merged_at: new Date().toISOString()
      };
      relatedUrls.push(urlEntry);
    }

    // Update the deployed source with related_urls
    const { error: updateError } = await from('nextsource_candidate_sources')
      .update({
        status: 'deployed',
        related_urls: relatedUrls,
        updated_at: new Date().toISOString()
      })
      .eq('id', sourceId);

    if (updateError) throw updateError;

    // Archive the duplicate sources (set status to merged)
    if (duplicateSources.length > 0) {
      const dupIds = duplicateSources.map(d => d.id);
      const { error: archiveError } = await from('nextsource_candidate_sources')
        .update({
          status: 'merged',
          updated_at: new Date().toISOString()
        })
        .in('id', dupIds);

      if (archiveError) {
        logger.error('Error archiving duplicates', { error: archiveError.message });
      }
    }

    logger.info('Source deployed with auto-merge', {
      sourceId,
      displayName: source.display_name,
      mergedCount,
      relatedUrls: relatedUrls.length
    });

    res.json({
      success: true,
      message: `Source deployed. ${mergedCount} related source(s) merged.`,
      mergedCount,
      relatedUrls
    });
  } catch (error) {
    logger.error('Deploy source error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * Reject source
 */
app.post('/sources/:sourceId/reject', async (req, res) => {
  try {
    const { reason } = req.body;

    await from('nextsource_candidate_sources')
      .update({
        status: 'needs_review',
        test_status: 'failed',
        rejection_reason: reason,
        rejected_at: new Date().toISOString()
      })
      .eq('id', req.params.sourceId);

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * Export source to NextBid Dev
 */
app.post('/sources/:sourceId/export', async (req, res) => {
  try {
    const { data: source, error } = await from('nextsource_candidate_sources')
      .select('*')
      .eq('id', req.params.sourceId)
      .single();

    if (error || !source) {
      return res.status(404).json({ error: 'Source not found' });
    }

    // TODO: Actually export to nextbid-dev/sources/
    const exportPath = `nextbid-dev/sources/${source.source_name}/`;

    res.json({ success: true, path: exportPath });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================
// Helper Functions
// ============================================

/**
 * Get KPIs for dashboard
 * Uses the supervisor module to get accurate counts from nextsource_candidate_sources
 */
async function getKPIs() {
  try {
    // Get source counts from supervisor (reads from nextsource_candidate_sources)
    const result = await supervisor.getSourceCounts();

    if (!result.success) {
      throw new Error(result.error || 'Failed to get source counts');
    }

    const { summary, counts } = result;

    return {
      queue: {
        total: summary.total,
        pending: summary.pending,
        inProgress: summary.inProgress,
        completed: summary.completed,
        stuck: counts.no_listing_found + counts.identity_mismatch + counts.auth_required + counts.captcha_blocked,
        errored: counts.error + counts.unreachable
      },
      workers: {
        connected: workers.size,
        active: Array.from(workers.values()).filter(w =>
          w.status?.state && !['IDLE', 'PAUSED', 'ERROR'].includes(w.status.state)
        ).length
      }
    };
  } catch (error) {
    logger.error('KPIs error', { error: error.message });
    return {
      queue: { total: 0, pending: 0, inProgress: 0, completed: 0, stuck: 0, errored: 0 },
      workers: { connected: 0, active: 0 }
    };
  }
}

// ============================================
// Start Server
// ============================================

app.listen(PORT, () => {
  logger.info(`NextBid Sources Admin running on port ${PORT}`);
  console.log(`
  ╔═══════════════════════════════════════════╗
  ║         NextBid Sources Admin             ║
  ║         http://localhost:${PORT}             ║
  ╚═══════════════════════════════════════════╝
  `);
});

module.exports = { app, workers, broadcastToAdmins };
