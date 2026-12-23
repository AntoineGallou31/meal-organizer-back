const { Router } = require('express');
const supabase = require('../services/supabase');
const { scrapeRecipe } = require('../services/scraper');
const {
  detectCategory,
  assignCategoryToRecipe,
  replaceCategoriesForRecipe,
  getOrCreateCategory,
} = require('../services/categorizer');
const { detectSeason } = require('../services/ingredientMonths');
const { normalizeMonth, normalizeMonths } = require('../services/months');
const { mapRecipeWithCategories, keepMicronutrientsForMeals } = require('../services/recipeMapper');
const { getCookCountMap, getCookCountForRecipe } = require('../services/recipePopularity');
const { getSeasonalSuggestions, isValidDateString } = require('../services/recipeRecommendation');
const { getRecipeStats } = require('../services/recipeStats');
const {
  describeRow, isBlocking, getNutritionAlerts, validateCorrections, correctionsToRows,
} = require('../services/ingredientReview');
const { buildProposal } = require('../services/importProposal');
const { getImportKind, getNonMealKind } = require('../services/mealCategories');
const { onlyIncompleteRecipes } = require('../services/recipeCompleteness');
const { analyzeRecipe, analyzeIngredientLines, getDefaultMatcher, hasCuratedAlias, toGrams } = require('../services/ingredientAnalyzer');
const { FOOD_COLUMNS } = require('../services/foodMatchers');
const {
  isVerifiedColumnMissing,
  isDishTypeColumnMissing,
  isProteinGlutenColumnMissing,
  selectWithExtraColumns,
} = require('../services/schemaFallback');
const validateUUID = require('../middlewares/validateUUID');
const { APIError, handleError } = require('../services/errorHandler');
const router = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DIET_TAGS = ['viande', 'poisson', 'vegetarien', 'vegan', 'sans-gluten', 'sans-lactose'];
const MAIN_PROTEINS = ['animale', 'oeufs-laitiers', 'vegetale'];
const DISH_TYPES = ['plat-complet', 'accompagnement'];
const COMPLETE_WITH = ['proteine', 'feculent', 'legumes'];
const PROTEIN_CATEGORIES = [
  'viande-rouge', 'volaille', 'porc', 'poisson-gras', 'poisson-blanc', 'fruits-de-mer', 'legumineuses', 'oeufs',
];
// Après une correction d'ingrédient, nombre maximal d'autres recettes réanalysées
// dans la même requête (les suivantes le seront par analyzeRecipes.js)
const MAX_REANALYZED_RECIPES = 40;
const REANALYZE_CONCURRENCY = 4;

// L'analyse nutritionnelle ne doit jamais faire échouer un enregistrement
async function analyzeSafely(recipeId, endpoint, manualRows = null) {
  try {
    await analyzeRecipe(recipeId, { manualRows });
  } catch (error) {
    console.error(`[nutrition] Analyse impossible pour la recette ${recipeId} (${endpoint}) :`, error.message || error);
  }
}

// Lignes au format de describeRow (ingredientReview.js)
// Liste vide si la recette n'a pas encore été analysée (ou si la table n'existe pas encore).
async function fetchIngredientsAnalysis(recipeId) {
  const { data, error } = await supabase
    .from('recipe_ingredients')
    .select('position,raw_text,quantity,unit,food_id,grams,status,match_score,match_method,foods(name,energy_kcal,proteins_g,carbs_g,fat_g,fibers_g,unit_weights,density)')
    .eq('recipe_id', recipeId)
    .order('position', { ascending: true });
  if (error) {
    console.error(`[nutrition] Lecture de l'analyse impossible pour la recette ${recipeId} :`, error.message);
    return [];
  }
  return (data || []).map((row) => describeRow(row, row.foods));
}

// Radicaux de verbes de cuisine, comparés en début de mot sur un texte sans accents :
// « melang » reconnaît mélanger, mélangez, mélangeant...
const STEP_ACTION_STEMS = [
  'melang', 'mix', 'fouett', 'cuire', 'cuis', 'prechauff', 'chauff', 'revenir', 'rissol', 'eminc',
  'hach', 'coup', 'ajout', 'incorpor', 'mijot', 'assaisonn', 'enfourn', 'batt', 'bouill', 'egoutt',
  'serv', 'vers', 'laiss', 'mett', 'eplu', 'dispos', 'retir', 'remu', 'degust', 'reserv', 'etal',
  'fai', 'fond', 'sal', 'poivr', 'decoup', 'tranch', 'rap', 'lav', 'pel', 'saupoudr', 'arros', 'plac',
  'repart', 'bake', 'cook', 'stir', 'whisk', 'chop', 'add', 'boil', 'simmer',
];
const STEP_ACTION_REGEX = new RegExp(`\\b(?:${STEP_ACTION_STEMS.join('|')})`);
// Pour les ingrédients, seul un verbe conjugué (« émincez ») signale une étape égarée :
// « 1 oignon à émincer » ou « 200 g de haddock » sont de vrais ingrédients.
const INSTRUCTION_VERB_REGEX = new RegExp(
  `\\b(?:${STEP_ACTION_STEMS.join('|')})[a-z]*ez\\b|^(?:add|mix|stir|whisk|chop|boil|simmer|bake|cook)\\b`
);

const CONTENT_NOISE_KEYWORDS = [
  'mentions legales', 'politique de confidentialite', 'conditions generales', 'cookie', 'newsletter',
  's inscrire', 'inscrivez vous', 'publicite', 'sponsorise', 'instagram', 'facebook', 'tiktok', 'linkedin',
  'partager', 'commentaires', 'laisser un commentaire', 'accepter', 'refuser', 'consent', 'consentement',
  'subscribe',
];

// Ligne qui ressemble à un ingrédient, testée sur un texte sans accents :
// - un nombre suivi d'une unité (« 200 g », « 20 cl », « 2 c. a s. ») ;
// - ou une ligne qui commence par une quantité (« 2 oignons »), mais pas « 1. Préchauffez ».
// Une unité seule ne compte pas : sinon le « l » de « l'ail » passait pour des litres.
const INGREDIENT_QUANTITY_REGEX = /\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?\s*(?:kg|mg|g|gr|grammes?|ml|cl|dl|l|litres?|cs|cas|cac|c\.?\s*a\.?\s*[sc]\.?|cuilleres?|tbsp|tsp|cups?|oz|lbs?)(?![a-z])|^\d+(?:[.,/]\d+)?\s*[^\d\s.)-]/;

