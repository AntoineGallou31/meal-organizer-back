// Proposition de fiche à l'import : la recette du site, adaptée au foyer par des
// règles fixes (4 portions, doses, sans gluten, ingrédients exclus). Rien n'est
// enregistré : l'écran de vérification affiche la proposition, et c'est la version
// vérifiée qui passe par POST /api/recipes.
const { normalizeFoodName } = require('./foodName');
const { detectSeason } = require('./ingredientMonths');

const HOUSEHOLD_SERVINGS = 4;

// ---------- Doses du foyer, en grammes pour 4 portions ----------

const DOSES = {
  cereal: 240, // 60 g cru par personne
  cerealWithLegumes: 180,
  gnocchi: 500,
  potato: 1200,
  meat: 500, // viande, volaille, poisson, crevettes : 125 g cru par personne
  smokedOrCanned: 280, // poisson fumé, thon, sardines... : 70 g par personne
  ham: 320, // 2 tranches par personne
  egg: 440, // 2 œufs par personne
  legumesDry: 200,
  legumesCooked: 500,
  legumesDryAlone: 320,
  legumesCookedAlone: 800,
  chickpeasForSophie: 220,
  vegetables: 400, // 100 g par personne au minimum
};
// En dessous de cette part de la dose, l'aliment n'est qu'un appoint : la recette
// reste telle quelle et il lui manque quelque chose
const MIN_SHARE_TO_ADJUST = 0.5;
const REACHED = 0.85;
const MAX_VEGETABLE_FACTOR = 3;

// ---------- Reconnaissance des ingrédients, sur un texte sans accents ----------

const word = (list) => new RegExp(`\\b(?:${list.join('|')})\\b`);

const ALCOHOL = word([
  'vins? (?:blancs?|rouges?|roses?|jaunes?|cuits?)', 'vin', 'bieres?', 'cognac', 'armagnac', 'porto', 'madere', 'marsala',
  'xeres', 'rhum', 'vodka', 'whisky', 'whiskey', 'calvados', 'kirsch', 'champagne', 'cremant', 'prosecco', 'pastis', 'noilly',
  'vermouth', 'martini', 'cidre', 'sake', 'mirin', 'eau de vie', 'liqueur', 'grand marnier', 'cointreau', 'alcool',
]);
const NOT_ALCOHOL = word(['vinaigres?', 'sans alcool', 'feuilles? de vigne']);
const CORIANDER = /\bcoriandre\b/;
const LEMON = /\b(?:citrons?|limes?)\b/;
const OPTIONAL = /\b(?:facultati(?:f|ve)s?|optionnel(?:le)?s?)\b/;
const GLUTEN_FREE = /\bsans gluten\b/;

const PASTA = word([
  'pates?(?! (?:brisee|feuilletee|sablee|a |de |d ))', 'spaghettis?', 'spaghettinis?', 'pennes?', 'tagliatelles?', 'coquillettes?',
  'fusillis?', 'macaronis?', 'linguines?', 'lasagnes?', 'farfalles?', 'rigatonis?', 'conchiglies?', 'conchiglionis?', 'lumaconis?',
  'cannellonis?', 'cannelonis?', 'orzo', 'orecchiettes?', 'torsades?', 'vermicelles?', 'papardelles?', 'pappardelles?',
  'cavatappis?', 'trofies?', 'tortis?', 'raviolis?', 'ravioles?', 'tortellinis?', 'risonis?', 'capellinis?', 'nouilles?',
]);
const RICE_NOODLES = /\b(?:nouilles?|vermicelles?|pates?) (?:de|au) (?:riz|soja)\b/;
const GNOCCHI = /\bgnocchis?\b/;
const CROZETS = /\bcrozets?\b/;
// « fromage à pâte pressée » : ni des pâtes, ni du gluten
const CHEESE = /\b(?:fromages?|tommes?|pates? (?:pressees?|molles?|persillees?|dures?|cuites?))\b/;
const PASTRY = /\bpates? (?:brisees?|feuilletees?|sablees?|a (?:tarte|pizza|quiche|pain))\b/;
const OTHER_CEREALS = word([
  'riz(?! souffle)', 'quinoa', 'millet', 'polenta', 'sarrasin', 'risotto', 'epeautre', 'boulgour', 'boulghour', 'bles?', 'ebly',
  'semoule', 'couscous', 'orge', 'freekeh', 'fregola',
]);
const NOT_CEREAL = word(['vinaigre', 'farine', 'feuilles? de riz', 'galettes?', 'creme de riz', 'lait', 'fecule', 'germes?', 'huile', 'graines?']);
const BREAD = word([
  'pains?', 'baguettes?', 'ciabattas?', 'brioches?', 'buns?', 'pitas?', 'naans?', 'tortillas? de ble', 'wraps?', 'croutons?', 'biscottes?',
]);
const FLOUR = /\bfarine\b(?! (?:de |d |complete de )?(?:riz|mais|sarrasin|pois|chataigne|coco|souchet|lentille|manioc|tapioca|millet|quinoa|soja|amande))/;
const BREADCRUMBS = /\b(?:chapelure|panko)\b/;
const STOCK = /\b(?:bouillons?|fonds? de (?:veau|volaille|legumes?|boeuf|poisson)|fumet|kub or)\b/;
const SOY_SAUCE = /\bsauces? (?:de )?(?:soja|soya)(?: (?:sucree?|salee?|claire|foncee|japonaise|allegee|reduite en sel))?\b|\bshoyu\b/;
const POTATO = /\b(?:pommes? de terre|patates?|grenailles?|rattes?|charlottes?|frites?|puree en flocons)\b/;

