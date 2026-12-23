// Contrôle du calcul nutritionnel, ligne par ligne : quel aliment, quel poids, d'où
// il vient, et ce qui reste à corriger avant d'enregistrer une recette.
const { parseIngredientLine, toGrams } = require('./ingredientAnalyzer');

const WRITTEN_UNITS = new Set(['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l']);
// Rapprochement par ressemblance en dessous de ce score : aliment à confirmer
const UNCERTAIN_SCORE = 0.6;
// Calories par portion attendues, hors desserts et soupes puis pour tous les autres
const KCAL_RANGE = { plat: [150, 1000], autre: [20, 800] };
// Un seul ingrédient au-dessus de ce niveau par portion : souvent un poids ou un aliment faux
const MAX_LINE_KCAL_PER_SERVING = 600;

// 'written' : le poids est dans le texte ; 'manual' : saisi à la main ;
// 'estimated' : poids moyen (« 1 oignon », « 1 c. à soupe », « 3 coings (~600 g) »)
function getGramsSource(row, food) {
  if (row.grams === null || row.grams === undefined) return null;
  const grams = Number(row.grams);
  const computed = toGrams(row.quantity, row.unit, food);
  const unchanged = computed !== null && Math.abs(computed - grams) < 0.1;
  if (row.status === 'checked' && !unchanged) return 'manual';
  return WRITTEN_UNITS.has(row.unit) && !/~|\benviron\b/i.test(row.raw_text) ? 'written' : 'estimated';
}

// 'food' et 'grams' empêchent d'enregistrer ; 'uncertain' est seulement signalé
function getIssue(row) {
  if (row.status === 'ignored') return null;
  if (!row.food_id) return 'food';
  if (row.grams === null || row.grams === undefined) return 'grams';
  if (row.match_method === 'similarity' && Number(row.match_score) < UNCERTAIN_SCORE) return 'uncertain';
  return null;
}

// Apports d'une ligne, pour le poids retenu : glucides, protéines, lipides, fibres
const LINE_NUTRIENTS = ['proteins_g', 'carbs_g', 'fat_g', 'fibers_g'];

function getLineNutrients(grams, food) {
  return Object.fromEntries(LINE_NUTRIENTS.map((key) => {
    const per100 = food?.[key];
    const value = per100 === null || per100 === undefined ? NaN : Number(per100);
    return [key, Number.isFinite(value) ? Math.round(grams * value) / 100 : null];
  }));
}

// Ligne de recipe_ingredients → format de l'API
function describeRow(row, food) {
  const counted = row.status !== 'ignored' && food && row.grams !== null && row.grams !== undefined;
  const energy = Number(food?.energy_kcal);
  return {
    position: row.position,
    rawText: row.raw_text,
    foodId: row.food_id ?? null,
    foodName: food?.name ?? null,
    grams: row.grams ?? null,
    gramsSource: getGramsSource(row, food),
    kcal: counted && Number.isFinite(energy) ? Math.round((Number(row.grams) * energy) / 100) : null,
    nutrients: counted ? getLineNutrients(Number(row.grams), food) : null,
    status: row.status,
    matchScore: row.match_score ?? null,
    matchMethod: row.match_method ?? null,
    issue: getIssue(row),
  };
}

const isBlocking = (line) => line.issue === 'food' || line.issue === 'grams';

// Résultats douteux, à relire même si toutes les lignes sont calculées
function getNutritionAlerts({ nutrition, lines, servings, isMeal }) {
  const alerts = [];
  const kcal = nutrition?.per_serving?.kcal;
  if (!servings || !Number.isFinite(kcal)) return alerts;

  const [min, max] = isMeal ? KCAL_RANGE.plat : KCAL_RANGE.autre;
  if (!lines.some(isBlocking) && kcal < min) alerts.push(`${kcal} kcal par portion, c'est très peu : contrôlez les poids et le nombre de portions.`);
  if (kcal > max) alerts.push(`${kcal} kcal par portion, c'est beaucoup : contrôlez les poids et le nombre de portions.`);
  for (const line of lines) {
    const perServing = Math.round((line.kcal ?? 0) / servings);
    if (perServing > MAX_LINE_KCAL_PER_SERVING) {
      alerts.push(`« ${line.rawText} » apporte ${perServing} kcal par portion à lui seul (${line.foodName}, ${line.grams} g).`);
    }
  }
  return alerts;
}

// Corrections envoyées par l'app : [{ rawText, foodId, grams }] ou [{ rawText, ignored: true }]
// → message d'erreur, ou null si la liste est valable
function validateCorrections(corrections) {
  if (!Array.isArray(corrections) || corrections.length > 100) return 'ingredientCorrections doit être une liste (100 au maximum)';
  for (const item of corrections) {
    if (!item || typeof item.rawText !== 'string' || !item.rawText.trim()) return 'Chaque correction doit reprendre le texte de l\'ingrédient (rawText)';
    if (item.ignored === true) continue;
    if (typeof item.foodId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.foodId)) {
      return `Aliment manquant pour « ${item.rawText} » (foodId)`;
    }
    if (item.grams !== undefined && item.grams !== null && !(typeof item.grams === 'number' && Number.isFinite(item.grams) && item.grams >= 0)) {
      return `Poids invalide pour « ${item.rawText} » (grams)`;
    }
  }
  return null;
}

// Corrections → lignes « décidées à la main », que analyzeIngredientLines garde telles quelles
async function correctionsToRows(corrections, ingredients, matcher) {
  const byText = new Map(corrections.map((item) => [item.rawText.trim(), item]));
  const foods = await matcher.getFoods([...new Set(corrections.map((item) => item.foodId).filter(Boolean))]);
  const rows = [];
  (ingredients || []).forEach((line, position) => {
    const rawText = String(line ?? '').trim();
    const correction = byText.get(rawText);
    if (!correction) return;
    const { quantity, unit, name } = parseIngredientLine(rawText);
    const base = { position, raw_text: rawText, quantity, unit, name: name || null, match_method: 'manual', match_score: null };
    if (correction.ignored) {
      rows.push({ ...base, food_id: null, grams: null, status: 'ignored' });
      return;
    }
    const food = foods.get(correction.foodId);
    if (!food) return;
    const grams = correction.grams ?? toGrams(quantity, unit, food);
    rows.push({ ...base, food_id: food.id, grams: grams === null ? null : Math.round(grams * 10) / 10, status: 'checked' });
  });
  return rows;
}

module.exports = { describeRow, isBlocking, getNutritionAlerts, validateCorrections, correctionsToRows };
