-- Type de plat, et ce qu'il faut ajouter à un accompagnement pour en faire un
-- repas complet.
--   dish_type     : 'plat-complet', 'accompagnement', ou null (non précisé)
--   complete_with : 'proteine', 'feculent', 'legumes' (un ou plusieurs)
--
-- À exécuter dans l'éditeur SQL Supabase : prod, puis démo.
-- Idempotent. Aucune donnée existante n'est modifiée.

alter table public.recipes add column if not exists dish_type text;
alter table public.recipes add column if not exists complete_with text[] not null default '{}';

alter table public.recipes drop constraint if exists recipes_dish_type_check;
alter table public.recipes add constraint recipes_dish_type_check
  check (dish_type in ('plat-complet', 'accompagnement'));

alter table public.recipes drop constraint if exists recipes_complete_with_check;
alter table public.recipes add constraint recipes_complete_with_check
  check (complete_with <@ array['proteine', 'feculent', 'legumes']);

comment on column public.recipes.dish_type is
  'plat-complet ou accompagnement ; null = non précisé';
comment on column public.recipes.complete_with is
  'Pour un accompagnement, ce qu''il faut ajouter : proteine, feculent, legumes';

-- PostgREST recharge son cache pour connaître tout de suite les colonnes
notify pgrst, 'reload schema';
