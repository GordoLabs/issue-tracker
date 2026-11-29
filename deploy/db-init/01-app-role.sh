#!/bin/sh
# Runs once, when the data volume is first created. Gives the API a role it
# can log in as; the migrations grant that role its (limited) privileges.
set -eu
psql -v ON_ERROR_STOP=1 -v password="$APP_DB_PASSWORD" --username postgres <<'SQL'
CREATE ROLE issue_tracker_app LOGIN PASSWORD :'password';
SQL
