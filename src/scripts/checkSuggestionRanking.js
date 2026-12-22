// Verifie le classement des suggestions et la saison deduite des ingredients.
// Sans base ni reseau. Usage : npm run check:suggestions
const assert = require('node:assert/strict');
const { rankSuggestions } = require('../services/suggestionRanking');
const { detectSeason } = require('../services/ingredientMonths');
const { MONTHS } = require('../services/months');

const WINTER = ['Décembre', 'Janvier', 'Février'];
const dish = (id, extra = {}) => ({
  id, months: WINTER, categoryIds: [id], cookCount: 0, daysSinceCooked: null, isCompleteDish: true, ...extra,
});
const many = (count, prefix, extra) => Array.from({ length: count }, (_, index) => dish(`${prefix}${index}`, extra));
const rank = (candidates, referenceDate = '2026-12-22', recentCategoryIds = new Set()) =>
  rankSuggestions(candidates, { referenceDate, recentCategoryIds }).map((candidate) => candidate.id);

const checks = {
  'plats complets avant le reste, même très cuisiné': () => {
    const ids = rank([dish('soupe', { isCompleteDish: false, cookCount: 9, daysSinceCooked: 90 }), ...many(5, 'plat')]);
    assert.equal(ids.at(-1), 'soupe');
  },
  'un plat déjà fait, puis deux jamais faits': () => {
    const ids = rank([...many(4, 'fait', { cookCount: 1, daysSinceCooked: 40 }), ...many(8, 'nouveau')]);
    assert.equal(ids.map((id) => id[0]).join(''), 'fnnfnnfnnfnn');
  },
  'aucune recette perdue ni répétée': () => {
    const candidates = [...many(7, 'fait', { cookCount: 2, daysSinceCooked: 20 }), ...many(3, 'nouveau')];
    assert.deepEqual(rank(candidates).sort(), candidates.map(({ id }) => id).sort());
  },
  'typique du mois avant toute l’année': () => {
    const ids = rank([...many(10, 'annee', { months: MONTHS }), ...many(10, 'hiver')]);
    assert.ok(ids.slice(0, 10).every((id) => id.startsWith('hiver')));
  },
  'fait il y a longtemps avant fait récemment': () => {
    const ids = rank([dish('recent', { cookCount: 1, daysSinceCooked: 10 }), dish('ancien', { cookCount: 1, daysSinceCooked: 80 })]);
    assert.equal(ids[0], 'ancien');
  },
  'pas deux fois la même catégorie de suite': () => {
    const ids = rank([...many(3, 'pates', { categoryIds: ['pates'] }), ...many(3, 'riz', { categoryIds: ['riz'] })]);
    assert.notEqual(ids[0].slice(0, 3), ids[1].slice(0, 3));
  },
  'ordre stable pour une date, différent à une autre': () => {
    const candidates = many(20, 'plat');
    assert.deepEqual(rank(candidates), rank(candidates));
    assert.notDeepEqual(rank(candidates), rank(candidates, '2026-12-23'));
  },
  'saison : mois communs et non additionnés': () => {
    assert.deepEqual(detectSeason(['2 courgettes', '1 oignon']).months, ['Juin', 'Juillet', 'Août', 'Septembre']);
    assert.deepEqual(detectSeason(['2 aubergines', '3 poivrons']).months, ['Juillet', 'Août', 'Septembre']);
  },
  'saison : sans mois commun, le plus d’ingrédients de saison': () => {
    const { months } = detectSeason(['2 courgettes', '2 tomates', '1 endive']);
    assert.deepEqual(months, ['Juin', 'Juillet', 'Août', 'Septembre']);
  },
  'saison : radis noir, petits-pois, conserves': () => {
    assert.ok(detectSeason(['2 radis noirs']).months.includes('Décembre'));
    assert.deepEqual(detectSeason(['300 g de petits-pois']).months, ['Mai', 'Juin', 'Juillet']);
    assert.equal(detectSeason(['400 g de tomates en conserve']).months.length, 12);
  },
};

let failures = 0;
for (const [name, run] of Object.entries(checks)) {
  try {
    run();
    console.log(`ok    ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`ÉCHEC ${name}\n      ${error.message}`);
  }
}
process.exit(failures ? 1 : 0);
