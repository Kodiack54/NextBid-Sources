/**
 * Supervisor Module
 *
 * Manages worker assignments and source queue operations.
 * The supervisor is YOU (the human) - this module provides the tools
 * for you to control workers and manage the processing pipeline.
 *
 * Key responsibilities:
 * - Worker role assignments (validation, navigation, learning, extraction, manual)
 * - Queue management (move sources from 'new' to 'queued' for processing)
 * - Source counts and status tracking
 * - Batch operations
 */

const { Logger } = require('../shared/logger');
const { from } = require('../shared/nbs-db');

const logger = new Logger('Supervisor');

// Valid work roles that workers can be assigned
const WORK_ROLES = ['validation', 'navigation', 'learning', 'extraction'];
const ALL_ROLES = [...WORK_ROLES, 'manual'];

// Source status progression
const STATUS_PROGRESSION = {
  'new': 'queued',
  'queued': 'validated',
  'validated': 'navigated',
  'navigated': 'learned',
  'learned': 'extracted'
};

// Map roles to source statuses they work on
const ROLE_TO_STATUS = {
  validation: 'queued',
  navigation: 'queued_navigation',
  learning: 'queued_learning',
  extraction: 'queued_extraction'
};

/**
 * Supervisor state - tracks assignments and batch operations
 */
const state = {
  workerAssignments: {},  // workerId -> { role, assignedAt }
  batchInProgress: false,
  batchStage: null,
  batchProgress: { processed: 0, total: 0 }
};

/**
 * Get the current supervisor state
 */
function getState() {
  return { ...state };
}

/**
 * Get worker assignments
 */
function getWorkerAssignments() {
  return { ...state.workerAssignments };
}

/**
 * Assign a role to a worker
 * @param {string} workerId - The worker ID
 * @param {string|null} role - Role to assign (null to clear)
 * @returns {object} - { success, role, message }
 */
function assignWorkerRole(workerId, role) {
  if (!workerId) {
    return { success: false, error: 'workerId required' };
  }

  // Clear assignment
  if (!role || role === '') {
    delete state.workerAssignments[workerId];
    logger.info('Worker assignment cleared', { workerId });
    return { success: true, workerId, role: null, message: 'Assignment cleared' };
  }

  // Validate role
  if (!ALL_ROLES.includes(role)) {
    return { success: false, error: `Invalid role. Must be one of: ${ALL_ROLES.join(', ')}` };
  }

  // Set assignment
  state.workerAssignments[workerId] = {
    role,
    assignedAt: new Date().toISOString()
  };

  logger.info('Worker role assigned', { workerId, role });
  return { success: true, workerId, role, message: `Assigned ${role} role` };
}

/**
 * Get assignment for a specific worker
 */
function getWorkerAssignment(workerId) {
  return state.workerAssignments[workerId] || null;
}

/**
 * Check if a role is a valid work role (not manual)
 */
function isWorkRole(role) {
  return WORK_ROLES.includes(role);
}

/**
 * Queue sources for a specific stage
 * @param {string} fromStatus - The current status to move from
 * @param {string} toStatus - The status to move to
 * @param {number} count - Number of sources to queue
 * @returns {object} - { success, message, count, sources }
 */
async function queueSourcesForStage(fromStatus, toStatus, count = 5) {
  const limit = Math.min(count || 5, 50);

  try {
    // Get sources with the specified status
    const { data: sources, error: fetchError } = await from('nextsource_candidate_sources')
      .select('id, display_name, domain')
      .eq('status', fromStatus)
      .order('created_at', { ascending: true })
      .limit(limit);

    if (fetchError) throw fetchError;

    if (!sources || sources.length === 0) {
      logger.info(`No sources with status '${fromStatus}' to queue`);
      return {
        success: true,
        message: `No sources with status '${fromStatus}' to queue`,
        count: 0,
        sources: []
      };
    }

    // Update them to the new status
    const sourceIds = sources.map(s => s.id);
    const { error: updateError } = await from('nextsource_candidate_sources')
      .update({
        status: toStatus,
        updated_at: new Date().toISOString()
      })
      .in('id', sourceIds);

    if (updateError) throw updateError;

    logger.info(`Queued sources: ${fromStatus} -> ${toStatus}`, {
      count: sources.length,
      sources: sources.map(s => s.domain)
    });

    return {
      success: true,
      message: `Moved ${sources.length} source(s) from '${fromStatus}' to '${toStatus}'`,
      count: sources.length,
      sources: sources.map(s => ({ id: s.id, domain: s.domain, name: s.display_name }))
    };

  } catch (error) {
    logger.error('Queue sources for stage error', { error: error.message, fromStatus, toStatus });
    return { success: false, error: error.message };
  }
}

/**
 * Queue sources from "new" status to "queued" for validation
 * This is the main way to feed work into the pipeline
 * @param {number} count - Number of sources to queue (default 5, max 50)
 * @returns {object} - { success, message, count, sources }
 */
