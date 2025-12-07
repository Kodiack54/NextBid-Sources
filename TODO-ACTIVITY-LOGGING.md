# Activity Logging - COMPLETED

All phases now have full lifecycle activity logging implemented using a single `activity_log` JSONB column.

## Architecture Decision
**Single source of truth**: All timestamps and events are stored in the `activity_log` JSONB array.
- No separate timestamp columns (`claimed_at`, `validation_started_at`, etc.)
- Timeline and duration calculations derive from activity_log entries
- Avoids redundant data storage

## Completed
- [x] Validation phase - `claimed`, `validation_started`, `validation_completed`, `released` events
- [x] Activity log helper at `shared/activityLog.js`
- [x] Details modal with scrollable activity log box
- [x] Stall detection (warns if claimed but not started within 60 seconds)
- [x] Navigation phase - `navigation_started`, `navigation_completed` events
- [x] Pattern Learning phase - `learning_started`, `learning_completed` events
- [x] Extraction phase - `extraction_started`, `extraction_completed` events
- [x] Source Generation phase - `generation_started`, `generation_completed` events
- [x] CSS color classes for all event types in the modal
- [x] Modal timeline derives timestamps from activity_log (no separate columns needed)
- [x] Duration calculation from activity_log events

## SQL Migration (run if not already done)
```sql
ALTER TABLE nextsource_candidate_sources
ADD COLUMN IF NOT EXISTS activity_log JSONB DEFAULT '[]'::jsonb;
```

## Event Types and Colors
| Event | Color | Meaning |
|-------|-------|---------|
| `claimed` | Blue | Worker picked up source from queue |
| `*_started` | Orange | Phase started (validation, navigation, learning, extraction, generation) |
| `*_completed` | Green | Phase finished |
| `released` | Purple | Worker released the source |
| `error` | Red | An error occurred |

## Files Modified
- `worker/taskRunner.js` - Added logging to all phases
- `worker/index.js` - Already had `claimed` logging
- `shared/activityLog.js` - Activity log helper (already existed)
- `admin/views/partials/source-details-modal.ejs` - CSS for new event types

## Stall Detection
The modal automatically detects stalls:
- If a worker claims a source but doesn't start validation within 60 seconds
- Shows a warning banner with how long the stall has been