function cleanLine(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeImportedText(value) {
  if (typeof value !== 'string') return value;

  return value
    .replace(/&#39;/g, "'")
    .replace(/\(\(/g, '(')
    .replace(/\)\)/g, ')');
}

function normalizeImportedRecipeData(recipeData = {}) {
  return {
    ...recipeData,
    title: normalizeImportedText(recipeData.title),
    imageUrl: normalizeImportedText(recipeData.imageUrl ?? recipeData.image),
    ingredients: Array.isArray(recipeData.ingredients)
      ? recipeData.ingredients.map((line) => normalizeImportedText(String(line || '')))
      : recipeData.ingredients,
    steps: Array.isArray(recipeData.steps)
      ? recipeData.steps.map((line) => normalizeImportedText(String(line || '')))
      : (Array.isArray(recipeData.instructions)
        ? recipeData.instructions.map((line) => normalizeImportedText(String(line || '')))
        : recipeData.steps),
    months: Array.isArray(recipeData.months)
      ? normalizeMonths(recipeData.months)
      : [],
  };
}

function normalizeForComparison(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

// Compare des mots entiers : « cookie » ne doit pas exclure « cookies émiettés »
function matchesAnyKeyword(value, keywords) {
  const normalizedValue = ` ${normalizeForComparison(value).replace(/[^a-z0-9]+/g, ' ')} `;
  return keywords.some((keyword) => normalizedValue.includes(` ${normalizeForComparison(keyword)} `));
}

// Recettes lues dans les données structurées du site (JSON-LD) : déjà propres,
// on ne fait que nettoyer les lignes, sans filtre par mots-clés.
function cleanImportedLines(lines = []) {
  return (Array.isArray(lines) ? lines : []).map(cleanLine).filter(Boolean);
}

function sanitizeImportedIngredients(ingredients = []) {
  const cleaned = [];
  const seen = new Set();

  for (const rawIngredient of Array.isArray(ingredients) ? ingredients : []) {
    const ingredient = cleanLine(rawIngredient);
    if (!ingredient) continue;
    if (/https?:\/\//i.test(ingredient)) continue;
    if (matchesAnyKeyword(ingredient, CONTENT_NOISE_KEYWORDS)) continue;
    if (INSTRUCTION_VERB_REGEX.test(normalizeForComparison(ingredient))) continue;

    const normalized = normalizeForComparison(ingredient);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    cleaned.push(ingredient);
  }

  return cleaned;
}

function sanitizeImportedSteps(steps = []) {
  const cleaned = [];
  const seen = new Set();

  for (const rawStep of Array.isArray(steps) ? steps : []) {
    const step = cleanLine(rawStep);
    if (!step) continue;
    if (/https?:\/\//i.test(step)) continue;
    if (matchesAnyKeyword(step, CONTENT_NOISE_KEYWORDS)) continue;

    const normalized = normalizeForComparison(step);
    const hasAction = STEP_ACTION_REGEX.test(normalized);
    const hasQuantity = INGREDIENT_QUANTITY_REGEX.test(normalized);

    if (!hasAction && hasQuantity && normalized.split(/\s+/).length <= 8) continue;
    if (!hasAction && normalized.length < 12) continue;

    if (seen.has(normalized)) continue;
    seen.add(normalized);
    cleaned.push(step);
  }

  return cleaned;
}

function getMissingImportFields(recipeData = {}) {
  const missing = [];
  const title = recipeData.title ? String(recipeData.title).trim() : '';
  const imageUrl = recipeData.imageUrl ? String(recipeData.imageUrl).trim() : '';
  const hasIngredients = Array.isArray(recipeData.ingredients) && recipeData.ingredients.length > 0;
  const hasSteps = Array.isArray(recipeData.steps) && recipeData.steps.length > 0;

  if (!title) missing.push('title');
  if (!imageUrl) missing.push('image');
  if (!hasIngredients) missing.push('ingredients');
  if (!hasSteps) missing.push('steps');

  return missing;
}

async function findRecipeByExactSourceUrl(sourceUrl) {
  if (!sourceUrl) return null;

  const { data, error } = await supabase
    .from('recipes')
    .select('id,title,source_url')
    .eq('source_url', sourceUrl)
    .maybeSingle();

  if (error) throw error;
  return data || null;
}

function throwDuplicateImportError(existingRecipe) {
  throw new APIError(
    'Cette recette a deja ete importee',
    409,
    'DUPLICATE_IMPORTED_RECIPE',
    {
      existingRecipeId: existingRecipe.id,
      title: existingRecipe.title,
      sourceUrl: existingRecipe.source_url,
    }
  );
}

// Titres des pages de contrôle anti-robot : la recette n'a pas été lue
const BLOCKED_PAGE_TITLE = /just a moment|you are human|etes humain|attention required|access denied|un instant|verifi(?:cation|ez)|captcha|robot|forbidden|403|recette sans titre/;

// Au-delà, l'écran de vérification s'ouvre avec des champs vides plutôt que de faire attendre
const PAGE_READ_TIMEOUT_MS = 40000;

function withTimeout(promise, delay) {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Pas de réponse après ${delay / 1000} s`)), delay);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Certains sites mettent tout le texte de la page à la place des ingrédients :
// mieux vaut un champ vide, à remplir, que des lignes sans rapport
function isProse(line) {
  return line.length > 300 || /^voici\b/i.test(line);
}

// « 300 gramme(s) pâtes » → « 300 gramme pâtes »
function removeOptionalPlural(line) {
  return line.replace(/(\p{L})\((?:s|x|es)\)/giu, '$1');
}

// Recette lue sur la page, nettoyée. Page illisible ou protégée : `blocked`, champs vides.
async function readRecipePage(url) {
  let recipeData;
  try {
    recipeData = normalizeImportedRecipeData(await withTimeout(scrapeRecipe(url), PAGE_READ_TIMEOUT_MS));
  } catch (error) {
    if (error instanceof APIError) throw error;
    console.error(`[import] Page illisible : ${url}`, error.message);
    return { title: '', imageUrl: null, sourceUrl: url, servings: null, ingredients: [], steps: [], blocked: true };
  }

  const fromStructuredData = recipeData.scrapingMeta?.parser === 'JSON-LD';
  const lines = (fromStructuredData
    ? cleanImportedLines(recipeData.ingredients)
    : sanitizeImportedIngredients(recipeData.ingredients)
  ).map(removeOptionalPlural);
  const ingredients = lines.some(isProse) ? [] : lines;
  const steps = fromStructuredData
    ? cleanImportedLines(recipeData.steps)
    : sanitizeImportedSteps(recipeData.steps);
  const title = cleanLine(recipeData.title);
  const blocked = ingredients.length === 0 && steps.length === 0;

  return {
    title: blocked && BLOCKED_PAGE_TITLE.test(normalizeForComparison(title)) ? '' : title,
    imageUrl: recipeData.imageUrl || null,
    sourceUrl: recipeData.sourceUrl || url,
    servings: Number.isInteger(recipeData.servings) && recipeData.servings > 0 ? recipeData.servings : null,
    ingredients,
    steps,
    blocked,
  };
}

// Analyse nutritionnelle d'une liste d'ingrédients, au format des fiches, sans rien enregistrer.
// manualRows : lignes corrigées à la main, à enregistrer avec la recette.
async function analyzeWithoutSaving(ingredients, servings, { corrections = [], savedRows = [], isMeal = true } = {}) {
  const matcher = getDefaultMatcher();
  const manualRows = await correctionsToRows(corrections, ingredients, matcher);
  const { rows, foods, nutrition } = await analyzeIngredientLines(ingredients, { servings, previousRows: [...manualRows, ...savedRows], matcher });
  const lines = rows.map((row) => describeRow(row, foods.get(row.food_id)));
  return {
    manualRows,
    analysis: {
      nutrition: keepMicronutrientsForMeals(nutrition, isMeal),
      ingredientsAnalysis: lines,
      alerts: getNutritionAlerts({ nutrition, lines, servings, isMeal }),
    },
  };
}

// Lignes corrigées à la main à enregistrer (null si l'app n'en envoie pas). Avec
// checkNutrition, refuse une recette dont un ingrédient n'a pas d'aliment ou de poids.
async function prepareNutrition(body, ingredients, servings, recipeId = null) {
  const corrections = body?.ingredientCorrections;
  if (corrections === undefined && body?.checkNutrition !== true) return null;
  const invalid = corrections === undefined ? null : validateCorrections(corrections);
  if (invalid) throw new APIError(invalid, 400, 'INVALID_INGREDIENT_CORRECTION');

  // Sans liste de corrections, celles déjà enregistrées pour la recette restent valables
  let savedRows = [];
  if (corrections === undefined && recipeId) {
    const { data, error } = await supabase
      .from('recipe_ingredients')
      .select('position,raw_text,quantity,unit,name,food_id,match_method,match_score,grams,status')
      .eq('recipe_id', recipeId);
    if (error) throw error;
    savedRows = data || [];
  }

  const { manualRows, analysis } = await analyzeWithoutSaving(ingredients || [], servings, { corrections: corrections ?? [], savedRows });
  const blocking = analysis.ingredientsAnalysis.filter(isBlocking);
  if (body.checkNutrition === true && blocking.length) {
    const list = blocking.map((line) => `${line.rawText} (${line.issue === 'food' ? 'aliment non reconnu' : 'poids inconnu'})`);
    throw new APIError(`Nutrition incomplète, à corriger avant d'enregistrer : ${list.join(' ; ')}`, 422, 'NUTRITION_INCOMPLETE');
  }
  return corrections === undefined ? null : manualRows;
}

// Un aliment choisi à la main est retenu pour les prochaines recettes, sauf si ce nom est déjà connu
// (au singulier ou au pluriel)
async function rememberFoods(manualRows) {
  const byName = new Map((manualRows || [])
    .filter((row) => row.food_id && row.name && !hasCuratedAlias(row.name))
    .map((row) => [row.name, { alias: row.name, food_id: row.food_id }]));
  if (!byName.size) return;
  const { error } = await supabase.from('food_aliases').upsert([...byName.values()], { onConflict: 'alias', ignoreDuplicates: true });
  if (error) console.error('[nutrition] Aliments non retenus :', error.message);
  else getDefaultMatcher().invalidate();
}

async function buildImportPreview(url) {
  const page = await readRecipePage(url);
  const existingRecipe = await findRecipeByExactSourceUrl(page.sourceUrl);
  if (existingRecipe) throwDuplicateImportError(existingRecipe);

  const detection = page.title ? await detectCategory(page.title) : null;
  const category = detection?.confident ? { id: detection.id, name: detection.name } : null;
  const kind = getImportKind(page.title, category);
  const { months, household, site, checks, warnings } = await buildProposal(page, {
    kind,
    getGrams: async (lines) => (await analyzeIngredientLines(lines)).rows.map((row) => row.grams),
  });

  const { data: categories, error } = await supabase.from('categories').select('id,name');
  if (error) throw error;

  return {
    saved: false,
    blocked: page.blocked,
    kind,
    // { id: 'soupe' | 'autre' } : ni type de plat, ni protéine, ni doses à demander pour ces catégories
    nonMealCategories: Object.fromEntries(categories.map((item) => [item.id, getNonMealKind(item)]).filter(([, value]) => value)),
    title: page.title,
    imageUrl: page.imageUrl,
    sourceUrl: page.sourceUrl,
    steps: page.steps,
    category,
    months,
    // Version proposée pour le foyer, et version aux quantités du site (plats seulement)
    household,
    site,
    // Recette du site sans aucun changement
    original: { servings: page.servings, ingredients: page.ingredients },
    checks: { ...checks, category: category ? 'Déduite du titre.' : 'Non reconnue : à choisir.' },
    warnings,
    missingFields: [...getMissingImportFields({ ...page, ingredients: household.ingredients }), ...(household.servings ? [] : ['servings']), ...(category ? [] : ['category'])],
    ...(await analyzeWithoutSaving(household.ingredients, household.servings, { isMeal: kind === 'plat' })).analysis,
  };
}

function normalizeCategoryIds(categoryIds) {
  if (!Array.isArray(categoryIds)) return null;
  const cleaned = categoryIds.filter((id) => typeof id === 'string' && UUID_REGEX.test(id));
  if (cleaned.length !== categoryIds.length) return null;
  return [...new Set(cleaned)];
}

function buildRecipeSelectString({ summary = false, categoryId = '' } = {}) {
  if (summary) {
    return `id,title,image_url,created_at,recipe_categories${categoryId ? '!inner' : ''}(category_id)`;
  }

  return `id,title,image_url,servings,ingredients,steps,source_url,months,created_at,recipe_categories${categoryId ? '!inner' : ''}(category_id,categories(id,name,color))`;
}

function parsePositiveInteger(value, fallback) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  const parsed = Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function fetchRecipeWithCategoriesById(recipeId) {
  const { data, error } = await selectWithExtraColumns((extraColumns) => supabase
    .from('recipes')
    .select(`${extraColumns}id,title,image_url,servings,ingredients,steps,source_url,months,created_at,recipe_categories(categories(id,name,color))`)
    .eq('id', recipeId)
    .maybeSingle());

  if (error) throw error;
  return data;
}

async function collectRecipeIdsByIngredientTerms(terms = []) {
  const uniqueTerms = [...new Set((terms || []).map((term) => String(term || '').trim()).filter(Boolean))];
  if (!uniqueTerms.length) return null;

  const foundIds = new Set();
  for (const term of uniqueTerms) {
    const { data, error } = await supabase.rpc('search_by_ingredient', { term });
    if (error) throw error;
    (data || []).forEach((row) => {
      if (row?.id) foundIds.add(row.id);
    });
  }

  return [...foundIds];
}

// Colonnes dish_type et complete_with à partir de dishType et completeWith. Seul un
// accompagnement se complète : un autre type vide complete_with, et une liste non
// vide envoyée seule fait de la recette un accompagnement.
// Les clés absentes ne sont pas renvoyées : à la création, supabase-js enverrait
// null pour une clé undefined au lieu de laisser la valeur par défaut.
function normalizeDishType({ dishType, completeWith }) {
  const columns = {};
  if (Array.isArray(completeWith)) columns.complete_with = [...new Set(completeWith)];

  if (dishType !== undefined) {
    columns.dish_type = dishType || null;
    if (dishType !== 'accompagnement') columns.complete_with = [];
  } else if (columns.complete_with?.length) {
    columns.dish_type = 'accompagnement';
  }
  return columns;
}

// Colonnes de protein-gluten.sql. Comme pour normalizeDishType, les clés absentes ne
// sont pas renvoyées. La variante n'a de sens que si la recette contient du gluten.
function normalizeProteinGluten({ proteinCategory, containsGluten, glutenFreeVariant }) {
  const columns = {};
  if (proteinCategory !== undefined) columns.protein_category = proteinCategory || null;
  if (glutenFreeVariant !== undefined) columns.gluten_free_variant = String(glutenFreeVariant ?? '').trim() || null;
  if (containsGluten !== undefined) {
    columns.contains_gluten = containsGluten;
    if (containsGluten !== true) columns.gluten_free_variant = null;
  }
  return columns;
}

function normalizeRecipePayload(body = {}, { partial = false } = {}) {
  const title = typeof body.title === 'string' ? body.title.trim() : undefined;
  const ingredients = Array.isArray(body.ingredients)
    ? body.ingredients.map((item) => String(item).trim()).filter(Boolean)
    : undefined;
  const steps = Array.isArray(body.steps)
    ? body.steps.map((item) => String(item).trim()).filter(Boolean)
    : undefined;
  const months = Array.isArray(body.months)
    ? normalizeMonths(body.months)
    : undefined;

  const payload = {
    title,
    image_url: body.imageUrl === undefined ? undefined : (body.imageUrl || null),
    servings: body.servings ?? undefined,
    ingredients,
    steps,
    source_url: body.sourceUrl ?? undefined,
    months,
    // verified: true date la vérification du moment, false l'annule
    verified_at: typeof body.verified === 'boolean'
      ? (body.verified ? new Date().toISOString() : null)
      : undefined,
    ...normalizeDishType(body),
    ...normalizeProteinGluten(body),
  };

  if (partial) {
    const cleaned = {};
    Object.entries(payload).forEach(([key, value]) => {
      if (value !== undefined) {
        cleaned[key] = value;
      }
    });
    return cleaned;
  }

  return payload;
}

const dishTypeColumnMissing = () => new APIError(
  'Les colonnes dish_type et complete_with manquent : exécuter src/scripts/sql/dish-type.sql',
  503,
  'DISH_TYPE_COLUMN_MISSING'
);

const proteinGlutenColumnMissing = () => new APIError(
  'Les colonnes protein_category, contains_gluten et gluten_free_variant manquent : exécuter src/scripts/sql/protein-gluten.sql',
  503,
  'PROTEIN_GLUTEN_COLUMN_MISSING'
);

function validateRecipePayload(payload, { partial = false } = {}) {
  if (!partial || payload.title !== undefined) {
    if (!payload.title) {
      return { error: 'Le titre est requis', field: 'title' };
    }
  }

  if (payload.ingredients !== undefined && !Array.isArray(payload.ingredients)) {
    return { error: 'Les ingrédients doivent être une liste', field: 'ingredients' };
  }

  if (payload.steps !== undefined && !Array.isArray(payload.steps)) {
    return { error: 'Les étapes doivent être une liste', field: 'steps' };
  }

  if (payload.dish_type && !DISH_TYPES.includes(payload.dish_type)) {
    return { error: `Type de plat inconnu. Valeurs possibles : ${DISH_TYPES.join(', ')}`, field: 'dishType' };
  }

  if (payload.complete_with?.some((item) => !COMPLETE_WITH.includes(item))) {
    return { error: `Complément inconnu. Valeurs possibles : ${COMPLETE_WITH.join(', ')}`, field: 'completeWith' };
  }

  if (payload.protein_category && !PROTEIN_CATEGORIES.includes(payload.protein_category)) {
    return { error: `Protéine inconnue. Valeurs possibles : ${PROTEIN_CATEGORIES.join(', ')}`, field: 'proteinCategory' };
  }

  if (payload.contains_gluten != null && typeof payload.contains_gluten !== 'boolean') {
    return { error: 'containsGluten doit valoir true, false ou null', field: 'containsGluten' };
  }

  return null;
}

// GET /api/recipes
router.get('/recipes', async (req, res) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';
    const ingredient = typeof req.query.ingredient === 'string' ? req.query.ingredient.trim() : '';
    const month = normalizeMonth(req.query.month ?? req.query.season);
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'newest';
    const page = parsePositiveInteger(req.query.page, 1);
    const limit = parsePositiveInteger(req.query.limit, 24);
    const summary = req.query.summary === 'true' || req.query.summary === true || req.query.summary === '1';
    const paged = req.query.page !== undefined || req.query.limit !== undefined || summary;
    // incomplete=true : seulement les recettes sans ingredients ou sans etapes
    const incomplete = req.query.incomplete === 'true';
    // diet=vegetarien,sans-gluten : la recette doit porter toutes ces etiquettes
    const diet = typeof req.query.diet === 'string'
      ? [...new Set(req.query.diet.split(',').map((tag) => tag.trim()).filter(Boolean))]
      : [];
    // protein=vegetale|animale|oeufs-laitiers
    const protein = typeof req.query.protein === 'string' ? req.query.protein.trim() : '';
    // verified=true : recettes verifiees ; verified=false : celles qui restent a verifier
    const verified = req.query.verified === 'true' || req.query.verified === 'false'
      ? req.query.verified === 'true'
      : null;

    // proteinCategory : protéine choisie à la main ; dishType=plat-complet|accompagnement
    const proteinCategory = typeof req.query.proteinCategory === 'string' ? req.query.proteinCategory.trim() : '';
    const dishType = typeof req.query.dishType === 'string' ? req.query.dishType.trim() : '';
    // gluten=false : recettes sans gluten ; gluten=true : celles qui en contiennent
    const gluten = req.query.gluten === 'true' || req.query.gluten === 'false'
      ? req.query.gluten === 'true'
      : null;

    // Validation
    if (categoryId && !UUID_REGEX.test(categoryId)) {
      throw new APIError('L\'ID de catégorie fourni n\'est pas au format UUID valide', 400, 'INVALID_UUID');
    }
    const unknownTags = diet.filter((tag) => !DIET_TAGS.includes(tag));
    if (unknownTags.length) {
      throw new APIError(`Régime inconnu : ${unknownTags.join(', ')}`, 400, 'INVALID_DIET', { allowed: DIET_TAGS });
    }
    if (protein && !MAIN_PROTEINS.includes(protein)) {
      throw new APIError(`Protéine inconnue : ${protein}`, 400, 'INVALID_PROTEIN', { allowed: MAIN_PROTEINS });
    }
    if (proteinCategory && !PROTEIN_CATEGORIES.includes(proteinCategory)) {
      throw new APIError(`Protéine inconnue : ${proteinCategory}`, 400, 'INVALID_PROTEIN_CATEGORY', { allowed: PROTEIN_CATEGORIES });
    }
    if (dishType && !DISH_TYPES.includes(dishType)) {
      throw new APIError(`Type de plat inconnu : ${dishType}`, 400, 'INVALID_DISH_TYPE', { allowed: DISH_TYPES });
    }

    const ingredientTerms = [];
    if (ingredient) ingredientTerms.push(ingredient);

    let ingredientFilteredIds = null;
    if (ingredientTerms.length) {
      ingredientFilteredIds = await collectRecipeIdsByIngredientTerms(ingredientTerms);
      if (!ingredientFilteredIds.length) {
        return res.json([]);
      }
    }

    const selectString = buildRecipeSelectString({ summary: paged, categoryId });

    const sortByPopularity = sort === 'popular';
    // includeCookCount=true : chaque recette porte cookCount, quel que soit le tri
    const includeCookCount = req.query.includeCookCount === 'true';
    // cooked=never : seulement les recettes jamais planifiees a une date passee
    const neverCooked = req.query.cooked === 'never';
    const cookCountMap = sortByPopularity || includeCookCount || neverCooked ? await getCookCountMap(req.user) : null;

    // extraColumns : colonnes nutrition, verified_at, type de plat, protéine et gluten, absentes tant que leur fichier SQL n'a pas ete execute
    const buildQuery = (extraColumns) => {
      let query = supabase.from('recipes').select(`${extraColumns}${selectString}`);

      if (search) {
        query = query.ilike('title', `%${search}%`);
      }
      if (categoryId) {
        query = query.eq('recipe_categories.category_id', categoryId);
      }
      if (month) {
        query = query.contains('months', [month]);
      }
      if (ingredientFilteredIds) {
        query = query.in('id', ingredientFilteredIds);
      }
      if (incomplete) {
        query = onlyIncompleteRecipes(query);
      }
      if (diet.length) {
        query = query.contains('diet_tags', diet);
      }
      if (protein) {
        query = query.eq('main_protein', protein);
      }
      if (proteinCategory) {
        query = query.eq('protein_category', proteinCategory);
      }
      if (dishType) {
        query = query.eq('dish_type', dishType);
      }
      if (gluten !== null) {
        query = query.eq('contains_gluten', gluten);
      }
      if (verified !== null) {
        query = verified ? query.not('verified_at', 'is', null) : query.is('verified_at', null);
      }

      // Exclusion faite dans la requete, avant la pagination, pour que les pages restent justes
      if (neverCooked) {
        const cookedIds = Object.keys(cookCountMap);
        if (cookedIds.length) {
          query = query.not('id', 'in', `(${cookedIds.join(',')})`);
        }
      }

      if (sort === 'oldest') {
        query = query.order('created_at', { ascending: true });
      } else if (!sortByPopularity) {
        query = query.order('created_at', { ascending: false });
      }

      // Le tri par popularite depend d'un compte calcule en dehors de la DB,
      // donc on ne peut pas paginer via `range` avant d'avoir trie en memoire.
      if (paged && !sortByPopularity) {
        const offset = (page - 1) * limit;
        query = query.range(offset, offset + limit);
      }
      return query;
    };

    const { data, error } = await selectWithExtraColumns(buildQuery, {
      requireColumns: diet.length > 0 || Boolean(protein),
      requireVerified: verified !== null,
      requireDishType: Boolean(dishType),
      requireProteinGluten: Boolean(proteinCategory) || gluten !== null,
    });
    if (error) {
      throw new APIError(
        'Impossible de récupérer les recettes',
        500,
        'FETCH_RECIPES_ERROR',
        { supabaseError: error.message }
      );
    }
    let visibleRecipes = data || [];

    if (sortByPopularity) {
      visibleRecipes = [...visibleRecipes].sort(
        (a, b) => (cookCountMap[b.id] || 0) - (cookCountMap[a.id] || 0)
      );
      if (paged) {
        const offset = (page - 1) * limit;
        visibleRecipes = visibleRecipes.slice(offset, offset + limit + 1);
      }
    }

    const toResponse = (recipe) => mapRecipeWithCategories(recipe, {
      cookCount: cookCountMap ? (cookCountMap[recipe.id] || 0) : undefined,
    });

    if (paged) {
      return res.json({
        items: visibleRecipes.slice(0, limit).map(toResponse),
        page,
        limit,
        hasMore: visibleRecipes.length > limit,
      });
    }

    res.json(visibleRecipes.map(toResponse));
  } catch (error) {
    handleError(error, res, { endpoint: 'GET /api/recipes' });
  }
});

// GET /api/recipes/stats : { total, seasonal, favorites, toComplete, suggestions }
// Declaree avant /recipes/:id, sinon "stats" serait pris pour un id.
router.get('/recipes/stats', async (req, res) => {
  try {
    res.json(await getRecipeStats(req.user));
  } catch (error) {
    handleError(error, res, { endpoint: 'GET /api/recipes/stats' });
  }
});

// GET /api/recipes/suggestions?date=YYYY-MM-DD&dishType=plat-complet|accompagnement
router.get('/recipes/suggestions', async (req, res) => {
  try {
    const page = parsePositiveInteger(req.query.page, 1);
    const limit = parsePositiveInteger(req.query.limit, 10);
    // date : date du repas a remplir (optionnelle) ; sans elle, aujourd'hui a Paris
    const { date, dishType } = req.query;
    if (date !== undefined && !isValidDateString(date)) {
      throw new APIError('Le paramètre date doit être une date valide au format YYYY-MM-DD', 400, 'INVALID_DATE');
    }

    if (dishType !== undefined && !DISH_TYPES.includes(dishType)) {
      throw new APIError(`Le paramètre dishType doit être l'un de : ${DISH_TYPES.join(', ')}`, 400, 'INVALID_DISH_TYPE');
    }

    const { items, hasMore, total } = await getSeasonalSuggestions({ page, limit, date, dishType, user: req.user });

    res.json({
      page,
      limit,
      hasMore,
      total,
      items: items.map(({ recipe, cookCount, lastCookedAt, reasons }) => ({
        ...mapRecipeWithCategories(recipe, { cookCount }),
        lastCookedAt,
        suggestionReasons: reasons,
      })),
    });
  } catch (error) {
    handleError(error, res, { endpoint: 'GET /api/recipes/suggestions' });
  }
});

// GET /api/recipes/:id
router.get('/recipes/:id', validateUUID('id'), async (req, res) => {
  try {
    const data = await fetchRecipeWithCategoriesById(req.params.id);
    if (!data) {
      throw new APIError(
        `Aucune recette trouvée avec l\'ID: ${req.params.id}`,
        404,
        'RECIPE_NOT_FOUND'
      );
    }

    const recipeCategoryIds = (data.recipe_categories || []).map((rc) => rc.category_id).filter(Boolean);
    let similarRecipes = [];

    if (recipeCategoryIds.length) {
      const { data: similar, error: similarError } = await selectWithExtraColumns((extraColumns) => supabase
        .from('recipes')
        .select(`${extraColumns}id,title,image_url,servings,ingredients,steps,source_url,months,created_at,recipe_categories!inner(category_id,categories(id,name,color))`)
        .neq('id', req.params.id)
        .in('recipe_categories.category_id', recipeCategoryIds)
        .order('created_at', { ascending: false })
        .limit(20));

      if (similarError) {
        throw new APIError(
          'Impossible de récupérer les recettes similaires',
          500,
          'FETCH_SIMILAR_RECIPES_ERROR',
          { supabaseError: similarError.message }
        );
      }

      const unique = new Map();
      (similar || []).forEach((recipe) => {
        if (!unique.has(recipe.id) && unique.size < 3) {
          unique.set(recipe.id, mapRecipeWithCategories(recipe));
        }
      });
      similarRecipes = [...unique.values()];
    }

    const cookCount = await getCookCountForRecipe(req.params.id, req.user);
    const ingredientsAnalysis = await fetchIngredientsAnalysis(req.params.id);

    res.json({
      ...mapRecipeWithCategories(data, { cookCount }),
      similarRecipes,
      ingredientsAnalysis,
    });
  } catch (error) {
    handleError(error, res, { endpoint: 'GET /api/recipes/:id', recipeId: req.params.id });
  }
});

// POST /api/recipes
router.post('/recipes', async (req, res) => {
  try {
    const payload = normalizeRecipePayload(req.body);
    const validationError = validateRecipePayload(payload);
    if (validationError) return res.status(400).json(validationError);

    if (!payload.months || payload.months.length === 0) {
      payload.months = detectSeason(payload.ingredients).months;
    }

    const categoryIds = req.body?.categoryIds;
    const categoryName = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
    const categoryNames = Array.isArray(req.body?.categories)
      ? req.body.categories.map((item) => String(item).trim()).filter(Boolean)
      : [];
    if (categoryIds !== undefined && !Array.isArray(categoryIds)) {
      return res.status(400).json({ error: 'categoryIds doit etre un tableau de UUID' });
    }

    const normalizedCategoryIds = categoryIds !== undefined ? normalizeCategoryIds(categoryIds) : null;
    if (categoryIds !== undefined && normalizedCategoryIds === null) {
      return res.status(400).json({ error: 'categoryIds doit etre un tableau de UUID valides' });
    }

    const manualRows = await prepareNutrition(req.body, payload.ingredients, payload.servings);

    const { data, error } = await supabase
      .from('recipes')
      .insert([payload])
      .select()
      .single();

    if (isDishTypeColumnMissing(error)) throw dishTypeColumnMissing();
    if (isProteinGlutenColumnMissing(error)) throw proteinGlutenColumnMissing();
    if (error) throw error;

    let autoDetected = false;
    let confident = true;

    if (categoryIds !== undefined) {
      await replaceCategoriesForRecipe(data.id, normalizedCategoryIds);
    } else if (categoryNames.length > 0) {
      const ids = [];
      for (const name of categoryNames) {
        const categoryId = await getOrCreateCategory(name);
        if (categoryId) ids.push(categoryId);
      }
      await replaceCategoriesForRecipe(data.id, ids);
    } else if (categoryName) {
      const categoryId = await getOrCreateCategory(categoryName);
      await replaceCategoriesForRecipe(data.id, categoryId ? [categoryId] : []);
    } else {
      const detection = await detectCategory(payload.title, payload.ingredients);
      await assignCategoryToRecipe(data.id, detection.id);
      autoDetected = true;
      confident = detection.confident;
    }

    await rememberFoods(manualRows);
    await analyzeSafely(data.id, 'POST /api/recipes', manualRows);

    const withCategories = await fetchRecipeWithCategoriesById(data.id);

    res.status(201).json({
      ...mapRecipeWithCategories(withCategories),
      autoDetected,
      confident,
    });
  } catch (error) {
    handleError(error, res, { endpoint: 'POST /api/recipes' });
  }
});

// POST /api/recipes/import/preview { url } : lit la page et propose une fiche.
// Rien n'est enregistré : la version vérifiée passe ensuite par POST /api/recipes.
router.post('/recipes/import/preview', async (req, res) => {
  const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!/^https?:\/\/\S+$/i.test(url)) {
    return res.status(400).json({ error: 'Lien invalide : il doit commencer par http:// ou https://', field: 'url' });
  }

  try {
    const existingRecipe = await findRecipeByExactSourceUrl(url);
    if (existingRecipe) throwDuplicateImportError(existingRecipe);
    res.json(await buildImportPreview(url));
  } catch (error) {
    if (error instanceof APIError) {
      return res.status(error.statusCode).json({
        error: error.message,
        code: error.code,
        url,
        details: error.details || null,
      });
    }
    handleError(error, res, { endpoint: 'POST /api/recipes/import/preview' });
  }
});

// POST /api/recipes/import enregistrait la recette sans contrôle. Gardé pour les
// versions de l'app encore en cache, qui affichent ce message.
router.post('/recipes/import', (_req, res) => {
  res.status(410).json({
    error: "L'import demande maintenant une vérification avant l'ajout. Fermez puis rouvrez l'app pour la mettre à jour.",
    code: 'IMPORT_NEEDS_REVIEW',
  });
});

// POST /api/recipes/analyze { ingredients, servings, ingredientCorrections, isMeal } : valeurs nutritionnelles, sans rien enregistrer
router.post('/recipes/analyze', async (req, res) => {
  const { ingredients, servings, ingredientCorrections = [], isMeal = true } = req.body ?? {};
  if (!Array.isArray(ingredients) || ingredients.length > 100 || ingredients.some((line) => typeof line !== 'string')) {
    return res.status(400).json({ error: 'ingredients doit être une liste de textes (100 au maximum)', field: 'ingredients' });
  }

  const invalid = validateCorrections(ingredientCorrections);
  if (invalid) return res.status(400).json({ error: invalid, field: 'ingredientCorrections' });

  try {
    const lines = ingredients.map((line) => line.trim()).filter(Boolean);
    const { analysis } = await analyzeWithoutSaving(lines, Number.isInteger(servings) && servings > 0 ? servings : null, {
      corrections: ingredientCorrections,
      isMeal: isMeal !== false,
    });
    res.json(analysis);
  } catch (error) {
    handleError(error, res, { endpoint: 'POST /api/recipes/analyze' });
  }
});

// PUT /api/recipes/:id
router.put('/recipes/:id', validateUUID('id'), async (req, res) => {
  try {
    const payload = normalizeRecipePayload(req.body, { partial: true });
    const validationError = validateRecipePayload(payload, { partial: true });
    if (validationError) return res.status(400).json(validationError);
    const hasCorrections = req.body?.ingredientCorrections !== undefined;
    if (Object.keys(payload).length === 0 && !hasCorrections) {
      return res.status(400).json({ error: 'Aucun champ à mettre à jour' });
    }

    let manualRows = null;
    if (hasCorrections || (req.body?.checkNutrition === true && payload.ingredients !== undefined)) {
      const { data: current, error: currentError } = await supabase
        .from('recipes')
        .select('ingredients,servings')
        .eq('id', req.params.id)
        .maybeSingle();
      if (currentError) throw currentError;
      if (!current) throw new APIError('Recette non trouvée avec cet ID', 404, 'RECIPE_NOT_FOUND');
      manualRows = await prepareNutrition(req.body, payload.ingredients ?? current.ingredients, payload.servings ?? current.servings, req.params.id);
    }

    const changes = Object.keys(payload).length > 0;
    const { data, error } = changes
      ? await supabase.from('recipes').update(payload).eq('id', req.params.id).select('id').single()
      : { data: { id: req.params.id }, error: null };
    if (isVerifiedColumnMissing(error)) {
      throw new APIError('La colonne verified_at manque : exécuter src/scripts/sql/verified.sql', 503, 'VERIFIED_COLUMN_MISSING');
    }
    if (isDishTypeColumnMissing(error)) throw dishTypeColumnMissing();
    if (isProteinGlutenColumnMissing(error)) throw proteinGlutenColumnMissing();
    if (error) throw error;
    if (!data) {
      throw new APIError('Recette non trouvée avec cet ID', 404, 'RECIPE_NOT_FOUND');
    }

    if (payload.ingredients !== undefined || payload.servings !== undefined || manualRows) {
      await rememberFoods(manualRows);
      await analyzeSafely(data.id, 'PUT /api/recipes/:id', manualRows);
    }

    const withCategories = await fetchRecipeWithCategoriesById(data.id);
    res.json(mapRecipeWithCategories(withCategories));
  } catch (error) {
    handleError(error, res, { endpoint: 'PUT /api/recipes/:id', recipeId: req.params.id });
  }
});

// Lignes de recipe_ingredients à réanalyser après un nouvel alias : même nom,
// pas encore corrigées à la main, et non reconnues ou reconnues par similarité
async function findRecipesToReanalyze(name, excludedRecipeId) {
  const ids = new Set();
  for (const narrow of [
    (query) => query.is('food_id', null),
    (query) => query.eq('match_method', 'similarity'),
  ]) {
    const { data, error } = await narrow(supabase
      .from('recipe_ingredients')
      .select('recipe_id')
      .eq('name', name)
      .eq('status', 'auto'));
    if (error) throw error;
    (data || []).forEach((row) => { if (row.recipe_id !== excludedRecipeId) ids.add(row.recipe_id); });
  }
  return [...ids];
}

// PUT /api/recipes/:id/ingredients/:position
// Corps : { foodId, grams? } pour choisir l'aliment, ou { status: 'ignored', grams? }.
// La ligne est marquée comme décidée à la main et gardée lors des prochaines analyses
// tant que son texte ne change pas.
router.put('/recipes/:id/ingredients/:position', validateUUID('id'), async (req, res) => {
  try {
    const recipeId = req.params.id;
    const position = Number(req.params.position);
    const { foodId, status, grams } = req.body || {};
    const ignoring = status === 'ignored';
    const gramsProvided = grams !== undefined && grams !== null;

    if (!Number.isInteger(position) || position < 0) {
      throw new APIError('position doit être un entier >= 0', 400, 'INVALID_POSITION');
    }
    if (status !== undefined && !ignoring) {
      throw new APIError('status ne peut valoir que "ignored"', 400, 'INVALID_STATUS');
    }
    if (ignoring === Boolean(foodId)) {
      throw new APIError('Envoyer soit foodId, soit status: "ignored"', 400, 'INVALID_INGREDIENT_CORRECTION');
    }
    if (foodId && (typeof foodId !== 'string' || !UUID_REGEX.test(foodId))) {
      throw new APIError('foodId doit être un UUID', 400, 'INVALID_UUID');
    }
    if (gramsProvided && !(typeof grams === 'number' && Number.isFinite(grams) && grams >= 0)) {
      throw new APIError('grams doit être un nombre >= 0', 400, 'INVALID_GRAMS');
    }

    const { data: line, error: lineError } = await supabase
      .from('recipe_ingredients')
      .select('position,name,quantity,unit')
      .eq('recipe_id', recipeId)
      .eq('position', position)
      .maybeSingle();
    if (lineError) throw lineError;
    if (!line) {
      throw new APIError('Ligne d\'ingrédient introuvable', 404, 'INGREDIENT_LINE_NOT_FOUND');
    }

    let update;
    if (ignoring) {
      update = { status: 'ignored', match_method: 'manual', food_id: null, match_score: null, grams: gramsProvided ? grams : null };
    } else {
      const { data: food, error: foodError } = await supabase
        .from('foods')
        .select(FOOD_COLUMNS.join(','))
        .eq('id', foodId)
        .maybeSingle();
      if (foodError) throw foodError;
      if (!food) throw new APIError('Aliment introuvable', 400, 'FOOD_NOT_FOUND');
      const computed = gramsProvided ? grams : toGrams(line.quantity, line.unit, food);
      update = {
        status: 'checked',
        match_method: 'manual',
        food_id: foodId,
        match_score: null,
        grams: computed === null ? null : Math.round(computed * 10) / 10,
      };
    }

    const { error: updateError } = await supabase
      .from('recipe_ingredients')
      .update(update)
      .eq('recipe_id', recipeId)
      .eq('position', position);
    if (updateError) throw updateError;

    // Le nom de la ligne devient un alias de l'aliment choisi (s'il n'en existe pas déjà un)
    const matcher = getDefaultMatcher();
    let aliasCreated = false;
    if (!ignoring && line.name) {
      const { data: inserted, error: aliasError } = await supabase
        .from('food_aliases')
        .upsert({ alias: line.name, food_id: foodId }, { onConflict: 'alias', ignoreDuplicates: true })
        .select('alias');
      if (aliasError) throw aliasError;
      aliasCreated = (inserted || []).length > 0;
      matcher.invalidate();
    }

    const result = await analyzeRecipe(recipeId, { matcher });

    // Les autres recettes où ce nom n'était pas reconnu (ou seulement par similarité)
    let reanalyzed = 0;
    let remaining = 0;
    if (!ignoring && line.name) {
      const others = await findRecipesToReanalyze(line.name, recipeId);
      const batch = others.slice(0, MAX_REANALYZED_RECIPES);
      remaining = others.length - batch.length;
      for (let start = 0; start < batch.length; start += REANALYZE_CONCURRENCY) {
        await Promise.all(batch.slice(start, start + REANALYZE_CONCURRENCY).map((otherId) =>
          analyzeRecipe(otherId, { matcher }).then(
            () => { reanalyzed += 1; },
            (error) => console.error(`[nutrition] Réanalyse impossible pour la recette ${otherId} :`, error.message || error)
          )));
      }
    }

    res.json({
      nutrition: result.nutrition,
      dietTags: result.dietTags,
      mainProtein: result.mainProtein,
      ingredientsAnalysis: await fetchIngredientsAnalysis(recipeId),
      aliasCreated,
      reanalyzedRecipes: reanalyzed,
      remainingRecipes: remaining,
    });
  } catch (error) {
    handleError(error, res, {
      endpoint: 'PUT /api/recipes/:id/ingredients/:position',
      recipeId: req.params.id,
      position: req.params.position,
    });
  }
});

// DELETE /api/recipes/:id
router.delete('/recipes/:id', validateUUID('id'), async (req, res) => {
  try {
    // In a real app, you might want to set ON DELETE SET NULL or CASCADE in the DB
    await supabase.from('meal_plan_items').delete().eq('recipe_id', req.params.id);
    
    const { data, error } = await supabase
      .from('recipes')
      .delete()
      .eq('id', req.params.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      throw new APIError('Recette non trouvée avec cet ID', 404, 'RECIPE_NOT_FOUND');
    }
    res.status(204).send();
  } catch (error) {
    handleError(error, res, { endpoint: 'DELETE /api/recipes/:id', recipeId: req.params.id });
  }
});

module.exports = router;
