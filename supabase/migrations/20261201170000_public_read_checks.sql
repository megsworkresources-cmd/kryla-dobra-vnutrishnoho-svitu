-- Two scheduled checks were dead because they needed the database password, which this
-- repository never had: the schema drift check and the sign-up watch compared nothing and
-- passed. The purge had the same problem and was moved into the database (see
-- 20261201130000_report_retention_runs.sql); these two need to *read*, so they get read-only
-- definer functions instead, called with the publishable key the app already ships.
--
-- What the caller gains: the shape of the public schema (tables, columns, RLS, policies,
-- grants, function signatures, function bodies) and two sign-up counts. What it never gains:
-- table contents, account ids, addresses or metadata. The publishable key is public by
-- design, so anything readable here must be safe to publish.
--
-- schema_snapshot() answers with exactly the rows scripts/schema-drift.mjs already read over
-- a direct connection, so the comparison rules in scripts/schema-drift-core.mjs are unchanged
-- and a run without the password still reports the table, policy or signature that differs.

create or replace function public.schema_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'tables', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'table_name', n.nspname || '.' || c.relname,
            'rls', c.relrowsecurity
          )
          order by n.nspname || '.' || c.relname
        )
        from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'r' and n.nspname = 'public'
      ),
      '[]'::jsonb
    ),
    'columns', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'table_name', col.table_name,
            'column_name', col.column_name,
            'data_type', col.data_type,
            'is_nullable', col.is_nullable,
            'column_default', col.column_default
          )
          order by col.table_name, col.ordinal_position
        )
        from information_schema.columns col
        where col.table_schema = 'public'
      ),
      '[]'::jsonb
    ),
    'policies', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'tablename', pol.tablename,
            'policyname', pol.policyname,
            'permissive', pol.permissive,
            'roles', to_jsonb(pol.roles),
            'cmd', pol.cmd,
            'qual', pol.qual,
            'with_check', pol.with_check
          )
          order by pol.tablename, pol.policyname
        )
        from pg_catalog.pg_policies pol
        where pol.schemaname = 'public'
      ),
      '[]'::jsonb
    ),
    'tableGrants', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'table_name', g.table_name,
            'grantee', g.grantee,
            'privilege_type', g.privilege_type
          )
          order by g.table_name, g.grantee, g.privilege_type
        )
        from information_schema.role_table_grants g
        where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated')
      ),
      '[]'::jsonb
    ),
    'functions', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            -- Identity arguments keep parameter names on PostgreSQL 17 ("new_stage integer,
            -- opt_in boolean"), so build the bare signature the contract lists instead.
            'identity', format(
              '%I.%I(%s)',
              fn.nspname,
              pr.proname,
              replace(oidvectortypes(pr.proargtypes), ', ', ',')
            ),
            'name', pr.proname,
            'returns', pg_get_function_result(pr.oid),
            'security', case when pr.prosecdef then 'DEFINER' else 'INVOKER' end,
            'volatility', case pr.provolatile when 'v' then 'VOLATILE' when 's' then 'STABLE' else 'IMMUTABLE' end,
            'config', coalesce(to_jsonb(pr.proconfig), '[]'::jsonb),
            'body', pr.prosrc
          )
          order by format(
            '%I.%I(%s)',
            fn.nspname,
            pr.proname,
            replace(oidvectortypes(pr.proargtypes), ', ', ',')
          )
        )
        from pg_catalog.pg_proc pr
        join pg_catalog.pg_namespace fn on fn.oid = pr.pronamespace
        where fn.nspname = 'public' and pr.prokind = 'f'
      ),
      '[]'::jsonb
    ),
    'functionGrants', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'routine_name', r.routine_name,
            'grantee', r.grantee,
            'privilege_type', r.privilege_type
          )
          order by r.routine_name, r.grantee, r.privilege_type
        )
        from information_schema.role_routine_grants r
        where r.routine_schema = 'public' and r.grantee in ('anon', 'authenticated')
      ),
      '[]'::jsonb
    )
  )
$$;

-- Sign-up counts only: no addresses, no metadata, no rows. The sign-up watch needs to see a
-- wave while it happens; it does not need to know who signed up.
create or replace function public.signup_counts()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'last_hour', count(*) filter (where u.created_at > now() - interval '1 hour'),
    'last_day', count(*) filter (where u.created_at > now() - interval '24 hours')
  )
  from auth.users u
$$;

comment on function public.schema_snapshot() is
  'Read-only public schema description for the drift check; no table contents.';

comment on function public.signup_counts() is
  'Aggregate account creation counts for the sign-up watch; no addresses or metadata.';

-- Functions are executable by PUBLIC unless that is revoked, which would also let an
-- unauthenticated visitor call anything else added this way by accident.
revoke all on function public.schema_snapshot() from public;
revoke all on function public.signup_counts() from public;

grant execute on function public.schema_snapshot() to anon, authenticated;
grant execute on function public.signup_counts() to anon, authenticated;
