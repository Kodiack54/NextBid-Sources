/**
 * Dashboard JavaScript
 *
 * Handles real-time updates from WebSocket and UI interactions.
 */

// Activity log
const activityLog = [];
const maxActivityItems = 50;

function addActivity(message, type = 'info') {
  const now = new Date();
  const timeStr = now.toLocaleTimeString();

  activityLog.unshift({
    time: timeStr,
    message,
    type,
    timestamp: now.getTime()
  });

  // Keep only recent items
  while (activityLog.length > maxActivityItems) {
    activityLog.pop();
  }

  updateActivityUI();
}

function updateActivityUI() {
  const container = document.getElementById('activity-log');
  if (!container) return;

  container.innerHTML = activityLog.map(item => `
    <div class="activity-item activity-${item.type}">
      <span class="activity-time">${item.time}</span>
      <span class="activity-message">${item.message}</span>
    </div>
  `).join('');
}

// KPI updates
function updateKPI(id, value) {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = value;
  }
}

// Worker card updates
function updateWorkerCard(workerId, status) {
  let card = document.querySelector(`.worker-card[data-worker-id="${workerId}"]`);

  if (!card) {
    // Create new card
    const grid = document.getElementById('workers-grid');
    if (!grid) return;

    // Remove empty state if present
    const emptyState = grid.querySelector('.empty-state');
    if (emptyState) {
      emptyState.remove();
    }

    card = document.createElement('div');
    card.className = 'worker-card';
    card.dataset.workerId = workerId;
    grid.appendChild(card);
  }

  const state = status?.state || 'IDLE';
  const task = status?.currentTask;
  const watching = status?.watching || false;

  card.innerHTML = `
    <div class="worker-header">
      <span class="worker-name">${workerId}</span>
      <span class="worker-state state-${state.toLowerCase()}">${state}</span>
      ${watching ? '<span class="watching-indicator" title="Browser visible">👁</span>' : ''}
    </div>
    <div class="worker-body">
      ${task ? `
        <div class="worker-task">
          <strong>Current:</strong> ${task.source_name || task.url}
        </div>
      ` : ''}
      <div class="worker-meta">
        <span>Last update: ${new Date().toLocaleTimeString()}</span>
      </div>
    </div>
    <div class="worker-actions">
      <button class="btn btn-sm" onclick="pauseWorker('${workerId}')">Pause</button>
      <button class="btn btn-sm" onclick="resumeWorker('${workerId}')">Resume</button>
      <button class="btn btn-sm btn-watch ${watching ? 'watching' : ''}" onclick="toggleWatch('${workerId}')">
        ${watching ? 'Hide' : 'Watch'}
      </button>
    </div>
  `;
}

function removeWorkerCard(workerId) {
  const card = document.querySelector(`.worker-card[data-worker-id="${workerId}"]`);
  if (card) {
    card.remove();
  }

  // Check if grid is empty
  const grid = document.getElementById('workers-grid');
  if (grid && grid.children.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <p>No workers connected</p>
        <p class="hint">Start a worker with: <code>npm run worker -- --id worker-1 --port 10098</code></p>
      </div>
    `;
  }
}

// Worker controls
function pauseWorker(workerId) {
  adminWS.send({ type: 'pause_worker', workerId });
  addActivity(`Pause sent to ${workerId}`, 'info');
}

function resumeWorker(workerId) {
  adminWS.send({ type: 'resume_worker', workerId });
  addActivity(`Resume sent to ${workerId}`, 'info');
}

async function toggleWatch(workerId) {
  try {
    const response = await fetch(`/api/workers/${workerId}/watch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}) // Toggle mode - server will tell worker to flip state
    });

    const result = await response.json();
    if (result.success) {
      addActivity(`Watch toggle sent to ${workerId}`, 'info');
    } else {
      addActivity(`Watch failed: ${result.error}`, 'error');
    }
  } catch (error) {
    addActivity(`Watch error: ${error.message}`, 'error');
  }
}

// WebSocket event handlers
adminWS.on('connected', () => {
  addActivity('Connected to server', 'success');
});

adminWS.on('disconnected', () => {
  addActivity('Disconnected from server', 'error');
});

