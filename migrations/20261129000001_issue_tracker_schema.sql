-- migrate:up

-- The API connects as this role. It owns nothing, so row-level security and
-- the column grants below always apply to it. Deployments give it a login.
DO $$
BEGIN
	IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'issue_tracker_app') THEN
		CREATE ROLE issue_tracker_app NOLOGIN;
	END IF;
END
$$;

CREATE SCHEMA issue_tracker;

CREATE TYPE issue_tracker.issue_status AS ENUM ('open', 'in_progress', 'done');
-- Declared in priority order, so ORDER BY priority sorts urgent first.
CREATE TYPE issue_tracker.issue_priority AS ENUM ('urgent', 'high', 'medium', 'low');
CREATE TYPE issue_tracker.issue_impact AS ENUM ('high', 'medium', 'low');
CREATE TYPE issue_tracker.issue_effort AS ENUM ('small', 'medium', 'large');

CREATE TABLE issue_tracker.users (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	name text NOT NULL CHECK (name ~ '\S')
);

-- The current user is set per transaction by the API:
--   SELECT set_config('app.current_user_id', '<uuid>', true)
CREATE FUNCTION issue_tracker.current_user_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.current_user_id', true), '')::uuid $$;

-- SECURITY DEFINER so the policies on issues can ask this without depending
-- on what the caller may read from users.
CREATE FUNCTION issue_tracker.is_known_user() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = issue_tracker, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id = current_user_id()) $$;

-- One row holding the last issue number handed out. A sequence would leave a
-- gap whenever an insert rolled back; numbers must be sequential from 1.
CREATE TABLE issue_tracker.issue_counter (
	singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
	last_number integer NOT NULL DEFAULT 0
);
INSERT INTO issue_tracker.issue_counter DEFAULT VALUES;

CREATE TABLE issue_tracker.issues (
	number integer PRIMARY KEY,
	title text NOT NULL
		CHECK (char_length(title) BETWEEN 1 AND 200 AND title !~ '^\s|\s$'),
	description text CHECK (char_length(description) <= 10000),
	reporter_id uuid NOT NULL REFERENCES issue_tracker.users (id),
	assignee_id uuid REFERENCES issue_tracker.users (id),
	status issue_tracker.issue_status NOT NULL DEFAULT 'open',
	priority issue_tracker.issue_priority,
	impact issue_tracker.issue_impact,
	effort issue_tracker.issue_effort,
	created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
	CONSTRAINT in_progress_needs_assignee
		CHECK (status <> 'in_progress' OR assignee_id IS NOT NULL)
);

-- The three lists: backlog, assigned to me, reported by me.
CREATE INDEX issues_backlog ON issue_tracker.issues (priority, created_at)
	WHERE status <> 'done';
CREATE INDEX issues_assigned ON issue_tracker.issues (assignee_id, priority, created_at)
	WHERE status <> 'done';
CREATE INDEX issues_reported ON issue_tracker.issues (reporter_id, created_at DESC);

-- Every new issue starts the same way, whatever the caller sent: the next
-- number, the current user as reporter, open, unassigned, unprioritized.
CREATE FUNCTION issue_tracker.issues_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = issue_tracker, pg_temp
AS $$
BEGIN
	UPDATE issue_counter SET last_number = last_number + 1
		RETURNING last_number INTO NEW.number;
	NEW.reporter_id := current_user_id();
	NEW.assignee_id := NULL;
	NEW.status := 'open';
	NEW.priority := NULL;
	NEW.effort := NULL;
	NEW.created_at := clock_timestamp();
	RETURN NEW;
END
$$;

CREATE TRIGGER issues_before_insert BEFORE INSERT ON issue_tracker.issues
	FOR EACH ROW EXECUTE FUNCTION issue_tracker.issues_before_insert();

-- Assignee, priority and effort can be changed once set, never cleared.
CREATE FUNCTION issue_tracker.issues_before_update() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF (OLD.assignee_id IS NOT NULL AND NEW.assignee_id IS NULL)
		OR (OLD.priority IS NOT NULL AND NEW.priority IS NULL)
		OR (OLD.effort IS NOT NULL AND NEW.effort IS NULL) THEN
		RAISE EXCEPTION 'assignee, priority and effort cannot be cleared once set'
			USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END
$$;

CREATE TRIGGER issues_before_update BEFORE UPDATE ON issue_tracker.issues
	FOR EACH ROW EXECUTE FUNCTION issue_tracker.issues_before_update();

-- Row-level security. Every known user sees and may change every issue (the
-- spec has no roles), so the policies enforce the one thing it does require:
-- a request made by a known current user. Without one, no row is visible.
ALTER TABLE issue_tracker.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE issue_tracker.issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE issue_tracker.issue_counter ENABLE ROW LEVEL SECURITY;

-- Names are readable before identity is known, so a client can offer the
-- list of users to act as.
CREATE POLICY users_select ON issue_tracker.users
	FOR SELECT TO issue_tracker_app USING (true);

CREATE POLICY issues_select ON issue_tracker.issues
	FOR SELECT TO issue_tracker_app
	USING (issue_tracker.is_known_user());

CREATE POLICY issues_insert ON issue_tracker.issues
	FOR INSERT TO issue_tracker_app
	WITH CHECK (
		issue_tracker.is_known_user()
		AND reporter_id = issue_tracker.current_user_id()
	);

CREATE POLICY issues_update ON issue_tracker.issues
	FOR UPDATE TO issue_tracker_app
	USING (issue_tracker.is_known_user())
	WITH CHECK (issue_tracker.is_known_user());

-- No DELETE policy or grant: issues are never deleted. Column grants make
-- title, description, impact, reporter and creation time immutable.
GRANT USAGE ON SCHEMA issue_tracker TO issue_tracker_app;
GRANT SELECT ON issue_tracker.users TO issue_tracker_app;
GRANT SELECT ON issue_tracker.issues TO issue_tracker_app;
GRANT INSERT (title, description, impact) ON issue_tracker.issues TO issue_tracker_app;
GRANT UPDATE (effort, priority, assignee_id, status) ON issue_tracker.issues TO issue_tracker_app;

-- migrate:down

DROP SCHEMA issue_tracker CASCADE;
