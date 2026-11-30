-- Lock down two dashboard-created objects that no migration defines.
--
-- `public.community_stars`, `public.garden_lights` and their four functions were
-- created in the Supabase dashboard and never added to a migration; `src/` does
-- not reference them, and supabase/schema-contract.json does not list them. They
-- still granted `anon` and `authenticated` full DML on both tables and EXECUTE on
-- all four functions, so anyone holding the published key could insert, update or
-- delete rows. RLS is enabled on both tables and they have no policies, so
-- removing the grants is enough to close that path.
--
-- The objects themselves are left in place: an older Lovable deployment may still
-- read them, and dropping them would be irreversible. Once that is ruled out,
-- drop them in a migration so the deployed schema matches the repository exactly.

begin;

do $$
begin
  if to_regclass('public.community_stars') is not null then
    execute 'revoke all on table public.community_stars from anon, authenticated';
  end if;
  if to_regclass('public.garden_lights') is not null then
    execute 'revoke all on table public.garden_lights from anon, authenticated';
  end if;
  if to_regprocedure('public.add_community_star(text,text,integer,integer)') is not null then
    execute 'revoke all on function public.add_community_star(text,text,integer,integer) from anon, authenticated, public';
  end if;
  if to_regprocedure('public.read_community_stars()') is not null then
    execute 'revoke all on function public.read_community_stars() from anon, authenticated, public';
  end if;
  if to_regprocedure('public.add_garden_light(text)') is not null then
    execute 'revoke all on function public.add_garden_light(text) from anon, authenticated, public';
  end if;
  if to_regprocedure('public.read_garden_lights()') is not null then
    execute 'revoke all on function public.read_garden_lights() from anon, authenticated, public';
  end if;
end
$$;

commit;
