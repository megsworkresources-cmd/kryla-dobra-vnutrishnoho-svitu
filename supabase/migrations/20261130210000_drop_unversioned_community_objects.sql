-- Drop two dashboard-created tables and their four functions.
--
-- `public.community_stars`, `public.garden_lights`, `public.add_community_star`,
-- `public.read_community_stars`, `public.add_garden_light` and
-- `public.read_garden_lights` were created in the Supabase dashboard and never
-- added to a migration. `src/` does not reference them and
-- supabase/schema-contract.json does not list them, so the deployed schema had
-- objects the repository could not reproduce. 20261130200000 revoked their
-- anon/authenticated grants while an older Lovable deployment might still have
-- been reading them; that deployment is gone and they are now removed.
--
-- Checked against the catalogue before dropping: no view, policy, foreign key,
-- trigger or other function referenced either table. `community_stars` was
-- empty; `garden_lights` held 6 anonymous rows that no code path can read.
--
-- Plain DROP, no CASCADE: if anything still depends on these objects the
-- migration fails instead of silently taking the dependent with it.

begin;

drop function if exists public.add_community_star(text, text, integer, integer);
drop function if exists public.read_community_stars();
drop function if exists public.add_garden_light(text);
drop function if exists public.read_garden_lights();

drop table if exists public.community_stars;
drop table if exists public.garden_lights;

commit;
