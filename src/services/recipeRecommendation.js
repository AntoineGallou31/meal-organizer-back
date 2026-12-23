const supabase = require('./supabase');
const { getNonMealReason } = require('./mealCategories');
const { getIncompleteRecipeIds } = require('./recipeCompleteness');
const { MONTHS, normalizeMonth } = require('./months');
const { rankSuggestions } = require('./suggestionRanking');
const { selectWithExtraColumns } = require('./schemaFallback');
const { onlyPlanOf } = require('./users');

// Nombre de derniers repas planifies (faits) a regarder pour la diversite.
const RECENT_MEALS_WINDOW = 5;
const COMPLETE_DISH = 'plat-complet';

// Mois de saison d'une date YYYY-MM-DD
function getMonthName(dateString) {
  return MONTHS[Number(dateString.slice(5, 7)) - 1];
}

function daysBetween(dateStringA, dateStringB) {
  const msPerDay = 24 * 60 * 60 * 1000;
  const a = new Date(`${dateStringA}T00:00:00Z`).getTime();
  const b = new Date(`${dateStringB}T00:00:00Z`).getTime();
  return Math.round((a - b) / msPerDay);
}

// Semaine ISO au format YYYY-Www, coherent avec routes/mealPlan.js.
function toIsoWeek(date) {
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil((((target - yearStart) / 86400000) + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

// Date du jour a Paris (YYYY-MM-DD), et non en UTC : juste apres minuit,
// Paris est deja le lendemain.
function getParisToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function isValidDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// Lundi de la semaine precedente, lundi et dimanche de la semaine de `dateString`,
// dimanche de la semaine suivante.
function getWeekBounds(dateString) {
  const weekday = new Date(`${dateString}T00:00:00Z`).getUTCDay(); // 0 = dimanche
  const monday = addDays(dateString, -((weekday + 6) % 7));
  return { previousMonday: addDays(monday, -7), monday, sunday: addDays(monday, 6), nextSunday: addDays(monday, 13) };
}

// Recettes au menu entre le lundi de la semaine precedente et le dimanche de la
// semaine suivante, bornes incluses, autour de la semaine de reference : faites la
// semaine d'avant, ou deja prevues. Renvoie id -> motif (la date la plus ancienne l'emporte).
async function getRecentlyPlannedRecipes(referenceDate, user) {
  const { previousMonday, monday, sunday, nextSunday } = getWeekBounds(referenceDate);
  const { data, error } = await onlyPlanOf(supabase
    .from('meal_plan_items')
    .select('recipe_id,date')
    .eq('type', 'recipe')
    .not('recipe_id', 'is', null)
    .gte('date', previousMonday)
    .lte('date', nextSunday)
    .order('date', { ascending: true }), user);

  if (error) throw error;

  const reasons = new Map();
  for (const row of data || []) {
    if (reasons.has(row.recipe_id)) continue;
    const reason = row.date < monday ? 'cookedLastWeek' : row.date <= sunday ? 'plannedThisWeek' : 'plannedNextWeek';
    reasons.set(row.recipe_id, reason);
  }

  return reasons;
}

// Historique des recettes deja planifiees a une date passee : pour chacune,
// nombre de fois faite et date de la derniere fois.
async function getCookHistoryMap(user) {
  const { data, error } = await onlyPlanOf(supabase
    .from('meal_plan_items')
    .select('recipe_id,date')
    .eq('type', 'recipe')
    .lt('date', getParisToday())
    .not('recipe_id', 'is', null)
    .order('date', { ascending: false }), user);

  if (error) throw error;

  const history = {};
  for (const row of data || []) {
    if (!row.recipe_id) continue;
    if (!history[row.recipe_id]) {
      history[row.recipe_id] = { count: 0, lastDate: row.date };
    }
    history[row.recipe_id].count += 1;
  }

  return history;
}

// Categories des N derniers repas planifies (passes), pour penaliser la
// repetition d'une meme categorie d'un coup a l'autre.
async function getRecentCategoryIds(user, limit = RECENT_MEALS_WINDOW) {
  const { data, error } = await onlyPlanOf(supabase
    .from('meal_plan_items')
    .select('date,recipes(recipe_categories(category_id))')
    .eq('type', 'recipe')
    .lt('date', getParisToday())
    .not('recipe_id', 'is', null)
    .order('date', { ascending: false })
    .limit(limit), user);

  if (error) throw error;

  const categoryIds = new Set();
  for (const row of data || []) {
    const links = row.recipes?.recipe_categories || [];
    links.forEach((link) => {
      if (link?.category_id) categoryIds.add(link.category_id);
    });
  }

  return categoryIds;
}

function isInSeason(months, monthName) {
  return Array.isArray(months) && months.some((month) => normalizeMonth(month) === monthName);
}

// Toutes les categories, avec is_default, lues a part pour ne pas changer la
// forme des recettes renvoyees par l'API.
async function getCategoryMap() {
  const { data, error } = await supabase.from('categories').select('id,name,is_default');
  if (error) throw error;
  return new Map((data || []).map((category) => [category.id, category]));
}

function getRecipeCategories(recipe, categoryMap) {
  return (recipe.recipe_categories || [])
    .map((link) => categoryMap.get(link.category_id))
    .filter(Boolean);
}

// Motif pour lequel une recette n'est pas suggeree, ou null si elle l'est :
// incomplete (sans ingredients ou sans etapes), pas un plat (voir
// mealCategories.js), au menu la semaine d'avant, la meme semaine ou celle d'apres, puis
// hors saison le mois du repas.
function getExclusionReason(recipe, { referenceDate, categoryMap, recentlyPlanned, incompleteRecipeIds }) {
  return (
    (incompleteRecipeIds.has(recipe.id) ? 'incomplete' : null) ||
    getNonMealReason(recipe.title, getRecipeCategories(recipe, categoryMap)) ||
    recentlyPlanned.get(recipe.id) ||
    (isInSeason(recipe.months, getMonthName(referenceDate)) ? null : 'outOfSeason')
  );
}

function toCandidate(recipe, { referenceDate, history, recentCategoryIds }) {
  const entry = history[recipe.id];
  const lastCookedAt = entry?.lastDate || null;
  const categoryIds = (recipe.recipe_categories || []).map((link) => link.category_id).filter(Boolean);

  return {
    id: recipe.id,
    recipe,
    months: recipe.months,
    categoryIds,
    isCompleteDish: recipe.dish_type === COMPLETE_DISH,
    cookCount: entry?.count || 0,
    lastCookedAt,
    daysSinceCooked: lastCookedAt ? daysBetween(referenceDate, lastCookedAt) : null,
    reasons: {
      neverCooked: !lastCookedAt,
      inSeason: true,
      addsDiversity: recentCategoryIds.size > 0 && !categoryIds.some((id) => recentCategoryIds.has(id)),
    },
  };
}

// Tout ce qu'il faut pour decider et classer les suggestions d'une semaine de
// reference (`date`, YYYY-MM-DD : date du repas a remplir ; par defaut aujourd'hui a Paris),
// d'apres le planning de `user`.
async function loadSuggestionContext({ date, user } = {}) {
  const referenceDate = date || getParisToday();
  const [
    { data: recipes, error },
    history,
    recentCategoryIds,
    categoryMap,
    recentlyPlanned,
    incompleteRecipeIds,
  ] = await Promise.all([
    selectWithExtraColumns((extraColumns) => supabase
      .from('recipes')
      .select(`${extraColumns}id,title,image_url,months,created_at,recipe_categories(category_id,categories(id,name,color))`)),
    getCookHistoryMap(user),
    getRecentCategoryIds(user),
    getCategoryMap(),
    getRecentlyPlannedRecipes(referenceDate, user),
    getIncompleteRecipeIds(),
  ]);

  if (error) throw error;

  return {
    referenceDate,
    recipes: recipes || [],
    history,
    recentCategoryIds,
    categoryMap,
    recentlyPlanned,
    incompleteRecipeIds,
  };
}

// Liste (paginee) des plats de saison a la date du repas, sans ceux au menu la semaine
// d'avant, la meme semaine ou celle d'apres. Les exclusions sont faites avant la pagination.
// dishType : 'plat-complet', 'accompagnement' (tout le reste : accompagnements, soupes et
// plats sans type), ou rien pour les deux, plats complets d'abord. Ordre : suggestionRanking.js.
async function getSeasonalSuggestions({ page = 1, limit = 10, date, dishType, user } = {}) {
  const context = await loadSuggestionContext({ date, user });

  const candidates = context.recipes
    .filter((recipe) => !getExclusionReason(recipe, context))
    .map((recipe) => toCandidate(recipe, context))
    .filter((candidate) => !dishType || candidate.isCompleteDish === (dishType === COMPLETE_DISH));

  const ordered = rankSuggestions(candidates, context);

  const offset = (page - 1) * limit;
  const pageItems = ordered.slice(offset, offset + limit);

  return {
    items: pageItems,
    hasMore: offset + limit < ordered.length,
    total: ordered.length,
  };
}

module.exports = {
  getSeasonalSuggestions,
  loadSuggestionContext,
  getExclusionReason,
  getWeekBounds,
  getParisToday,
  isValidDateString,
  toIsoWeek,
};
