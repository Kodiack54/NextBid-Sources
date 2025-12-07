-- Migration: Add activity_log column to nextsource_candidate_sources
-- This column stores the full lifecycle history of each source

ALTER TABLE nextsource_candidate_sources
ADD COLUMN IF NOT EXISTS activity_log JSONB DEFAULT '[]'::jsonb;

-- Add comment describing the column
COMMENT ON COLUMN nextsource_candidate_sources.activity_log IS 'Array of lifecycle events: [{timestamp, event, worker_id, details}]';

-- Events tracked:
-- - claimed: Worker picked up source from queue
-- - validation_started: Worker began validation phase
-- - validation_completed: Validation finished (success or failure)
-- - released: Worker released the source
-- - navigation_started: Worker began navigation phase
-- - navigation_completed: Navigation finished
-- - learning_started: Worker began pattern learning phase
-- - learning_completed: Pattern learning finished
-- - extraction_started: Worker began extraction phase
-- - extraction_completed: Extraction finished
-- - source_generation_started: Worker began source generation
-- - source_generation_completed: Source generation finished