// Ordre important : la première famille reconnue l'emporte
const PROTEINS = [
  ['fruits-de-mer', word(['crevettes?', 'gambas', 'scampis?', 'moules', 'calamars?', 'calmars?', 'encornets?', 'poulpes?', 'saint jacques', 'crabe', 'surimi', 'palourdes?', 'coques', 'langoustines?', 'homard', 'fruits de mer', 'seiches?'])],
  ['poisson-gras', word(['saumon', 'truite', 'sardines?', 'maquereaux?', 'harengs?', 'anguille'])],
  ['poisson-blanc', word(['cabillaud', 'colin', 'lieu', 'merlu', 'merlan', 'dorade', 'daurade', 'bar', 'loup', 'sole', 'limande', 'lotte', 'thon', 'eglefin', 'haddock', 'morue', 'tilapia', 'julienne', 'raie', 'poissons?', 'espadon', 'rouget', 'turbot', 'fletan', 'panga', 'perche'])],
  ['volaille', word(['poulets?', 'dindes?', 'dindonneau', 'volailles?', 'canards?', 'magrets?', 'pintade', 'cailles?', 'coquelet', 'gesiers?', 'chapon', 'oie'])],
  ['porc', word(['porc', 'jambons?', 'lardons?', 'lard', 'bacon', 'chorizo', 'saucisses?', 'chipolatas?', 'pancetta', 'coppa', 'mortadelle', 'speck', 'salami', 'saucisson', 'diots?', 'knackis?', 'andouillettes?', 'echine', 'chair a saucisse', 'guanciale', 'prosciutto', 'serrano', 'poitrine fumee', 'boudin'])],
  ['viande-rouge', word(['boeuf', 'veau', 'agneau', 'mouton', 'steaks?', 'bavette', 'entrecote', 'viande', 'merguez', 'cheval', 'gibier', 'cerf', 'sanglier', 'rosbif'])],
  ['legumineuses', word(['pois chiches?', 'lentilles?', 'haricots? (?:rouges?|blancs?|noirs?|secs?|azuki|borlotti|cannellini|coco)', 'pois casses?', 'flageolets?', 'feves?', 'edamames?', 'mogettes?'])],
  ['oeufs', /\boeufs?\b/],
];
const NOT_PROTEIN = word(['bouillons?', 'fonds?', 'fumet', 'sauces?', 'graisse', 'oeufs? de (?:lump|saumon|truite)', 'farine', 'huile', 'jaunes?', 'blancs? d oeufs?', 'pates?', 'epices?', 'puree de', 'nuoc mam', 'steaks? (?:de soja|vegetaux|vegetal)']);
const CHICKPEAS = /\bpois chiches?\b/;
const SMOKED_OR_CANNED = /\b(?:fumee?s?|thon|sardines?|maquereaux?|conserve|en boite|harengs?)\b/;
const HAM_SLICES = /\bjambons?\b(?! (?:crus?|secs?|serrano|de parme|de bayonne))/;
const COOKED = /\b(?:cuite?s?|conserves?|en boite|boites?|bocal|egouttee?s?|appertisee?s?|precuite?s?)\b/;

