-- Recette vérifiée : date à laquelle portions, saison, ingrédients, etc. ont
-- été contrôlés. null = pas encore vérifiée.
--
-- À exécuter dans l'éditeur SQL Supabase : prod, puis démo.
-- Idempotent. Aucune donnée existante n'est modifiée.

alter table public.recipes add column if not exists verified_at timestamptz;

comment on column public.recipes.verified_at is
  'Date de vérification de la recette ; null = non vérifiée';

-- PostgREST recharge son cache pour connaître tout de suite la colonne
notify pgrst, 'reload schema';