async function queueNewSources(count = 5) {
  const limit = Math.min(count || 5, 50);

  try {
    // Get sources with 'new' status
    const { data: newSources, error: fetchError } = await from('nextsource_candidate_sources')
      .select('id, display_name, domain')
      .eq('status', 'new')
      .order('created_at', { ascending: true })
      .limit(limit);

    if (fetchError) throw fetchError;

    if (!newSources || newSources.length === 0) {
      logger.info('No new sources to queue');
      return {
        success: true,
        message: 'No new sources to queue',
        count: 0,
        sources: []
      };
    }

    // Update them to 'queued' status
    const sourceIds = newSources.map(s => s.id);
    const { error: updateError } = await from('nextsource_candidate_sources')
      .update({
        status: 'queued',
        updated_at: new Date().toISOString()
      })
      .in('id', sourceIds);

    if (updateError) throw updateError;

    logger.info('Queued new sources for validation', {
      count: newSources.length,
      sources: newSources.map(s => s.domain)
    });

    return {
      success: true,
      message: `Queued ${newSources.length} source(s) for validation`,
      count: newSources.length,
      sources: newSources.map(s => ({ id: s.id, domain: s.domain, name: s.display_name }))
    };

  } catch (error) {
    logger.error('Queue new sources error', { error: error.message });
    return { success: false, error: error.message };
  }
}

/**
 * Get count of sources by status
 * Returns all statuses found in the database, grouped into categories
 * @returns {object} - { success, counts, byStatus, total }
 */
async function getSourceCounts() {
  try {
    const { data: sources, error } = await from('nextsource_candidate_sources')
      .select('status');

    if (error) throw error;

    // Count by exact status
    const byStatus = {};
    for (const s of (sources || [])) {
      const status = s.status || 'unknown';
      byStatus[status] = (byStatus[status] || 0) + 1;
    }

    // Group into categories for pipeline view
    const counts = {
      // Pipeline stages (ready for work)
      new: byStatus['new'] || 0,
      queued: byStatus['queued'] || 0,
      validated: byStatus['validated'] || 0,
      queued_navigation: byStatus['queued_navigation'] || 0,
      navigated: byStatus['navigated'] || 0,
      learned: byStatus['learned'] || 0,
      extracted: byStatus['extracted'] || 0,
      deployed: byStatus['deployed'] || 0,

      // In-progress statuses
      validating: byStatus['validating'] || 0,
      navigating: byStatus['navigating'] || 0,
      learning: byStatus['learning'] || 0,
      extracting: byStatus['extracting'] || 0,

      // Failed/error statuses
      error: byStatus['error'] || 0,
      unreachable: byStatus['unreachable'] || 0,
      no_listing_found: byStatus['no_listing_found'] || 0,
      identity_mismatch: byStatus['identity_mismatch'] || 0,
      auth_required: byStatus['auth_required'] || 0,
      captcha_blocked: byStatus['captcha_blocked'] || 0,

      // Other
      merged: byStatus['merged'] || 0
    };

    // Calculate summary totals
    const inProgress = counts.validating + counts.navigating + counts.learning + counts.extracting;
    const failed = counts.error + counts.unreachable + counts.no_listing_found +
                   counts.identity_mismatch + counts.auth_required + counts.captcha_blocked;
    const completed = counts.navigated + counts.learned + counts.extracted + counts.deployed;
    const pending = counts.new + counts.queued + counts.validated + counts.queued_navigation;

    return {
      success: true,
      counts,
      byStatus,
      summary: {
        total: sources?.length || 0,
        pending,
        inProgress,
        completed,
        failed,
        merged: counts.merged
      }
    };

  } catch (error) {
    logger.error('Get source counts error', { error: error.message });
    return { success: false, error: error.message };
  }
}

/**
 * Get sources ready for a specific stage
 * @param {string} stage - Stage name (validation, navigation, learning, extraction)
 * @param {number} limit - Max sources to return
 */
async function getSourcesForStage(stage, limit = 10) {
  const status = ROLE_TO_STATUS[stage];
  if (!status) {
    return { success: false, error: `Invalid stage: ${stage}` };
  }

  try {
    const { data, error } = await from('nextsource_candidate_sources')
      .select('id, display_name, domain, status, updated_at')
      .eq('status', status)
      .order('updated_at', { ascending: true })
      .limit(limit);

    if (error) throw error;

    return {
      success: true,
      stage,
      status,
      count: data?.length || 0,
      sources: data || []
    };

  } catch (error) {
    logger.error('Get sources for stage error', { error: error.message, stage });
    return { success: false, error: error.message };
  }
}

/**
 * Start a batch operation
 */
function startBatch(stage, total) {
  state.batchInProgress = true;
  state.batchStage = stage;
  state.batchProgress = { processed: 0, total };
  logger.info('Batch started', { stage, total });
}

/**
 * Update batch progress
 */
function updateBatchProgress(processed) {
  state.batchProgress.processed = processed;
}

/**
 * Stop batch operation
 */
function stopBatch() {
  const result = {
    stage: state.batchStage,
    processed: state.batchProgress.processed,
    total: state.batchProgress.total
  };

  state.batchInProgress = false;
  state.batchStage = null;
  state.batchProgress = { processed: 0, total: 0 };

  logger.info('Batch stopped', result);
  return result;
}

/**
 * Check if batch is in progress
 */
function isBatchInProgress() {
  return state.batchInProgress;
}

module.exports = {
  // Constants
  WORK_ROLES,
  ALL_ROLES,
  ROLE_TO_STATUS,
  STATUS_PROGRESSION,

  // State
  getState,
  getWorkerAssignments,
  getWorkerAssignment,

  // Worker management
  assignWorkerRole,
  isWorkRole,

  // Queue operations
  queueSourcesForStage,
  queueNewSources,
  getSourceCounts,
  getSourcesForStage,

  // Batch operations
  startBatch,
  updateBatchProgress,
  stopBatch,
  isBatchInProgress
};
