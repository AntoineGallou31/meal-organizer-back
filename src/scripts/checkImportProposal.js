// Vérifie les règles du foyer appliquées à l'import (doses, exclusions, sans gluten, type de plat).
// Usage : node src/scripts/checkImportProposal.js   (code de sortie 1 si un cas échoue)
const assert = require('node:assert/strict');
const cheerio = require('cheerio');
const { parseArticle } = require('../services/scraper');
const { buildProposal, adaptLine, scaleLine, assessGluten } = require('../services/importProposal');
const { parseIngredientLine } = require('../services/ingredientAnalyzer');
const { getImportKind } = require('../services/mealCategories');

// Poids approchés, sans base de données : 55 g l'œuf, 40 g la tranche de jambon, 120 g le reste
const GRAMS = { g: 1, kg: 1000, ml: 1, cl: 10, l: 1000 };
function gramsOf(line) {
  const { quantity, unit, name } = parseIngredientLine(line);
  if (quantity === null) return null;
  if (GRAMS[unit]) return quantity * GRAMS[unit];
  return quantity * (/oeuf/.test(name) ? 55 : (/jambon/.test(name) ? 40 : 120));
}
const propose = (ingredients, { servings = 4, steps = ['Cuire.'], title = 'Plat', kind = 'plat' } = {}) =>
  buildProposal({ title, servings, ingredients, steps }, { kind, getGrams: async (lines) => lines.map(gramsOf) });

