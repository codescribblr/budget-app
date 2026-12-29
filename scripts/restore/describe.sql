-- What a dump of the app's own schema can't carry: who may use each thing in it, and the
-- policies and triggers on Supabase's tables that use it. Backups save both, and a restore
-- reads the same views. They're temporary, so they go when the connection does.
SET search_path = '';
SET client_min_messages = warning;

-- Everything in the app's schema, apart from what an extension put there.
CREATE TEMP VIEW app_objects AS
SELECT o.classid, o.objid FROM (
  SELECT 'pg_class'::regclass AS classid, oid AS objid FROM pg_class WHERE relnamespace = 'public'::regnamespace
  UNION SELECT 'pg_proc'::regclass, oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  UNION SELECT 'pg_type'::regclass, oid FROM pg_type WHERE typnamespace = 'public'::regnamespace
  UNION SELECT 'pg_constraint'::regclass, oid FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  -- The rest of what can be in a schema. The app has none of these today.
  UNION SELECT classid, objid FROM pg_depend WHERE refclassid = 'pg_namespace'::regclass AND refobjid = 'public'::regnamespace
    AND classid = ANY ('{pg_operator,pg_opclass,pg_opfamily,pg_collation,pg_conversion,pg_statistic_ext,pg_ts_config,pg_ts_dict,pg_ts_parser,pg_ts_template}'::regclass[])
) o
WHERE NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = o.classid AND e.objid = o.objid AND e.deptype = 'e');

-- Those, and what belongs to the app's tables. The dump lists the tables that send live updates, so it puts those back.
CREATE TEMP VIEW app_parts AS
SELECT classid, objid FROM pg_temp.app_objects
UNION ALL SELECT p.classid, p.objid FROM (
  SELECT 'pg_attrdef'::regclass AS classid, oid AS objid, adrelid AS relation FROM pg_attrdef
  UNION ALL SELECT 'pg_rewrite'::regclass, oid, ev_class FROM pg_rewrite
  UNION ALL SELECT 'pg_trigger'::regclass, oid, tgrelid FROM pg_trigger
  UNION ALL SELECT 'pg_policy'::regclass, oid, polrelid FROM pg_policy
  UNION ALL SELECT 'pg_publication_rel'::regclass, oid, prrelid FROM pg_publication_rel
) p JOIN pg_class c ON c.oid = p.relation WHERE c.relnamespace = 'public'::regnamespace;

-- Everything else that uses something of the app's, and would go with it.
CREATE TEMP VIEW outside_users AS
WITH objects AS MATERIALIZED (SELECT classid, objid FROM pg_temp.app_objects)
SELECT d.classid, d.objid FROM pg_depend d JOIN objects a ON a.classid = d.refclassid AND a.objid = d.refobjid WHERE d.deptype <> 'i'
EXCEPT SELECT classid, objid FROM pg_temp.app_parts;

-- The ones a restore can take away and put back. A trigger goes with its function, because only
-- the owner of its table may drop it by name.
CREATE TEMP VIEW outside_links AS
-- Worked out once. Postgres can take many seconds when it does that for every row.
WITH users AS MATERIALIZED (SELECT classid, objid FROM pg_temp.outside_users)
SELECT u.classid, u.objid, format('DROP POLICY %I ON %s;', p.polname, p.polrelid::regclass) AS take_away, format('DROP POLICY IF EXISTS %1$I ON %2$s; CREATE POLICY %1$I ON %2$s AS %3$s FOR %4$s TO %5$s%6$s%7$s;',
    p.polname, p.polrelid::regclass, CASE WHEN p.polpermissive THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END,
    CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END,
    (SELECT string_agg(CASE WHEN r = 0 THEN 'PUBLIC' ELSE r::regrole::text END, ', ') FROM unnest(p.polroles) r),
    ' USING (' || pg_get_expr(p.polqual, p.polrelid) || ')', ' WITH CHECK (' || pg_get_expr(p.polwithcheck, p.polrelid) || ')') AS put_back
FROM users u JOIN pg_policy p ON u.classid = 'pg_policy'::regclass AND p.oid = u.objid
UNION ALL
SELECT u.classid, u.objid, format('DROP ROUTINE IF EXISTS %s CASCADE;', t.tgfoid::regprocedure), format('DROP TRIGGER IF EXISTS %1$I ON %2$s; %3$s;%4$s', t.tgname, t.tgrelid::regclass, pg_get_triggerdef(t.oid),
    CASE WHEN t.tgenabled <> 'O' THEN format(' ALTER TABLE %s %s TRIGGER %I;', t.tgrelid::regclass,
      CASE t.tgenabled WHEN 'D' THEN 'DISABLE' WHEN 'A' THEN 'ENABLE ALWAYS' ELSE 'ENABLE REPLICA' END, t.tgname) END)
FROM users u JOIN pg_trigger t ON u.classid = 'pg_trigger'::regclass AND t.oid = u.objid
JOIN pg_proc f ON f.oid = t.tgfoid AND f.pronamespace = 'public'::regnamespace;

-- "part" is a column, for permissions given on one column only.
CREATE TEMP VIEW app_things AS
SELECT t.kind || ' ' || t.name AS thing, t.part, t.owner, t.acl FROM (
  SELECT 'pg_class'::regclass AS classid, c.oid AS objid, CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END AS kind, c.oid::regclass::text AS name,
    NULL::name AS part, c.relowner AS owner, coalesce(c.relacl, acldefault(CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END::"char", c.relowner)) AS acl
  FROM pg_class c WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
  UNION ALL SELECT 'pg_class'::regclass, c.oid, 'TABLE', c.oid::regclass::text, a.attname, c.relowner, a.attacl
  FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL SELECT 'pg_proc'::regclass, p.oid, 'ROUTINE', format('%s(%s)', p.oid::regproc, pg_get_function_identity_arguments(p.oid)), NULL, p.proowner, coalesce(p.proacl, acldefault('f', p.proowner))
  FROM pg_proc p
) t JOIN pg_temp.app_objects o ON o.classid = t.classid AND o.objid = t.objid;

CREATE TEMP VIEW app_permissions AS
SELECT t.thing, t.part, format('GRANT %s ON %s TO %s%s;', string_agg(g.privilege_type || coalesce(' (' || quote_ident(t.part) || ')', ''), ', ' ORDER BY g.privilege_type), t.thing, who.name,
    CASE WHEN g.is_grantable THEN ' WITH GRANT OPTION' END) AS allow,
  format('REVOKE ALL%s ON %s FROM %s;', ' (' || quote_ident(t.part) || ')', t.thing, who.name) AS remove
FROM pg_temp.app_things t CROSS JOIN LATERAL aclexplode(t.acl) g
CROSS JOIN LATERAL (SELECT CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE g.grantee::regrole::text END AS name) who
WHERE g.grantee <> t.owner GROUP BY t.thing, t.part, who.name, g.is_grantable;
