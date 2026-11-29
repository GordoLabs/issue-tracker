-- Development and test users, one per persona, with fixed ids so scripts and
-- tests can refer to them. Applied by the Compose `seed` service and by the
-- test harness, never by a migration: until core/auth exists a user id is all
-- it takes to act as that user.
INSERT INTO issue_tracker.users (id, name) VALUES
	('00000000-0000-4000-8000-000000000001', 'Rosa (reporter)'),
	('00000000-0000-4000-8000-000000000002', 'Tariq (triager)'),
	('00000000-0000-4000-8000-000000000003', 'Priya (product manager)'),
	('00000000-0000-4000-8000-000000000004', 'Asha (assignee)')
ON CONFLICT (id) DO NOTHING;
