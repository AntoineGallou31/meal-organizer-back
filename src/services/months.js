// Mois de saison, tels qu'ils sont écrits dans recipes.months et affichés par l'app
const MONTHS = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

const monthKey = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .trim();

const MONTH_BY_KEY = new Map(MONTHS.map((month) => [monthKey(month), month]));

// « Aout », « aout », « Août » -> « Août » ; une valeur inconnue est rendue telle quelle
const normalizeMonth = (value) => MONTH_BY_KEY.get(monthKey(value)) ?? String(value || '').trim();

const normalizeMonths = (values) => [...new Set((values || []).map(normalizeMonth).filter(Boolean))];

module.exports = { MONTHS, normalizeMonth, normalizeMonths };
