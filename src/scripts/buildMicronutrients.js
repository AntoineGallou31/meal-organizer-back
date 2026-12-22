// Extrait de la table Ciqual (Anses) les minéraux et vitamines affichés dans l'app.
//
// Usage : node src/scripts/buildMicronutrients.js [--dir <dossier>]
//   --dir   dossier des fichiers XML Ciqual (défaut : data/ciqual, sinon data)
//
// Écrit src/scripts/data/micronutrients.json :
//   { "columns": ["iron_mg", ...], "foods": { "<code Ciqual>": [valeurs pour 100 g] } }
// null = valeur inconnue dans Ciqual, à ne pas compter comme zéro.
const fs = require('fs');
const path = require('path');
const { findCiqualDir, findFile, readRows, parseCiqualValue } = require('./importCiqual');

const OUTPUT = path.join(__dirname, 'data', 'micronutrients.json');

const CONSTITUENTS = {
  iron_mg: '10260',
  magnesium_mg: '10120',
  calcium_mg: '10200',
  potassium_mg: '10190',
  zinc_mg: '10300',
  vitamin_b9_ug: '56700',
  vitamin_b12_ug: '56600',
  vitamin_c_mg: '55100',
  vitamin_d_ug: '52100',
};

function main() {
  const dirIndex = process.argv.indexOf('--dir');
  const dir = findCiqualDir(dirIndex >= 0 ? process.argv[dirIndex + 1] : null);
  const columns = Object.keys(CONSTITUENTS);
  const indexByCode = new Map(Object.values(CONSTITUENTS).map((code, index) => [code, index]));

  const foods = new Map();
  for (const row of readRows(findFile(dir, 'compo'), 'COMPO')) {
    const index = indexByCode.get(row.const_code);
    if (index === undefined) continue;
    if (!foods.has(row.alim_code)) foods.set(row.alim_code, columns.map(() => null));
    foods.get(row.alim_code)[index] = parseCiqualValue(row.teneur);
  }

  const lines = [...foods]
    .filter(([, values]) => values.some((value) => value !== null))
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([code, values]) => `    ${JSON.stringify(code)}: ${JSON.stringify(values)}`);
  fs.writeFileSync(OUTPUT, `{\n  "columns": ${JSON.stringify(columns)},\n  "foods": {\n${lines.join(',\n')}\n  }\n}\n`);

  console.log(`${lines.length} aliments écrits dans ${path.relative(process.cwd(), OUTPUT)}`);
  columns.forEach((column, index) => {
    const missing = [...foods.values()].filter((values) => values[index] === null).length;
    console.log(`  ${column.padEnd(15)} inconnu pour ${missing}`);
  });
}

main();
