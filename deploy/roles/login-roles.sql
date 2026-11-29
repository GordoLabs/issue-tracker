-- Gives the API's two database roles a login and the passwords from the
-- deploy's secrets. Runs on every start and is safe to repeat; the
-- migrations grant the roles their (limited) privileges.
--
--   issue_tracker_app   the API's own queries: issues, under row-level security
--   issue_tracker_auth  sign-in (core/auth): the auth schema, and nothing else
SELECT format('CREATE ROLE %I', role)
FROM unnest(ARRAY['issue_tracker_app', 'issue_tracker_auth']) AS role
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role)
\gexec
ALTER ROLE issue_tracker_app LOGIN PASSWORD :'app_password';
ALTER ROLE issue_tracker_auth LOGIN PASSWORD :'auth_password';
