// Vérifie le contrôle du calcul nutritionnel : poids écrit ou estimé, lignes à corriger, alertes.
// Usage : node src/scripts/checkIngredientReview.js   (code de sortie 1 si un cas échoue)
const assert = require('node:assert/strict');
const { analyzeIngredientLines } = require('../services/ingredientAnalyzer');
const { computeMicronutrients, MICRONUTRIENTS } = require('../services/micronutrients');
const { foods: MICRONUTRIENT_DATA } = require('./data/micronutrients.json');
const { createLocalMatcher } = require('../services/foodMatchers');
const {
  describeRow, isBlocking, getNutritionAlerts, validateCorrections, correctionsToRows,
} = require('../services/ingredientReview');

const food = (number, name, kcal, unite) => ({
  id: `00000000-0000-4000-8000-00000000000${number}`, name, energy_kcal: kcal, unit_weights: unite ? { unite } : {}, density: null,
});
const [rice, onion, glutenFreePasta, pasta, squash] = [
  food(1, 'Riz blanc, cru', 350), food(2, 'Oignon, cru', 40, 100), food(3, 'Pâtes sèches, sans gluten, crues', 355),
  food(4, 'Pâtes sèches, standard, crues', 360), food(5, 'Courge butternut (doubeurre), chair sans peau, crue', 34),
];
const matcher = createLocalMatcher({
  foods: [rice, onion, glutenFreePasta, pasta, squash],
  aliases: new Map([['riz', rice.id], ['oignon', onion.id], ['spaghetti', pasta.id], ['tagliatelles sans gluten', glutenFreePasta.id]]),
});

async function review(ingredients, { corrections = [], servings = 4 } = {}) {
  const previousRows = await correctionsToRows(corrections, ingredients, matcher);
  const { rows, foods, nutrition } = await analyzeIngredientLines(ingredients, { servings, previousRows, matcher });
  const lines = rows.map((row) => describeRow(row, foods.get(row.food_id)));
  return { lines, nutrition, alerts: getNutritionAlerts({ nutrition, lines, servings, isMeal: true }) };
}

const checks = {
  'origine du poids': async () => {
    const { lines } = await review(['240 g de riz', '1 oignon', '2 oignons (~150 g)', '2 oignons (150 g)']);
    assert.deepEqual(lines.map((line) => line.gramsSource), ['written', 'estimated', 'estimated', 'written']);
    assert.equal(lines[0].kcal, 840);
  },
  'lignes bloquantes': async () => {
    const { lines } = await review(['Riz', '100 g de xyzxyz', '240 g de riz']);
    assert.deepEqual(lines.map((line) => line.issue), ['grams', 'food', null]);
    assert.deepEqual(lines.map(isBlocking), [true, true, false]);
  },
  'aliment peu sûr': async () => {
    const row = { raw_text: '110 g butter', quantity: 110, unit: 'g', grams: 110, food_id: squash.id, status: 'auto', match_method: 'similarity' };
    assert.equal(describeRow({ ...row, match_score: 0.545 }, squash).issue, 'uncertain');
    assert.equal(describeRow({ ...row, match_score: 0.8 }, squash).issue, null);
  },
  'corrections': async () => {
    const corrections = [{ rawText: 'Riz', foodId: rice.id, grams: 200 }, { rawText: '100 g de xyzxyz', ignored: true }];
    assert.equal(validateCorrections(corrections), null);
    const { lines, nutrition } = await review(['Riz', '100 g de xyzxyz'], { corrections });
    assert.equal(lines[0].gramsSource, 'manual');
    assert.equal(lines.some(isBlocking), false);
    assert.equal(nutrition.total.kcal, 700);
    assert.match(validateCorrections([{ rawText: 'Riz', grams: 5 }]), /Aliment manquant/);
    assert.match(validateCorrections([{ rawText: 'Riz', foodId: rice.id, grams: -5 }]), /Poids invalide/);
  },
  'pâtes sans gluten': async () => {
    const { lines } = await review(['240 g de penne sans gluten', '240 g de spaghetti (sans gluten)', '240 g de spaghetti (sans gluten pour Sophie)']);
    assert.deepEqual(lines.map((line) => line.foodId), [glutenFreePasta.id, glutenFreePasta.id, pasta.id]);
  },
  'minéraux et vitamines': async () => {
    const iron = MICRONUTRIENTS.indexOf('iron_mg');
    const [code, values] = Object.entries(MICRONUTRIENT_DATA).find(([, candidate]) => candidate[iron] > 0);
    const half = computeMicronutrients([{ grams: 200, ciqualCode: code }, { grams: 200, ciqualCode: null }], 2).iron_mg;
    assert.ok(Math.abs(half.value - values[iron]) < 0.01);
    assert.equal(half.known, 0.5);
    assert.equal(computeMicronutrients([{ grams: 200, ciqualCode: code }], null), null);
    assert.equal(computeMicronutrients([{ grams: null, ciqualCode: code }], 2), null);
  },
  'alias retenu par erreur': async () => {
    const wrong = createLocalMatcher({ foods: [rice, squash], aliases: new Map([['lentille', rice.id], ['lentilles', squash.id]]) });
    const { rows } = await analyzeIngredientLines(['320 g de lentilles'], { servings: 4, matcher: wrong });
    assert.equal(rows[0].food_id, rice.id);
  },
  'alertes': async () => {
    assert.equal((await review(['240 g de riz'])).alerts.length, 0);
    assert.match((await review(['1 oignon'])).alerts[0], /très peu/);
    assert.equal((await review(['1,5 kg de riz'])).alerts.length, 2);
  },
};

(async () => {
  let failures = 0;
  for (const [name, check] of Object.entries(checks)) {
    try {
      await check();
    } catch (error) {
      failures += 1;
      console.error(`ÉCHEC ${name} : ${error.message}`);
    }
  }
  console.log(`${Object.keys(checks).length - failures}/${Object.keys(checks).length} cas réussis`);
  process.exit(failures ? 1 : 0);
})();
