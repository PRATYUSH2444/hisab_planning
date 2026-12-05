-- Phase 1: Full Database Inventory (READ ONLY)
-- 1. All tables, views, materialized views, foreign tables in non-system schemas
SELECT
  n.nspname AS schema_name,
  c.relname AS object_name,
  c.relkind AS kind, -- r=table, p=partitioned, v=view, m=matview, S=sequence
  pg_get_userbyid(c.relowner) AS owner,
  s.n_live_tup AS est_live_rows,
  s.n_dead_tup AS est_dead_rows,
  pg_table_size(c.oid) AS table_bytes,
  pg_indexes_size(c.oid) AS index_bytes,
  pg_total_relation_size(c.oid) AS total_bytes,
  s.last_vacuum,
  s.last_autovacuum,
  s.last_analyze,
  s.last_autoanalyze,
  obj_description(c.oid, 'pg_class') AS table_comment
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
ORDER BY c.relkind, n.nspname, c.relname;

-- 2. All columns across non-system tables/views
SELECT
  t.table_schema,
  t.table_name,
  c.ordinal_position AS pos,
  c.column_name,
  c.data_type,
  c.udt_name,
  c.is_nullable,
  c.column_default,
  col_description((quote_ident(t.table_schema) || '.' || quote_ident(t.table_name))::regclass, c.ordinal_position) AS col_comment
FROM information_schema.tables t
JOIN information_schema.columns c
  ON c.table_schema = t.table_schema AND c.table_name = t.table_name
WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY t.table_schema, t.table_name, c.ordinal_position;

-- 3. All constraints (PK, UNIQUE, FK with ON DELETE / ON UPDATE, CHECK)
SELECT
  n.nspname AS schema_name,
  cl.relname AS table_name,
  con.conname AS constraint_name,
  con.contype AS type, -- p=PK, u=UNIQUE, f=FK, c=CHECK
  pg_get_constraintdef(con.oid) AS definition,
  con.confdeltype AS on_delete, -- a=NO ACTION, r=RESTRICT, c=CASCADE, n=SET NULL, d=SET DEFAULT
  con.confupdtype AS on_update
FROM pg_constraint con
JOIN pg_class cl ON cl.oid = con.conrelid
JOIN pg_namespace n ON n.oid = cl.relnamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY n.nspname, cl.relname, con.contype, con.conname;

-- 4. All indexes + usage stats (to detect unused or duplicate indexes)
SELECT
  ui.schemaname AS schema_name,
  ui.relname AS table_name,
  ui.indexrelname AS index_name,
  ix.indisunique AS is_unique,
  ix.indisprimary AS is_primary,
  ui.idx_scan,
  ui.idx_tup_read,
  ui.idx_tup_fetch,
  pg_relation_size(ui.indexrelid) AS index_bytes,
  pg_get_indexdef(ui.indexrelid) AS index_def
FROM pg_stat_user_indexes ui
JOIN pg_index ix ON ix.indexrelid = ui.indexrelid
ORDER BY ui.schemaname, ui.relname, ui.indexrelname;

-- 5. Enums, functions, and triggers in non-system schemas
SELECT
  n.nspname AS schema_name,
  t.typname AS enum_name,
  string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder) AS labels
FROM pg_type t
JOIN pg_enum e ON t.oid = e.enumtypid
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
GROUP BY n.nspname, t.typname;

SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_result(p.oid) AS returns
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY n.nspname, p.proname;

SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  tg.tgname AS trigger_name,
  tg.tgenabled
FROM pg_trigger tg
JOIN pg_class c ON c.oid = tg.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT tg.tgisinternal
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY n.nspname, c.relname, tg.tgname;

-- 6. Schema meta table check
SELECT id, version, updated_at FROM _hisab_schema_meta;
