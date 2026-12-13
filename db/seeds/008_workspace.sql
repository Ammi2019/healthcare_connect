-- The clinician workspace is the only assessment that can be started (migration 015).
-- Safe to run again: earlier seeds may have set other modules active.
UPDATE assessment_modules SET active = (code = 'workspace');
