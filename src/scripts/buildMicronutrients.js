// Extrait de la table Ciqual (Anses) les minéraux et vitamines affichés dans l'app.
//
// Usage : node src/scripts/buildMicronutrients.js [--dir <dossier>]
//   --dir   dossier des fichiers XML Ciqual (défaut : data/ciqual, sinon data)
//
// Écrit src/scripts/data/micronutrients.json :
//   { "columns": ["iron_mg", ...], "foods": { "<code Ciqual>": [valeurs pour 100 g] } }
// null = valeur inconnue dans Ciqual, à ne pas compter comme zéro. Avant d'en arriver là :
//   - EQUIVALENTS : on prend la valeur d'un aliment très proche ;
//   - isKnownZero : on écrit 0 quand l'aliment n'en contient pas par nature.
const fs = require('fs');
const path = require('path');
const { findCiqualDir, findFile, readRows, parseCiqualValue } = require('./importCiqual');

const OUTPUT = path.join(__dirname, 'data', 'micronutrients.json');

// Codes Ciqual, par ordre de préférence
const CONSTITUENTS = {
  iron_mg: ['10260'],
  magnesium_mg: ['10120'],
  calcium_mg: ['10200'],
  potassium_mg: ['10190'],
  zinc_mg: ['10300'],
  vitamin_b9_ug: ['56702', '56700'], // équivalents folates alimentaires, sinon folates totaux
  vitamin_b12_ug: ['56600'],
  vitamin_c_mg: ['55100'],
  vitamin_d_ug: ['52100'],
};

// Aliment sans données → aliments proches, par ordre de préférence.
// factor : grammes de l'aliment proche pour 1 g de l'aliment (pâtes crues → pâtes cuites).
const EQUIVALENTS = {
  9874: { codes: ['9824'], factor: 2.4 }, // pâtes sans gluten crues → cuites
  26264: { codes: ['25510'] }, // gnocchi à cuire → cuits
  9119: { codes: ['9100'] }, // riz thaï ou basmati cru → riz blanc cru
  23424: { codes: ['23420', '23416'] }, // pâte feuilletée pur beurre
  23414: { codes: ['23416'] }, // pâte brisée pur beurre crue → cuite
  20260: { codes: ['20170'] }, // coulis de tomate → purée de tomate
  28910: { codes: ['28900'] }, // jambon cuit choix → supérieur
  28844: { codes: ['28800'] }, // jambon de Parme → jambon cru
  28845: { codes: ['28800'] }, // jambon Serrano → jambon cru
  28850: { codes: ['28800'] }, // coppa → jambon cru
  30315: { codes: ['30317', '30316'] }, // chorizo
  10038: { codes: ['10021'] }, // crevette surgelée crue → crevette crue
  6536: { codes: ['6535', '6560'] }, // veau haché 15 % → 20 %, puis épaule
  20272: { codes: ['25604', '20031'] }, // mesclun → salade verte
  20123: { codes: ['20031'] }, // batavia → laitue
  20288: { codes: ['20031'] }, // sucrine → laitue
  20238: { codes: ['20034'] }, // oignon rouge → oignon
  20239: { codes: ['20034'] }, // oignon jaune → oignon
  19436: { codes: ['19431'] }, // crème légère fluide → épaisse
  15046: { codes: ['15026'] }, // noix de pécan salées → sans sel
  12767: { codes: ['12736'] }, // gouda au cumin → gouda
  11210: { codes: ['11179'] }, // pesto rosso → pesto
  25948: { codes: ['25947'] }, // bouillon de légumes reconstitué → bouillon de volaille
};

// Aliments qui n'en contiennent pas, ou seulement des traces
const KNOWN_ZERO = {
  vitamin_c_mg: ['12066', '12110', '12072', '12105'], // feta, comté, burrata, beaufort
  vitamin_d_ug: ['9874', '9900', '25947', '25948'], // pâtes et vermicelles de riz, bouillons
};

const PLANT_GROUP = '02'; // fruits, légumes, légumineuses et oléagineux
const MUSHROOM = /champignon|cèpe|girolle|morille|pleurote|shiitak|truffe/i;

// La vitamine B12 n'existe pas dans les végétaux, et la vitamine D seulement dans les champignons
function isKnownZero(column, code, food) {
  if (KNOWN_ZERO[column]?.includes(code)) return true;
  if (food?.group !== PLANT_GROUP) return false;
  return column === 'vitamin_b12_ug' || (column === 'vitamin_d_ug' && !MUSHROOM.test(food.name));
}

const round = (value) => Number(value.toPrecision(6));

function main() {
  const dirIndex = process.argv.indexOf('--dir');
  const dir = findCiqualDir(dirIndex >= 0 ? process.argv[dirIndex + 1] : null);
  const columns = Object.keys(CONSTITUENTS);
  const wanted = new Set(Object.values(CONSTITUENTS).flat());

  const foods = new Map();
  for (const row of readRows(findFile(dir, 'alim'), 'ALIM')) {
    foods.set(row.alim_code, { name: row.alim_nom_fr, group: row.alim_grp_code, contents: {} });
  }
  for (const row of readRows(findFile(dir, 'compo'), 'COMPO')) {
    if (wanted.has(row.const_code) && foods.has(row.alim_code)) {
      foods.get(row.alim_code).contents[row.const_code] = parseCiqualValue(row.teneur);
    }
  }

  const read = (code, column) => CONSTITUENTS[column]
    .map((constituent) => foods.get(code)?.contents[constituent])
    .find((value) => value !== null && value !== undefined) ?? null;

  function getValue(code, column) {
    const own = read(code, column);
    if (own !== null) return own;
    const { codes = [], factor = 1 } = EQUIVALENTS[code] ?? {};
    const close = codes.map((other) => read(other, column)).find((value) => value !== null);
    if (close !== undefined) return round(close * factor);
    return isKnownZero(column, code, foods.get(code)) ? 0 : null;
  }

  const rows = [...foods.keys()]
    .sort((a, b) => Number(a) - Number(b))
    .map((code) => [code, columns.map((column) => getValue(code, column))]);
  const lines = rows
    .filter(([, values]) => values.some((value) => value !== null))
    .map(([code, values]) => `    ${JSON.stringify(code)}: ${JSON.stringify(values)}`);
  fs.writeFileSync(OUTPUT, `{\n  "columns": ${JSON.stringify(columns)},\n  "foods": {\n${lines.join(',\n')}\n  }\n}\n`);

  console.log(`${lines.length} aliments écrits dans ${path.relative(process.cwd(), OUTPUT)}`);
  columns.forEach((column, index) => {
    console.log(`  ${column.padEnd(15)} inconnu pour ${rows.filter(([, values]) => values[index] === null).length}`);
  });
}

main();
