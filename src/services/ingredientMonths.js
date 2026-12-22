// Calendrier de saisonnalité (France) : ingrédient -> mois où il est de saison.
const INGREDIENT_MONTHS = {
  // Légumes
  'asperge': ['Avril', 'Mai', 'Juin'],
  'artichaut': ['Mai', 'Juin', 'Juillet', 'Août'],
  'aubergine': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'betterave': ['Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre'],
  'brocoli': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'carotte': ['Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier'],
  'celeri': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],
  'champignon': ['Septembre', 'Octobre', 'Novembre'],
  'chou-fleur': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'chou': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'concombre': ['Mai', 'Juin', 'Juillet', 'Août', 'Septembre'],
  'courge': ['Septembre', 'Octobre', 'Novembre', 'Décembre'],
  'courgette': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'endive': ['Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'epinard': ['Mars', 'Avril', 'Mai', 'Septembre', 'Octobre', 'Novembre'],
  'fenouil': ['Juin', 'Juillet', 'Août', 'Septembre', 'Octobre'],
  'haricot': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'laitue': ['Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre'],
  'mais': ['Juillet', 'Août', 'Septembre'],
  'navet': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],
  'oignon': ['Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier'],
  'panais': ['Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'petit pois': ['Mai', 'Juin', 'Juillet'],
  'poireau': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'poivron': ['Juillet', 'Août', 'Septembre', 'Octobre'],
  'pomme de terre': ['Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre'],
  'potimarron': ['Septembre', 'Octobre', 'Novembre', 'Décembre'],
  'potiron': ['Septembre', 'Octobre', 'Novembre', 'Décembre'],
  'radis': ['Avril', 'Mai', 'Juin', 'Juillet', 'Août'],
  'salsifis': ['Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],
  'tomate': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'topinambour': ['Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],

  // Fruits
  'abricot': ['Juin', 'Juillet', 'Août'],
  'ananas': ['Janvier', 'Février', 'Mars', 'Avril', 'Mai'],
  'banane': ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'],
  'cassis': ['Juillet', 'Août'],
  'cerise': ['Mai', 'Juin', 'Juillet'],
  'chataigne': ['Octobre', 'Novembre', 'Décembre'],
  'citron': ['Janvier', 'Février', 'Mars', 'Novembre', 'Décembre'],
  'clementine': ['Novembre', 'Décembre', 'Janvier'],
  'figue': ['Août', 'Septembre', 'Octobre'],
  'fraise': ['Avril', 'Mai', 'Juin', 'Juillet'],
  'framboise': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'grenade': ['Octobre', 'Novembre', 'Décembre'],
  'groseille': ['Juin', 'Juillet', 'Août'],
  'kiwi': ['Novembre', 'Décembre', 'Janvier', 'Février', 'Mars', 'Avril'],
  'mandarine': ['Novembre', 'Décembre', 'Janvier'],
  'melon': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'mirabelle': ['Août', 'Septembre'],
  'mure': ['Août', 'Septembre'],
  'myrtille': ['Juin', 'Juillet', 'Août'],
  'nectarine': ['Juin', 'Juillet', 'Août'],
  'orange': ['Décembre', 'Janvier', 'Février', 'Mars'],
  'pamplemousse': ['Décembre', 'Janvier', 'Février', 'Mars'],
  'pasteque': ['Juin', 'Juillet', 'Août'],
  'peche': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'poire': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier'],
  'pomme': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'prune': ['Juillet', 'Août', 'Septembre'],
  'quetsche': ['Août', 'Septembre'],
  'raisin': ['Août', 'Septembre', 'Octobre'],
  'rhubarbe': ['Avril', 'Mai', 'Juin'],
};

function normalizeIngredientText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Autorise un "s" de pluriel optionnel après chaque mot de la clé, pour
// matcher "tomates", "pommes de terre", etc. à partir des formes au singulier.
function buildIngredientRegex(key) {
  const pattern = key
    .split(' ')
    .map((word) => `${escapeRegExp(word)}s?`)
    .join(' ');
  return new RegExp(`\\b${pattern}\\b`);
}

const NORMALIZED_ENTRIES = Object.entries(INGREDIENT_MONTHS)
  .map(([key, months]) => ({
    key: normalizeIngredientText(key),
    months,
    regex: buildIngredientRegex(normalizeIngredientText(key)),
  }))
  .sort((a, b) => b.key.length - a.key.length);

function detectMonthsFromIngredients(ingredients = []) {
  if (!Array.isArray(ingredients) || ingredients.length === 0) return [];

  const monthsSet = new Set();

  for (const rawIngredient of ingredients) {
    const normalized = normalizeIngredientText(rawIngredient);
    if (!normalized) continue;

    // Le premier match gagne : les clés sont triées de la plus longue à la
    // plus courte, pour que "pomme de terre" prime sur "pomme".
    const match = NORMALIZED_ENTRIES.find(({ regex }) => regex.test(normalized));
    if (match) {
      match.months.forEach((month) => monthsSet.add(month));
    }
  }

  return [...monthsSet];
}

module.exports = { detectMonthsFromIngredients };
