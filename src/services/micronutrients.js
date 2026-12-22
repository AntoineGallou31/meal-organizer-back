// Minéraux et vitamines des aliments Ciqual, lus dans src/scripts/data/micronutrients.json
// (produit par src/scripts/buildMicronutrients.js). Ils ne sont pas en base : le lien se fait
// par foods.ciqual_code.
const { columns: MICRONUTRIENTS, foods: MICRONUTRIENTS_BY_CODE } = require('../scripts/data/micronutrients.json');

const round = (value, decimals) => Number(value.toFixed(decimals));

// lines : [{ grams, ciqualCode }], les lignes comptées de la recette.
// Par portion : { iron_mg: { value, known } }. known est la part du poids des ingrédients dont
// la teneur est connue (0 à 1) : une valeur absente de Ciqual n'est pas un zéro.
function computeMicronutrients(lines, servings) {
  const weighed = lines.filter((line) => line.grams > 0);
  const totalGrams = weighed.reduce((sum, line) => sum + line.grams, 0);
  if (!servings || !totalGrams) return null;

  return Object.fromEntries(MICRONUTRIENTS.map((key, index) => {
    let amount = 0;
    let knownGrams = 0;
    for (const { grams, ciqualCode } of weighed) {
      const per100 = MICRONUTRIENTS_BY_CODE[ciqualCode]?.[index];
      if (!Number.isFinite(per100)) continue;
      amount += (grams * per100) / 100;
      knownGrams += grams;
    }
    return [key, { value: round(amount / servings, 2), known: round(knownGrams / totalGrams, 2) }];
  }));
}

module.exports = { computeMicronutrients, MICRONUTRIENTS };
