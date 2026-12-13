-- 014 Running many copies of the API at once (scaling out behind a load balancer).
--
-- Rate limits must be counted in one shared place, otherwise each copy of the API counts
-- separately and a user gets N times the allowed attempts. This table is that shared counter
-- (used when RATE_LIMIT_STORE=database). UNLOGGED: faster, and losing the counts in a database
-- crash only resets the limits, which is harmless.
CREATE UNLOGGED TABLE rate_limit_hits (
    key          varchar(300) NOT NULL,
    window_start timestamptz  NOT NULL,
    hits         integer      NOT NULL DEFAULT 1,
    PRIMARY KEY (key, window_start)
);

-- Count one hit and return the total for this window. Fixed windows, aligned to the window length.
CREATE OR REPLACE FUNCTION rate_limit_hit(k varchar, window_seconds integer) RETURNS TABLE (hits integer, reset_at timestamptz) AS $$
    INSERT INTO rate_limit_hits (key, window_start, hits)
    VALUES (k, to_timestamp(floor(extract(epoch FROM now()) / window_seconds) * window_seconds), 1)
    ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limit_hits.hits + 1
    RETURNING rate_limit_hits.hits, rate_limit_hits.window_start + make_interval(secs => window_seconds);
$$ LANGUAGE sql;

-- Housekeeping: old windows are deleted (run hourly by one copy of the API).
CREATE OR REPLACE FUNCTION purge_rate_limits() RETURNS integer AS $$
DECLARE n integer;
BEGIN
    DELETE FROM rate_limit_hits WHERE window_start < now() - interval '1 day';
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END;
$$ LANGUAGE plpgsql;

-- The audit log and notifications grow fastest; these keep the common reads on an index.
CREATE INDEX IF NOT EXISTS audit_log_created ON audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_by_user ON notifications (user_id, created_at DESC);
