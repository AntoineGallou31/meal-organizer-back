const { MONTHS } = require('./months');

// Calendrier de saisonnalité (France) : ingrédient -> mois où il est de saison.
const INGREDIENT_MONTHS = {
  // Légumes
  'asperge': ['Avril', 'Mai', 'Juin'],
  'artichaut': ['Mai', 'Juin', 'Juillet', 'Août'],
  'aubergine': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'betterave': ['Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre'],
  'blette': ['Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre'],
  'brocoli': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'butternut': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],
  'carotte': ['Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier'],
  'celeri': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],
  'champignon': ['Septembre', 'Octobre', 'Novembre'],
  'chou-fleur': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'chou': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'concombre': ['Mai', 'Juin', 'Juillet', 'Août', 'Septembre'],
  'courge': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],
  'courgette': ['Juin', 'Juillet', 'Août', 'Septembre'],
  'endive': ['Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'epinard': ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Septembre', 'Octobre', 'Novembre', 'Décembre'],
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
  'potimarron': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],
  'potiron': ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février'],
  'radis': ['Avril', 'Mai', 'Juin', 'Juillet', 'Août'],
  'radis noir': ['Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars'],
  'roquette': ['Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre'],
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

// Autorise un pluriel en "s" ou en "x" après chaque mot de la clé, pour matcher
// "tomates", "poireaux", "pommes de terre", etc. à partir des formes au singulier.
function buildIngredientRegex(key) {
  const pattern = key
    .split(' ')
    .map((word) => `${escapeRegExp(word)}[sx]?`)
    .join('[ -]');
  return new RegExp(`\\b${pattern}\\b`);
}

const NORMALIZED_ENTRIES = Object.entries(INGREDIENT_MONTHS)
  .map(([key, months]) => ({
    key: normalizeIngredientText(key),
    months,
    regex: buildIngredientRegex(normalizeIngredientText(key)),
  }))
  .sort((a, b) => b.key.length - a.key.length);

// Légumes trouvés toute l'année, ou qui parfument seulement : ils ne fixent pas la saison
const NOT_SEASONAL = new Set(['oignon', 'pomme de terre', 'citron', 'carotte', 'celeri', 'banane', 'ananas', 'mais', 'grenade', 'raisin', 'chataigne']);
const PRESERVED = /\b(?:surgelee?s?|conserves?|boites?|sechee?s?|secs?|seche|concentre|coulis|pulpe|puree|concassee?s?|pelee?s?|bouillon|sauce|jus|zeste|vinaigre|huile|sirop|confiture|confite?s?|champignons? de paris|facultati(?:f|ve)s?|haricots? (?:rouges?|blancs?|noirs?)|pois chiches?)\b/;

// Saison d'un plat : les mois où tous ses légumes et fruits frais sont de saison
// ou, s'ils n'ont aucun mois en commun, ceux où le plus d'entre eux le sont.
// → { months, reason } ; reason explique la déduction sur l'écran de vérification
function detectSeason(ingredients = []) {
  const found = new Map();
  for (const line of ingredients) {
    const text = normalizeIngredientText(line).replace(/œ/g, 'oe');
    if (PRESERVED.test(text)) continue;
    const match = NORMALIZED_ENTRIES.find(({ regex }) => regex.test(text));
    if (match && !NOT_SEASONAL.has(match.key)) found.set(match.key, match.months);
  }
  if (!found.size) return { months: [...MONTHS], reason: 'Aucun légume frais de saison repéré : toute l’année proposée.' };

  const names = [...found.keys()].join(', ');
  const common = MONTHS.filter((month) => [...found.values()].every((months) => months.includes(month)));
  if (common.length) return { months: common, reason: `Déduite de : ${names}.` };
  const countInSeason = (month) => [...found.values()].filter((months) => months.includes(month)).length;
  const best = Math.max(...MONTHS.map(countInSeason));
  return {
    months: MONTHS.filter((month) => countInSeason(month) === best),
    reason: `Ces ingrédients n’ont aucun mois en commun : ${names}. Mois où le plus d’entre eux sont de saison.`,
  };
}

module.exports = { detectSeason };