adminWS.on('init', (data) => {
  updateKPI('worker-count', `${data.workerCount} connected`);

  // Update worker cards
  for (const worker of data.workers) {
    updateWorkerCard(worker.id, worker.status);
  }

  addActivity(`Initialized with ${data.workerCount} worker(s)`, 'info');
});

adminWS.on('worker_connected', (data) => {
  updateKPI('worker-count', `${data.workerCount} connected`);
  addActivity(`Worker connected: ${data.workerId}`, 'success');
});

adminWS.on('worker_disconnected', (data) => {
  updateKPI('worker-count', `${data.workerCount} connected`);
  removeWorkerCard(data.workerId);
  addActivity(`Worker disconnected: ${data.workerId}`, 'warning');
});

adminWS.on('worker_status', (data) => {
  updateWorkerCard(data.workerId, data.status);
});

adminWS.on('worker_state_change', (data) => {
  updateWorkerCard(data.workerId, { state: data.currentState, currentTask: data.task });
  addActivity(`${data.workerId}: ${data.previousState} → ${data.currentState}`, 'info');
});

adminWS.on('phase_started', (data) => {
  addActivity(`${data.workerId}: Started ${data.phase}`, 'info');
});

adminWS.on('phase_complete', (data) => {
  addActivity(`${data.workerId}: Completed ${data.phase}`, 'success');
});

adminWS.on('phase_stuck', (data) => {
  addActivity(`${data.workerId}: Stuck in ${data.phase} - ${data.reason}`, 'warning');
});

adminWS.on('task_complete', (data) => {
  addActivity(`${data.workerId}: Task completed successfully`, 'success');
  refreshKPIs();
});

adminWS.on('task_error', (data) => {
  addActivity(`${data.workerId}: Task error - ${data.error}`, 'error');
  refreshKPIs();
});

// Quick Add Form
document.getElementById('quick-add-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();

  const form = e.target;
  const url = form.url.value.trim();
  let sourceName = form.source_name.value.trim();

  if (!url) {
    alert('Please enter a URL');
    return;
  }

  // Generate source name if not provided
  if (!sourceName) {
    try {
      const hostname = new URL(url).hostname;
      sourceName = hostname
        .replace(/^www\./, '')
        .replace(/\.(gov|org|com|net|edu)$/, '')
        .replace(/\./g, '_')
        .split('-')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join('_');
    } catch {
      sourceName = 'Unknown_Source';
    }
  }

  try {
    const response = await fetch('/queue/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, source_name: sourceName })
    });

    const result = await response.json();

    if (result.success) {
      addActivity(`Added to queue: ${sourceName}`, 'success');
      form.reset();
      refreshKPIs();
    } else {
      addActivity(`Failed to add: ${result.error}`, 'error');
    }
  } catch (error) {
    addActivity(`Error: ${error.message}`, 'error');
  }
});

// Refresh KPIs
async function refreshKPIs() {
  try {
    const response = await fetch('/api/kpis');
    const kpis = await response.json();

    updateKPI('kpi-queue-total', kpis.queue.total);
    updateKPI('kpi-pending', kpis.queue.pending);
    updateKPI('kpi-in-progress', kpis.queue.inProgress);
    updateKPI('kpi-completed', kpis.queue.completed);
    updateKPI('kpi-stuck', kpis.queue.stuck);
    updateKPI('kpi-errors', kpis.queue.errored);
  } catch (error) {
    console.error('Failed to refresh KPIs:', error);
  }
}

// Update heartbeat times
function updateHeartbeatTimes() {
  document.querySelectorAll('.heartbeat-time').forEach(el => {
    const time = parseInt(el.dataset.time);
    if (time) {
      const seconds = Math.floor((Date.now() - time) / 1000);
      if (seconds < 60) {
        el.textContent = `${seconds}s ago`;
      } else if (seconds < 3600) {
        el.textContent = `${Math.floor(seconds / 60)}m ago`;
      } else {
        el.textContent = `${Math.floor(seconds / 3600)}h ago`;
      }
    }
  });
}

// Periodic updates
setInterval(updateHeartbeatTimes, 1000);
setInterval(refreshKPIs, 30000);

// Initial load
addActivity('Dashboard loaded', 'info');