const checks = {
  'quantités': () => {
    assert.equal(scaleLine('2 oignons (200 g)', 2), '4 oignons (400 g)');
    assert.equal(scaleLine('1/2 citron', 2), '1 citron');
    assert.equal(scaleLine('20 cl de crème 30 %', 2), '40 cl de crème 30 %');
    assert.equal(scaleLine('Sel, poivre', 2), 'Sel, poivre');
  },
  'exclusions et sans gluten': () => {
    assert.equal(adaptLine('1 bouquet de coriandre').line, null);
    assert.equal(adaptLine('Persil ou coriandre').line, 'Persil');
    assert.equal(adaptLine('10 cl de vin blanc').line, null);
    assert.equal(adaptLine('1 c. à soupe de vinaigre de vin').line, '1 c. à soupe de vinaigre de vin');
    assert.equal(adaptLine('1 citron').line, '1 citron (facultatif)');
    assert.equal(adaptLine('2 c. à soupe de sauce soja').line, '2 c. à soupe de tamari');
    assert.equal(adaptLine('30 g de farine de blé').line, '30 g de farine sans gluten');
    assert.equal(adaptLine('30 g de farine de riz').line, '30 g de farine de riz');
    assert.equal(adaptLine('240 g de crozets').line, '240 g de crozets');
    assert.equal(adaptLine('1,5 l de bouillon de légumes, chaud').line, '1,5 l de bouillon de légumes sans gluten, chaud');
    assert.equal(adaptLine('30 g de fromage à pâte pressée').line, '30 g de fromage à pâte pressée');
    assert.equal(adaptLine("Huile d'olive").line, "1 c. à soupe d'huile d'olive");
    assert.equal(adaptLine("1 filet d'huile d'olive").line, "1 c. à soupe d'huile d'olive");
    assert.equal(adaptLine("Huile d'olive, sel, poivre").line, "Huile d'olive, sel, poivre");
    assert.equal(adaptLine('1 cube de bouillon de légumes').line, '1 cube de bouillon de légumes sans gluten');
  },
  'gluten restant': () => {
    assert.equal(assessGluten(['240 g de semoule']).containsGluten, true);
    assert.equal(assessGluten(['240 g de spaghetti (sans gluten)']).containsGluten, false);
    assert.equal(assessGluten(['4 pains (sans gluten pour Sophie)']).containsGluten, true);
    assert.equal(assessGluten(['1 c. à café d’ail semoule', '240 g de riz']).containsGluten, false);
  },
  'pâtes au poulet pour 6': async () => {
    const { household, site, warnings } = await propose(
      ['500 g de penne', '450 g de poulet', '2 poireaux', '100 g de fromage de chèvre'],
      { servings: 6 },
    );
    assert.deepEqual(household.ingredients.slice(0, 2), ['240 g de penne sans gluten', '500 g de poulet']);
    assert.equal(household.servings, 4);
    assert.equal(household.dishType, 'plat-complet');
    assert.equal(household.proteinCategory, 'volaille');
    assert.equal(site.servings, 6);
    assert.equal(site.ingredients[0], '500 g de penne sans gluten');
    assert.equal(warnings.length, 1);
  },
  'pois chiches pour Sophie, œufs pour Antoine': async () => {
    const { household, warnings } = await propose(
      ['400 g de pois chiches', '240 g de riz', '400 g d’épinards', '1 bouquet de coriandre'],
      { steps: ['Ajouter la coriandre.'] },
    );
    assert.deepEqual(household.ingredients, ['220 g de pois chiches cuits (Sophie)', '4 œufs (Antoine)', '180 g de riz', '400 g d’épinards']);
    assert.equal(household.proteinCategory, 'legumineuses');
    assert.match(warnings[0], /étape 1 cite encore « coriandre »/);
  },
  'accompagnement : jamais de protéine ajoutée': async () => {
    const { household } = await propose(['240 g de riz', '400 g de courgettes', '50 g de parmesan']);
    assert.deepEqual(household.completeWith, ['proteine']);
    assert.equal(household.proteinCategory, null);
    assert.equal(household.ingredients.length, 3);
  },
  'jambon en tranches, quantité inconnue': async () => {
    const { household, warnings } = await propose(['6 tranches de jambon blanc', '4 courgettes', 'Crevettes roses']);
    assert.equal(household.ingredients[0], '8 tranches de jambon blanc');
    assert.match(warnings[0], /Crevettes roses/);
  },
  'recette écrite dans un article de blog': () => {
    const article = (steps) => cheerio.load(`<head><meta property="og:title" content="Gratin de cabillaud - Mon Blog"></head><body>
      <h1>Mon Blog</h1><ul><li>Accueil</li></ul><div class="a"><div><span><u><strong>Ingrédients:</strong></u> (pour 6 personnes)</span></div>
      <ul><li><div><span>500g de cabillaud</span></div></li><li>3 poireaux</li></ul><div><strong>Préparation:</strong></div>${steps}</div>
      <div><ul><li>Contact</li></ul></div></body>`);
    const expected = { title: 'Gratin de cabillaud', servings: 6, ingredients: ['500g de cabillaud', '3 poireaux'], steps: ['Émincer.', 'Enfourner 25 min.'] };
    for (const steps of ['<ol><li>Émincer.</li><li>Enfourner 25 min.</li></ol>', '<p>Émincer.<br>Enfourner 25 min.</p><p>Bon appétit !</p>']) {
      const { title, servings, ingredients, steps: found } = parseArticle(article(steps));
      assert.deepEqual({ title, servings, ingredients }, { title: expected.title, servings: 6, ingredients: expected.ingredients });
      assert.deepEqual(found.slice(0, 2), expected.steps);
    }
  },
  'dessert et soupe': async () => {
    const dessert = await propose(['200 g de farine', '1 citron'], { kind: 'autre', servings: 6 });
    assert.deepEqual(dessert.household.ingredients, ['200 g de farine', '1 citron']);
    assert.equal(dessert.household.dishType, null);
    assert.equal(dessert.household.servings, 6);
    assert.equal(dessert.site, null);
    assert.equal(getImportKind('Velouté de courge', { name: 'Soupes & veloutés' }), 'soupe');
    assert.equal(getImportKind('Tarte aux pommes', null), 'autre');
    assert.equal(getImportKind('Flan courgette et quinoa', { name: 'Plats de légumes' }), 'plat');
    assert.equal(getImportKind('Tarte aux poireaux', { name: 'Quiches & tartes salées' }), 'plat');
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
