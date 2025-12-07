/**
 * Activity Log Helper
 *
 * Appends timestamped events to a source's activity_log JSONB array.
 * This tracks every significant event throughout the source's lifecycle.
 */

const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

/**
 * Append an activity log entry to a source
 *
 * @param {string} sourceId - The source UUID
 * @param {string} event - Event name (e.g., 'claimed', 'validation_started', 'validation_completed')
 * @param {string} workerId - Worker ID that performed the action (optional)
 * @param {object} details - Additional details about the event (optional)
 */
async function appendActivityLog(sourceId, event, workerId = null, details = null) {
  try {
    const logEntry = {
      timestamp: new Date().toISOString(),
      event,
      worker_id: workerId,
      details
    };

    // Fetch current log, append, and update
    const { data: current } = await supabase
      .from('nextsource_candidate_sources')
      .select('activity_log')
      .eq('id', sourceId)
      .single();

    // Handle activity_log being a string (JSON) or null
    let currentLog = current?.activity_log || [];
    if (typeof currentLog === 'string') {
      try {
        currentLog = JSON.parse(currentLog);
      } catch {
        currentLog = [];
      }
    }
    if (!Array.isArray(currentLog)) {
      currentLog = [];
    }
    currentLog.push(logEntry);

    const { error } = await supabase
      .from('nextsource_candidate_sources')
      .update({ activity_log: currentLog })
      .eq('id', sourceId);

    if (error) {
      console.warn(`[ActivityLog] Failed to log activity for ${sourceId}: ${error.message}`);
    }
  } catch (err) {
    console.warn(`[ActivityLog] Error logging activity for ${sourceId}: ${err.message}`);
  }
}

module.exports = { appendActivityLog };
