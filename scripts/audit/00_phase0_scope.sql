-- Phase 0: Safe Access & Scope Inspection (READ ONLY)
SELECT
  version() AS pg_version,
  current_database() AS database_name,
  current_user AS connected_role,
  session_user AS session_user,
  current_setting('transaction_read_only') AS is_read_only_tx,
  current_setting('TimeZone') AS server_timezone,
  now() AS server_now;

-- All schemas (excluding pg_toast/pg_temp)
SELECT
  nspname AS schema_name,
  pg_get_userbyid(nspowner) AS owner
FROM pg_namespace
WHERE nspname NOT LIKE 'pg_temp%'
  AND nspname NOT LIKE 'pg_toast%'
ORDER BY nspname;

-- Installed extensions
SELECT
  e.extname AS extension_name,
  e.extversion AS version,
  n.nspname AS schema_name
FROM pg_extension e
JOIN pg_namespace n ON n.oid = e.extnamespace
ORDER BY e.extname;

-- Roles summary (no passwords/secrets)
SELECT
  rolname,
  rolsuper,
  rolcreaterole,
  rolcreatedb,
  rolcanlogin,
  rolbypassrls
FROM pg_roles
WHERE rolname NOT LIKE 'pg_%'
ORDER BY rolname;
