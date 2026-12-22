-- Protéine choisie à la main, gluten, et mois écrits avec leurs accents.
--   protein_category    : viande-rouge, volaille, porc, poisson-gras, poisson-blanc,
--                         fruits-de-mer, legumineuses, oeufs, ou null (non précisée).
--                         Jamais modifiée par l'analyse nutritionnelle, qui ne
--                         remplit que main_protein.
--   contains_gluten     : true, false, ou null (non précisé)
--   gluten_free_variant : ce qu'il faut remplacer pour une version sans gluten
--
-- À exécuter dans l'éditeur SQL Supabase : prod, puis démo.
-- Idempotent. Seule donnée existante modifiée : les mois « Fevrier », « Aout » et
-- « Decembre » deviennent « Février », « Août » et « Décembre ».

begin;

alter table public.recipes add column if not exists protein_category text;
alter table public.recipes add column if not exists contains_gluten boolean;
alter table public.recipes add column if not exists gluten_free_variant text;

alter table public.recipes drop constraint if exists recipes_protein_category_check;
alter table public.recipes add constraint recipes_protein_category_check
  check (protein_category in (
    'viande-rouge', 'volaille', 'porc', 'poisson-gras', 'poisson-blanc',
    'fruits-de-mer', 'legumineuses', 'oeufs'
  ));

comment on column public.recipes.protein_category is
  'Protéine principale choisie à la main ; null = non précisée. main_protein reste calculée';
comment on column public.recipes.contains_gluten is
  'true ou false ; null = non précisé';
comment on column public.recipes.gluten_free_variant is
  'Pour une recette avec gluten, la version sans gluten';

-- Mois : on garde l'ordre, sans doublon si les deux écritures étaient présentes
update public.recipes r
set months = (
  select array_agg(fixed.month order by fixed.first_position)
  from (
    select renamed.month, min(renamed.position) as first_position
    from (
      select
        case m.month
          when 'Fevrier' then 'Février'
          when 'Aout' then 'Août'
          when 'Decembre' then 'Décembre'
          else m.month
        end as month,
        m.position
      from unnest(r.months::text[]) with ordinality as m(month, position)
    ) renamed
    group by renamed.month
  ) fixed
)
where r.months::text[] && array['Fevrier', 'Aout', 'Decembre'];

commit;

-- PostgREST recharge son cache pour connaître tout de suite les colonnes
notify pgrst, 'reload schema';
