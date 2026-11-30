-- migrate:up

-- Users now come from core/auth: the auth.users table, created by the Core
-- migration this one runs after (ADR-0006). The issue tracker's own users
-- table, a stand-in, goes.

-- The API's role may read who the users are (id, name, email) and nothing
-- that could be used to sign in as one.
GRANT auth_reader TO issue_tracker_app;

-- The built-in authenticator connects as this role, on its own connections.
-- Deployments give it a login.
DO $$
BEGIN
	IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'issue_tracker_auth') THEN
		CREATE ROLE issue_tracker_auth NOLOGIN;
	END IF;
END
$$;
GRANT auth_service TO issue_tracker_auth;

-- Users from before sign-in existed keep their ids, so every issue keeps its
-- reporter and assignee. They had no email and have no password: nobody can
-- sign in as one of them.
INSERT INTO auth.users (id, name, email)
SELECT id, name, id || '@migrated.invalid' FROM issue_tracker.users
ON CONFLICT DO NOTHING;

ALTER TABLE issue_tracker.issues
	DROP CONSTRAINT issues_reporter_id_fkey,
	DROP CONSTRAINT issues_assignee_id_fkey,
	ADD CONSTRAINT issues_reporter_id_fkey
		FOREIGN KEY (reporter_id) REFERENCES auth.users (id),
	ADD CONSTRAINT issues_assignee_id_fkey
		FOREIGN KEY (assignee_id) REFERENCES auth.users (id);

-- SECURITY DEFINER so the policies on issues can ask this without depending
-- on what the caller may read from users.
CREATE OR REPLACE FUNCTION issue_tracker.is_known_user() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
	SELECT EXISTS (
		SELECT 1 FROM auth.users WHERE id = issue_tracker.current_user_id()
	)
$$;

DROP TABLE issue_tracker.users;

-- migrate:down

CREATE TABLE issue_tracker.users (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	name text NOT NULL CHECK (name ~ '\S')
);
INSERT INTO issue_tracker.users (id, name) SELECT id, name FROM auth.users;
ALTER TABLE issue_tracker.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select ON issue_tracker.users
	FOR SELECT TO issue_tracker_app USING (true);
GRANT SELECT ON issue_tracker.users TO issue_tracker_app;

ALTER TABLE issue_tracker.issues
	DROP CONSTRAINT issues_reporter_id_fkey,
	DROP CONSTRAINT issues_assignee_id_fkey,
	ADD CONSTRAINT issues_reporter_id_fkey
		FOREIGN KEY (reporter_id) REFERENCES issue_tracker.users (id),
	ADD CONSTRAINT issues_assignee_id_fkey
		FOREIGN KEY (assignee_id) REFERENCES issue_tracker.users (id);

CREATE OR REPLACE FUNCTION issue_tracker.is_known_user() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = issue_tracker, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM users WHERE id = current_user_id()) $$;

REVOKE auth_service FROM issue_tracker_auth;
REVOKE auth_reader FROM issue_tracker_app;