// L'oignon, l'ail et les herbes parfument le plat : ils ne font pas la portion de légumes
const VEGETABLES = word([
  'asperges?', 'artichauts?', 'aubergines?', 'betteraves?', 'blettes?', 'bettes?', 'brocolis?', 'butternut', 'carottes?',
  'celeris?(?! en grains)', 'champignons?', 'pleurotes?', 'girolles?', 'cepes?', 'shiitakes?', 'choux?', 'chou fleur', 'concombres?', 'courges?',
  'courgettes?', 'potimarrons?', 'potirons?', 'citrouilles?', 'endives?', 'epinards?', 'fenouils?', 'haricots? (?:verts?|plats?|beurre)',
  'jardiniere', 'laitues?', 'legumes?', 'mache', 'mais', 'mesclun', 'navets?', 'panais', 'petits? pois', 'pois gourmands?', 'poireaux?', 'poivrons?',
  'radis', 'roquette', 'rutabagas?', 'salades?', 'salsifis', 'tomates?', 'topinambours?', 'kale', 'cresson', 'ratatouille', 'julienne de legumes', 'poelee',
  'avocats?', 'romaine', 'batavia', 'pousses?', 'romanesco',
]);
const NOT_VEGETABLE = word([
  'bouillons?', 'concentre', 'graines?', 'sechees?', 'farine', 'fecule', 'huile', 'sauces?', 'ketchup', 'pesto', 'poudre', 'puree d ail', 'soja', 'bambou',
]);

const GLUTEN_VARIANTS = [
  [/\bsemoule\b|\bcouscous\b/, 'Quinoa à la place de la semoule (même quantité)'],
  [/\bboulgh?our\b/, 'Quinoa à la place du boulgour (même quantité)'],
  [/\bbles?\b|\bebly\b/, 'Quinoa à la place du blé (même quantité)'],
  [/\bepeautre\b/, "Quinoa à la place de l'épeautre (même quantité)"],
  [/\borge\b/, "Quinoa à la place de l'orge (même quantité)"],
  [/\bfreekeh\b|\bfregola\b/, 'Quinoa à la même quantité'],
  [/\b(?:feuilles?|pates?) (?:de |a )?(?:brick|filo|phyllo)s?\b|\bbricks?\b/, 'Galettes de riz à la place des feuilles de brick'],
  [/\bpains? de mie\b/, 'Pain de mie sans gluten à la place du pain de mie (même quantité)'],
  [/\bpains? (?:a |pour )?(?:burgers?|hamburgers?)\b|\bbuns?\b/, 'Pain à burger sans gluten à la place du pain (même quantité)'],
  [BREAD, 'Pain sans gluten à la place du pain (même quantité)'],
];

// → { role, protein } ; role : cereal, gnocchi, potato, pastry, bread, protein, vegetable ou null
function classifyIngredient(line) {
  // Entre parenthèses et après une virgule : précisions (« (sans gluten pour Sophie) »)
  const text = normalizeFoodName(String(line).replace(/\([^)]*\)/g, ' '));
  const full = normalizeFoodName(line);
  if (OPTIONAL.test(full)) return { role: null };

  if (!NOT_PROTEIN.test(text) || /\boeufs?\b/.test(text)) {
    for (const [protein, regex] of PROTEINS) {
      if (regex.test(text) && !(protein === 'oeufs' && /\b(?:jaunes?|blancs?|lump)\b/.test(text)) && !(protein !== 'oeufs' && NOT_PROTEIN.test(text))) {
        return { role: 'protein', protein };
      }
    }
  }
  if (GNOCCHI.test(text)) return { role: 'gnocchi' };
  if (PASTRY.test(text)) return { role: 'pastry' };
  if (CROZETS.test(text) || (PASTA.test(text) && !CHEESE.test(text) && !/\bpates? (?:de|d) /.test(text)) || RICE_NOODLES.test(text)) return { role: 'cereal' };
  if (BREAD.test(text)) return { role: 'bread' };
  if (OTHER_CEREALS.test(text) && !NOT_CEREAL.test(text) && !/\bpates? /.test(text)) return { role: 'cereal' };
  if (POTATO.test(text)) return { role: 'potato' };
  if (VEGETABLES.test(text) && !NOT_VEGETABLE.test(text)) return { role: 'vegetable' };
  return { role: null };
}

// Dose de référence (g pour 4) d'une source de protéines
function proteinDose(line, protein, { withCereals }) {
  const text = normalizeFoodName(line);
  if (protein === 'oeufs') return DOSES.egg;
  if (protein === 'legumineuses') {
    if (COOKED.test(text)) return withCereals ? DOSES.legumesCooked : DOSES.legumesCookedAlone;
    return withCereals ? DOSES.legumesDry : DOSES.legumesDryAlone;
  }
  if (/^poisson/.test(protein) && SMOKED_OR_CANNED.test(text)) return DOSES.smokedOrCanned;
  if (protein === 'porc' && HAM_SLICES.test(text)) return DOSES.ham;
  return DOSES.meat;
}

