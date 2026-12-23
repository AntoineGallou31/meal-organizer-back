-- Accès par personne : un lien personnel par utilisateur, sans inscription.
--   app_users               : les personnes qui ont un accès ; seul le hash du code est gardé
--   meal_plan_items.user_id : à qui est le repas ; null = planning du propriétaire
--
-- À exécuter dans l'éditeur SQL Supabase, sur la prod. (Sans ce script, l'app reste
-- ouverte comme avant : ne pas l'exécuter sur la démo.)
-- Dès qu'il est passé, l'API refuse les appels sans code. La dernière requête affiche
-- le lien personnel du propriétaire : l'ouvrir sur chacun de ses appareils.
-- Idempotent. Les repas existants ne sont pas modifiés, ils restent au propriétaire.

begin;

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code_hash text not null unique,       -- sha256 du code, en hexadécimal
  is_owner boolean not null default false,
  created_at timestamptz not null default now()
);

-- Un seul propriétaire
create unique index if not exists app_users_one_owner_idx on public.app_users (is_owner) where is_owner;

-- Retirer l'accès d'un invité supprime aussi son planning
alter table public.meal_plan_items add column if not exists user_id uuid
  references public.app_users (id) on delete cascade;
create index if not exists meal_plan_items_user_date_idx on public.meal_plan_items (user_id, date);

comment on column public.meal_plan_items.user_id is
  'Invité à qui appartient le repas ; null = propriétaire';

-- Mêmes règles d'accès que meal_plan_items, pour que l'API lise app_users avec la même clé
do $$
declare
  pol record;
  roles_sql text;
  stmt text;
begin
  execute format('alter table public.app_users %s row level security',
    (select case when relrowsecurity then 'enable' else 'disable' end
     from pg_class where oid = 'public.meal_plan_items'::regclass));

  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'app_users' loop
    execute format('drop policy %I on public.app_users', pol.policyname);
  end loop;

  for pol in select * from pg_policies where schemaname = 'public' and tablename = 'meal_plan_items' loop
    select string_agg(case when r = 'public' then 'public' else quote_ident(r) end, ', ')
      into roles_sql from unnest(pol.roles) as r;
    stmt := format('create policy %I on public.app_users as %s for %s to %s',
      pol.policyname, pol.permissive, pol.cmd, roles_sql);
    if pol.qual is not null then stmt := stmt || format(' using (%s)', pol.qual); end if;
    if pol.with_check is not null then stmt := stmt || format(' with check (%s)', pol.with_check); end if;
    execute stmt;
  end loop;
end $$;

-- PostgREST recharge son cache pour connaître tout de suite la table
notify pgrst, 'reload schema';

commit;

-- Crée le propriétaire (au premier passage seulement) et affiche son lien, une seule fois
with new_code as (
  select substr(replace(gen_random_uuid()::text, '-', ''), 1, 12) as code
), owner as (
  insert into public.app_users (name, code_hash, is_owner)
  select 'Tony', encode(sha256(convert_to(code, 'UTF8')), 'hex'), true
  from new_code
  where not exists (select 1 from public.app_users where is_owner)
  returning id
)
select case when exists (select 1 from owner)
  then 'https://meal-organizer-front.vercel.app/#code=' || code
  else 'Déjà installé. Lien perdu : voir la fin de users.sql'
end as lien_personnel
from new_code;

-- ─────────────────────────────────────────────────────────────
-- Dépannage, à lancer à part
-- ─────────────────────────────────────────────────────────────
-- Lien du propriétaire perdu : supprimer sa ligne, puis relancer ce fichier.
-- Son planning n'est pas touché (il est enregistré avec user_id null).
--   delete from public.app_users where is_owner;
--
-- Revenir à l'app ouverte à tous (supprime les plannings des invités) :
--   delete from public.meal_plan_items where user_id is not null;
--   drop table public.app_users cascade;
--   notify pgrst, 'reload schema';
