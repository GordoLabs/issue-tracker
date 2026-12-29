-- migrate:up

-- Postgres ran is_known_user(), a query of its own, for every issue a list
-- reads. Inside a subselect it runs once per statement. The answer is the
-- same: it depends on the current user only, never on the row.
ALTER POLICY issues_select ON issue_tracker.issues
	USING ((SELECT issue_tracker.is_known_user()));

-- migrate:down

ALTER POLICY issues_select ON issue_tracker.issues
	USING (issue_tracker.is_known_user());