// ---------- Réécriture des quantités ----------

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
const QUANTITY = /(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?\s*[½¼¾⅓⅔]|[½¼¾⅓⅔]|\d+(?:[.,]\d+)?)(\s*%)?(\s*(?:kg|g|gr|grammes?|ml|cl|dl|l|litres?)(?![\p{L}]))?/giu;

function parseAmount(token) {
  const text = token.trim();
  const mixed = text.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const fraction = text.match(/^(\d+)\/(\d+)$/);
  if (fraction) return Number(fraction[2]) ? Number(fraction[1]) / Number(fraction[2]) : null;
  const symbol = text.slice(-1);
  if (FRACTIONS[symbol]) return (Number(text.slice(0, -1).trim().replace(',', '.')) || 0) + FRACTIONS[symbol];
  return Number(text.replace(',', '.'));
}

const roundTo = (value, step) => Math.round(value / step) * step;

function roundAmount(value, unit) {
  const small = /^(?:g|gr|grammes?|ml)$/i.test(unit);
  if (small) return value >= 100 ? roundTo(value, 10) : (value >= 20 ? roundTo(value, 5) : Math.max(1, Math.round(value)));
  if (/^cl$/i.test(unit)) return value >= 10 ? Math.round(value) : Math.max(0.5, roundTo(value, 0.5));
  if (unit) return Math.max(0.05, roundTo(value, 0.05));
  if (value >= 4) return Math.round(value);
  return value < 0.4 ? 0.25 : Math.max(0.5, roundTo(value, 0.5));
}

function formatAmount(value) {
  if (value === 0.5) return '½';
  if (value === 0.25) return '¼';
  return String(Math.round(value * 100) / 100).replace('.', ',');
}

// « 2 oignons (200 g) » × 2 → « 4 oignons (400 g) » ; les pourcentages ne changent pas
function scaleLine(line, factor) {
  if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 0.01) return line;
  return line.replace(QUANTITY, (match, amount, percent, unit) => {
    const value = parseAmount(amount);
    if (percent || value === null || !Number.isFinite(value)) return match;
    return `${formatAmount(roundAmount(value * factor, (unit || '').trim()))}${unit || ''}`;
  });
}

// Quantité et unité en tête de ligne, à remplacer par des grammes
const LEADING_QUANTITY = /^(?:environ\s+)?(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?\s*[½¼¾⅓⅔]?|[½¼¾⅓⅔]|une?|deux|trois|quatre)(?:\s*(?:à|-|ou)\s*\d+(?:[.,]\d+)?)?\s*(?:(?:kg|g|gr|grammes?|ml|cl|dl|l|litres?|verres?|tasses?|paquets?|bo[iî]tes?|bocal|bocaux|sachets?|barquettes?|conserves?|cups?|oz|lbs?|livres?|c(?:uill?[eè]res?)?\.?\s*(?:[àa]\.?\s*)?(?:s(?:oupe)?|c(?:af[ée])?)?\.?)(?![\p{L}])\.?\s*)?(?:de\s+|d['’]\s*)?/iu;

function withGrams(line, grams) {
  // Les anciens poids entre parenthèses ne correspondent plus
  const rest = line.replace(LEADING_QUANTITY, '').replace(/\s*\([^)]*\d+\s*(?:kg|g|gr|ml|cl)\b[^)]*\)/gi, '').trim() || line;
  const name = rest.charAt(0).toLowerCase() + rest.slice(1);
  const elided = /^[aeiouyéèêâîôûœh]/i.test(name) && !/^(?:haricot|hareng|homard|haddock|huit)/i.test(name);
  return `${Math.round(grams)} g ${elided ? "d'" : 'de '}${name}`;
}

