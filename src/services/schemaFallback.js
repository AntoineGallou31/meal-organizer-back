// Repli quand une base n'a pas encore reçu un fichier de src/scripts/sql/ :
// les requêtes retentent sans les colonnes ajoutées, et l'API répond comme avant.

const isMissingColumnError = (error) => {
  const message = (error?.message ?? '').toLowerCase();
  return message.includes('column') && (
    message.includes('does not exist') ||
    message.includes('not found') ||
    message.includes('schema cache')
  );
};

// Table absente : PostgREST répond PGRST205 (« Could not find the table »)
const isMissingTableError = (error) => error?.code === 'PGRST205'
  || /could not find the table|relation .* does not exist/i.test(error?.message ?? '');

// Colonnes ajoutées par src/scripts/sql/nutrition.sql
const NUTRITION_COLUMNS = 'nutrition,diet_tags,main_protein';
// Colonne ajoutée par src/scripts/sql/verified.sql
const VERIFIED_COLUMN = 'verified_at';
// Colonnes ajoutées par src/scripts/sql/dish-type.sql
const DISH_TYPE_COLUMNS = 'dish_type,complete_with';
// Colonnes ajoutées par src/scripts/sql/protein-gluten.sql
const PROTEIN_GLUTEN_COLUMNS = 'protein_category,contains_gluten,gluten_free_variant';
// Après un échec, on ne retente les colonnes qu'au bout de ce délai
const RETRY_AFTER_MS = 5 * 60 * 1000;
let nutritionMissingAt = 0;
let verifiedMissingAt = 0;
let dishTypeMissingAt = 0;
let proteinGlutenMissingAt = 0;

const isVerifiedColumnMissing = (error) => isMissingColumnError(error)
  && error.message.includes(VERIFIED_COLUMN);

const isDishTypeColumnMissing = (error) => isMissingColumnError(error)
  && DISH_TYPE_COLUMNS.split(',').some((column) => error.message.includes(column));

const isProteinGlutenColumnMissing = (error) => isMissingColumnError(error)
  && PROTEIN_GLUTEN_COLUMNS.split(',').some((column) => error.message.includes(column));

// buildQuery(extraColumns) construit la requête complète ; extraColumns liste
// les colonnes ajoutées présentes dans la base, suivies d'une virgule, ou « »
// (à placer en tête du select). Les fichiers SQL sont indépendants : l'absence
// des colonnes de l'un ne fait pas perdre celles des autres.
// requireColumns, requireVerified, requireDishType, requireProteinGluten : la requête
// filtre sur ces colonnes ; sans elles, aucune recette ne peut correspondre et on
// renvoie une liste vide.
async function selectWithExtraColumns(buildQuery, {
  requireColumns = false,
  requireVerified = false,
  requireDishType = false,
  requireProteinGluten = false,
} = {}) {
  let withNutrition = Date.now() - nutritionMissingAt > RETRY_AFTER_MS;
  let withVerified = Date.now() - verifiedMissingAt > RETRY_AFTER_MS;
  let withDishType = Date.now() - dishTypeMissingAt > RETRY_AFTER_MS;
  let withProteinGluten = Date.now() - proteinGlutenMissingAt > RETRY_AFTER_MS;

  for (;;) {
    if (
      (requireColumns && !withNutrition) ||
      (requireVerified && !withVerified) ||
      (requireDishType && !withDishType) ||
      (requireProteinGluten && !withProteinGluten)
    ) {
      return { data: [], error: null };
    }

    const columns = [
      withNutrition ? NUTRITION_COLUMNS : null,
      withVerified ? VERIFIED_COLUMN : null,
      withDishType ? DISH_TYPE_COLUMNS : null,
      withProteinGluten ? PROTEIN_GLUTEN_COLUMNS : null,
    ].filter(Boolean);
    const result = await buildQuery(columns.map((column) => `${column},`).join(''));
    if (!isMissingColumnError(result.error) || !columns.length) return result;

    if (withVerified && isVerifiedColumnMissing(result.error)) {
      withVerified = false;
      verifiedMissingAt = Date.now();
    } else if (withDishType && isDishTypeColumnMissing(result.error)) {
      withDishType = false;
      dishTypeMissingAt = Date.now();
    } else if (withProteinGluten && isProteinGlutenColumnMissing(result.error)) {
      withProteinGluten = false;
      proteinGlutenMissingAt = Date.now();
    } else if (withNutrition) {
      withNutrition = false;
      nutritionMissingAt = Date.now();
    } else {
      return result;
    }
  }
}

module.exports = {
  isMissingColumnError,
  isMissingTableError,
  isVerifiedColumnMissing,
  isDishTypeColumnMissing,
  isProteinGlutenColumnMissing,
  selectWithExtraColumns,
  NUTRITION_COLUMNS,
};
