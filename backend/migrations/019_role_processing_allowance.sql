ALTER TABLE resource_daily_usage
    DROP CONSTRAINT resource_daily_usage_used_check,
    ADD CONSTRAINT resource_daily_usage_used_check CHECK (used BETWEEN 0 AND 5);
