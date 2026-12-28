ALTER TABLE organization
    DROP CONSTRAINT organization_season_check,
    ADD CONSTRAINT organization_season_check
        CHECK (season IN ('default', 'tet', 'christmas', 'mid_autumn'));