const insertBeforeDetails = (line, addition) => {
  const cut = line.search(/\s*(?:,(?!\d)|\()/);
  return cut > 0 ? `${line.slice(0, cut)} ${addition}${line.slice(cut)}` : `${line} ${addition}`;
};

// ---------- Règles du foyer : ingrédients exclus et sans gluten ----------

// → { line: null si retiré, change: ce qui a été fait, stepWord: mot à chercher dans les étapes }
function adaptLine(line) {
  const text = normalizeFoodName(line);

  if (CORIANDER.test(text)) {
    const other = line.replace(/\s*(?:\bou\b|\/|\bet\b|,)\s*(?:de\s+(?:la\s+)?)?coriandre(?:\s+(?:fra[iî]che|moulue|hach[ée]e|cisel[ée]e))*/i, '')
      .replace(/coriandre(?:\s+fra[iî]che)?\s*(?:\bou\b|\/)\s*/i, '');
    if (other !== line && !CORIANDER.test(normalizeFoodName(other))) return { line: other.trim(), change: 'Coriandre retirée', stepWord: 'coriandre' };
    return { line: null, change: `Retiré : ${line}`, stepWord: 'coriandre' };
  }
  if (ALCOHOL.test(text) && !NOT_ALCOHOL.test(text)) {
    return { line: null, change: `Retiré (alcool) : ${line}`, stepWord: text.match(ALCOHOL)[0] };
  }

  // « Huile d'olive », « 1 filet d'huile », « Beurre » : sans quantité, rien ne peut être calculé
  const oil = line.match(/^(?:(?:1|un|une|un peu|du|de l['’])\s*)?(?:(?:petit\s+)?filet\s+d['’]\s*)?(huile\b[^,;/]*)$/i);
  if (oil && !/\d/.test(oil[1]) && !/\bfriture\b/.test(text)) {
    return { line: `1 c. à soupe d'${oil[1].charAt(0).toLowerCase()}${oil[1].slice(1)}`, change: `Quantité proposée : 1 c. à soupe pour « ${line} »`, noScale: true };
  }
  if (/^(?:un peu de |du )?beurre(?: doux| demi-sel)?$/i.test(line)) {
    return { line: `10 g de ${line.replace(/^(?:un peu de |du )/i, '').toLowerCase()}`, change: `Quantité proposée : 10 g pour « ${line} »`, noScale: true };
  }

  let result = line;
  const changes = [];
  if (SOY_SAUCE.test(text)) {
    result = result.replace(/\b(?:de\s+(?:la\s+)?)?sauces?\s+(?:de\s+)?so[jy]a(?:\s+(?:sucr[ée]e?|sal[ée]e?|claire|fonc[ée]e|japonaise|all[ée]g[ée]e))?|\b(?:de\s+)?shoyu\b/i, (match) => (/^de\s/i.test(match) ? 'de tamari' : 'tamari'));
    changes.push('Sauce soja remplacée par du tamari');
    return { line: result, change: changes[0], stepWord: 'sauce soja' };
  }
  if (!GLUTEN_FREE.test(text) && !CROZETS.test(text) && !RICE_NOODLES.test(text)) {
    const { role } = classifyIngredient(line);
    if (role === 'gnocchi' || role === 'pastry' || (role === 'cereal' && PASTA.test(text)) || FLOUR.test(text) || BREADCRUMBS.test(text) || STOCK.test(text)) {
      result = insertBeforeDetails(result.replace(/(farine)\s+(?:compl[eè]te\s+)?de\s+(?:bl[ée]|froment)(?![\p{L}])/iu, '$1'), 'sans gluten');
      changes.push(`Sans gluten : ${line}`);
    }
  }
  if (LEMON.test(text) && !OPTIONAL.test(text) && !STOCK.test(text)) {
    result = `${result} (facultatif)`;
    changes.push('Citron marqué facultatif');
  }
  return { line: result, change: changes.join(' ; ') || null };
}

// ---------- Type de plat, protéine, gluten ----------

// lines : [{ text, grams }] pour 4 portions
function assessMeal(lines, servings = HOUSEHOLD_SERVINGS) {
  const scale = HOUSEHOLD_SERVINGS / (servings || HOUSEHOLD_SERVINGS);
  const items = lines.map(({ text, grams }) => ({ text, grams: (grams ?? 0) * scale, ...classifyIngredient(text) }));
  const total = (role) => items.filter((item) => item.role === role).reduce((sum, item) => sum + item.grams, 0);

  const cereal = total('cereal');
  const shares = {
    feculent: cereal / DOSES.cereal + total('gnocchi') / DOSES.gnocchi + total('potato') / DOSES.potato + total('bread') / 200
      + (items.some((item) => item.role === 'pastry') ? 1 : 0),
    proteine: 0,
    legumes: total('vegetable') / DOSES.vegetables,
  };
  const withCereals = shares.feculent >= 0.6;
  const byProtein = {};
  for (const item of items.filter((candidate) => candidate.role === 'protein')) {
    // Pois chiches pour Sophie seule : la moitié du plat, les œufs font l'autre moitié
    const dose = CHICKPEAS.test(normalizeFoodName(item.text)) && /sophie/i.test(item.text)
      ? DOSES.chickpeasForSophie * 2
      : proteinDose(item.text, item.protein, { withCereals });
    byProtein[item.protein] = (byProtein[item.protein] || 0) + item.grams / dose;
  }
  shares.proteine = Object.values(byProtein).reduce((sum, share) => sum + share, 0);
  // Les légumineuses à dose pleine apportent aussi les glucides
  if ((byProtein.legumineuses || 0) >= REACHED && !withCereals) shares.feculent = 1;
  // Avec des légumineuses, 45 g de céréales par personne suffisent
  else if (byProtein.legumineuses >= 0.4 && cereal >= DOSES.cerealWithLegumes * REACHED) shares.feculent = 1;

  const completeWith = ['proteine', 'feculent', 'legumes'].filter((key) => shares[key] < REACHED);
  const [main] = Object.entries(byProtein).sort((a, b) => b[1] - a[1])[0] || [null];
  return {
    dishType: completeWith.length ? 'accompagnement' : 'plat-complet',
    completeWith,
    proteinCategory: completeWith.includes('proteine') ? null
      : (/sophie/i.test(lines.find((line) => CHICKPEAS.test(normalizeFoodName(line.text)))?.text || '') ? 'legumineuses' : main),
    shares,
  };
}

function assessGluten(lines) {
  for (const line of lines) {
    const text = normalizeFoodName(line);
    if (CROZETS.test(text)) return { containsGluten: true, glutenFreeVariant: 'Aucune : Sophie mange les crozets' };
    // « pain (sans gluten pour Sophie) » : la recette elle-même contient du gluten
    if (GLUTEN_FREE.test(text) && !/\bsans gluten pour\b/.test(text)) continue;
    if (/\b(?:ail|fromage|oignon)\b/.test(text)) continue;
    if (NOT_CEREAL.test(text) && !FLOUR.test(text)) continue;
    const variant = GLUTEN_VARIANTS.find(([regex]) => regex.test(text) && !/\bsarrasin\b|\bble noir\b/.test(text));
    if (variant) return { containsGluten: true, glutenFreeVariant: variant[1] };
    if (FLOUR.test(text) || BREADCRUMBS.test(text) || PASTRY.test(text) || (PASTA.test(text) && classifyIngredient(line).role === 'cereal' && !RICE_NOODLES.test(text))) {
      return { containsGluten: true, glutenFreeVariant: null };
    }
  }
  return { containsGluten: false, glutenFreeVariant: null };
}

// ---------- Doses du foyer ----------

// items : [{ text, grams }], déjà ramenés à 4 portions. Renvoie les lignes et ce qui a changé.
function applyDoses(items) {
  const changes = [];
  const classified = items.map((item) => ({ ...item, ...classifyIngredient(item.text) }));
  const note = (before, after) => { if (before !== after) changes.push(`Dose : ${before} → ${after}`); };
  const setGroup = (group, target) => {
    const total = group.reduce((sum, item) => sum + (item.grams || 0), 0);
    // Une seule ligne sans quantité : elle prend toute la dose
    if (!total && group.length !== 1) return;
    for (const item of group) {
      const grams = total ? roundTo((target * (item.grams || 0)) / total, 10) : target;
      if (!grams || Math.abs(grams - (item.grams || 0)) < 5) continue;
      const next = withGrams(item.text, grams);
      note(item.text, next);
      item.text = next;
      item.grams = grams;
    }
  };

  const legumes = classified.filter((item) => item.protein === 'legumineuses');
  const chickpeas = legumes.filter((item) => CHICKPEAS.test(normalizeFoodName(item.text)));
  const cereals = classified.filter((item) => item.role === 'cereal');
  const cerealTotal = cereals.reduce((sum, item) => sum + (item.grams || 0), 0);

  // Riz ou pâtes en garniture (« 2 c. à soupe de semoule ») : pas une portion, on n'y touche pas
  if (cereals.length && (!cerealTotal || cerealTotal >= DOSES.cereal * 0.4)) {
    setGroup(cereals, legumes.length ? DOSES.cerealWithLegumes : DOSES.cereal);
  }
  const gnocchi = classified.filter((item) => item.role === 'gnocchi');
  if (gnocchi.length) setGroup(gnocchi, DOSES.gnocchi);
  const potatoes = classified.filter((item) => item.role === 'potato');
  const potatoTotal = potatoes.reduce((sum, item) => sum + (item.grams || 0), 0);
  const hasOtherStarch = cereals.length || gnocchi.length || classified.some((item) => item.role === 'pastry' || item.role === 'bread');
  if (!hasOtherStarch && potatoTotal >= DOSES.potato * MIN_SHARE_TO_ADJUST) setGroup(potatoes, DOSES.potato);

  // Protéines : seulement si la recette en contient déjà au moins une demi-dose
  const withCereals = Boolean(hasOtherStarch || potatoTotal >= DOSES.potato * MIN_SHARE_TO_ADJUST);
  const animals = classified.filter((item) => item.role === 'protein' && item.protein !== 'legumineuses' && item.protein !== 'oeufs');
  const doseOf = (item) => proteinDose(item.text, item.protein, { withCereals });
  const share = animals.reduce((sum, item) => sum + (item.grams || 0) / doseOf(item), 0);
  if (share >= MIN_SHARE_TO_ADJUST) {
    for (const item of animals.filter((candidate) => candidate.grams)) {
      let next = item.grams / share;
      if (Math.abs(next - item.grams) < 15) continue;
      const slices = item.protein === 'porc' && /tranches?/i.test(item.text) && HAM_SLICES.test(normalizeFoodName(item.text));
      // Le jambon se compte en tranches : 2 par personne, quel que soit leur poids
      const count = slices && animals.length === 1 ? parseAmount(item.text.match(/^\d+(?=\s*tranches?)/i)?.[0] ?? '') : 0;
      if (count) next = (item.grams * 2 * HOUSEHOLD_SERVINGS) / count;
      const text = slices ? scaleLine(item.text, next / item.grams) : withGrams(item.text, roundTo(next, 10));
      note(item.text, text);
      item.text = text;
      item.grams = next;
    }
  }

  // Pois chiches : la part de Sophie, et des œufs pour Antoine
  if (chickpeas.length && !animals.some((item) => (item.grams || 0) / doseOf(item) >= MIN_SHARE_TO_ADJUST)) {
    const [first, ...others] = chickpeas;
    const text = `${DOSES.chickpeasForSophie} g de pois chiches cuits (Sophie)`;
    note(first.text, text);
    first.text = text;
    first.grams = DOSES.chickpeasForSophie;
    others.forEach((item) => { item.removed = true; });
    if (!classified.some((item) => item.protein === 'oeufs')) {
      const eggs = { text: '4 œufs (Antoine)', grams: 220, role: 'protein', protein: 'oeufs' };
      classified.splice(classified.indexOf(first) + 1, 0, eggs);
      changes.push('Ajouté : 4 œufs (Antoine), à la place des pois chiches');
    }
  } else if (legumes.length > 0) {
    const dose = doseOf(legumes[0]);
    const total = legumes.reduce((sum, item) => sum + (item.grams || 0) / doseOf(item), 0);
    if (total >= MIN_SHARE_TO_ADJUST) setGroup(legumes, legumes.length === 1 ? dose : legumes.reduce((sum, item) => sum + (item.grams || 0), 0) / total);
  }

  // Légumes : on augmente ceux de la recette, sans jamais en ajouter
  const vegetables = classified.filter((item) => item.role === 'vegetable' && item.grams);
  const vegetableTotal = vegetables.reduce((sum, item) => sum + item.grams, 0);
  const factor = DOSES.vegetables / vegetableTotal;
  if (vegetableTotal > 0 && factor > 1.05 && factor <= MAX_VEGETABLE_FACTOR) {
    for (const item of vegetables) {
      const text = scaleLine(item.text, factor);
      note(item.text, text);
      item.text = text;
      item.grams *= factor;
    }
  }

  const kept = classified.filter((item) => !item.removed);
  return { lines: kept.map((item) => item.text), weights: kept.map((item) => item.grams ?? null), changes };
}

// ---------- Proposition complète ----------

const UNWANTED = [
  [/\bchevres?\b|\bchavroux\b|\bcrottins?\b/, 'Cette recette contient du chèvre : vous n’en voulez pas.'],
  [/\btofu\b/, 'Cette recette contient du tofu : vous n’en voulez pas.'],
];

function findWarnings(title, ingredients, steps, removedWords) {
  const text = normalizeFoodName([title, ...ingredients].join(' | '));
  const warnings = UNWANTED.filter(([regex]) => regex.test(text)).map(([, message]) => message);
  // Les étapes ne sont pas réécrites : on signale celles qui citent un ingrédient retiré ou remplacé
  for (const removed of new Set(removedWords)) {
    const numbers = steps.map((step, index) => (normalizeFoodName(step).includes(removed) ? index + 1 : null)).filter(Boolean);
    if (numbers.length) {
      warnings.push(`${numbers.length > 1 ? 'Les étapes' : "L'étape"} ${numbers.join(', ')} ${numbers.length > 1 ? 'citent' : 'cite'} encore « ${removed} », retiré ou remplacé dans les ingrédients : à corriger.`);
    }
  }
  return warnings;
}

// Exclusions et sans gluten, sans toucher aux quantités
function adaptLines(ingredients) {
  const lines = [];
  const changes = [];
  const removedWords = [];
  // Quantités proposées pour le plat entier : elles ne suivent pas le nombre de portions
  const fixedLines = new Set();
  for (const ingredient of ingredients) {
    const { line, change, stepWord, noScale } = adaptLine(ingredient);
    if (noScale) fixedLines.add(line);
    if (change) changes.push(change);
    if (stepWord) removedWords.push(stepWord);
    if (line) lines.push(line);
  }
  return { lines, changes, removedWords, fixedLines };
}

const NO_MEAL_FIELDS = { dishType: null, completeWith: [], proteinCategory: null };

// site : { title, servings, ingredients, steps } lus sur la page
// kind : 'plat' (toutes les règles), 'soupe' (exclusions et sans gluten) ou 'autre' (recette telle quelle)
// getGrams(lines) → grammes de chaque ligne (null si inconnus)
//
// Renvoie la version pour le foyer et, pour un plat, la version aux quantités du site :
// chacune a ses portions, ses ingrédients, son type de plat, sa protéine et son gluten.
async function buildProposal(site, { kind, getGrams }) {
  const season = detectSeason(site.ingredients);
  const checks = { months: season.reason };
  const siteServings = Number.isInteger(site.servings) && site.servings > 0 ? site.servings : null;

  const adapted = kind === 'autre'
    ? { lines: site.ingredients, changes: [], removedWords: [] }
    : adaptLines(site.ingredients);
  const warnings = findWarnings(site.title, adapted.lines, site.steps, adapted.removedWords);
  if (adapted.lines.length) checks.containsGluten = 'Déduit des ingrédients.';

  if (kind !== 'plat' || !adapted.lines.length) {
    return {
      months: season.months,
      household: {
        servings: siteServings,
        ingredients: adapted.lines,
        changes: adapted.changes,
        ...NO_MEAL_FIELDS,
        ...(adapted.lines.length ? assessGluten(adapted.lines) : { containsGluten: null, glutenFreeVariant: null }),
      },
      site: null,
      checks,
      warnings,
    };
  }

  const describe = async (lines, servings, changes) => {
    const grams = await getGrams(lines);
    const { dishType, completeWith, proteinCategory } = assessMeal(lines.map((text, index) => ({ text, grams: grams[index] })), servings);
    return { servings, ingredients: lines, changes, dishType, completeWith, proteinCategory, ...assessGluten(lines) };
  };

  const scaled = adapted.lines.map((line) => (adapted.fixedLines.has(line) ? line : scaleLine(line, HOUSEHOLD_SERVINGS / (siteServings || HOUSEHOLD_SERVINGS))));
  const grams = await getGrams(scaled);
  const dosed = applyDoses(scaled.map((text, index) => ({ text, grams: grams[index] })));
  const scaling = siteServings && siteServings !== HOUSEHOLD_SERVINGS
    ? [`Quantités recalculées de ${siteServings} à ${HOUSEHOLD_SERVINGS} portions`]
    : [];

  if (!siteServings) checks.servings = 'Portions introuvables sur le site : comptées pour 4, à contrôler.';
  checks.dishType = 'Déduit des doses de féculents, protéines et légumes.';
  checks.proteinCategory = 'Déduite de la dose la plus élevée ; vide si la dose n’est pas atteinte.';

  // Sans poids, une viande ou un féculent n'est pas compté dans les doses
  const unknown = dosed.lines.filter((line, index) => dosed.weights[index] === null && classifyIngredient(line).role);
  if (unknown.length) {
    warnings.push(`Quantité inconnue, à écrire en grammes pour que les doses et la nutrition soient justes : ${unknown.join(' ; ')}.`);
  }

  return {
    months: season.months,
    household: await describe(dosed.lines, HOUSEHOLD_SERVINGS, [...scaling, ...adapted.changes, ...dosed.changes]),
    site: await describe(adapted.lines, siteServings, adapted.changes),
    checks,
    warnings,
  };
}

module.exports = {
  buildProposal, classifyIngredient, adaptLine, applyDoses, assessMeal, assessGluten, scaleLine, withGrams, HOUSEHOLD_SERVINGS,
};
