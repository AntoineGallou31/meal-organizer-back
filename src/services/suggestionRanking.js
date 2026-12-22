// Classement des suggestions, sans acces a la base (voir recipeRecommendation.js).
// Verifie par `npm run check:suggestions`.

const FRESHNESS_CAP_DAYS = 30; // au-dela, un plat deja fait peut revenir sans retenue
const COOK_COUNT_CAP = 3; // au-dela, un plat n'est pas considere comme plus aime
const NEW_PER_LIKED = 2; // pour un plat deja fait, deux plats jamais faits
const CATEGORY_WINDOW = 3; // categories des derniers plats retenus a ne pas repeter
const SHORT_SEASON_MONTHS = 8; // saison courte : plat typique du mois

const WEIGHTS = {
  season: 1,
  shuffle: 0.5, // plus petit que `season` : le tirage ne depasse pas un plat typique du mois
  // Plats deja faits, peu nombreux : un tirage plus fort, sinon le meme reste en tete.
  // `freshness` le domine quand un plat vient d'etre fait.
  likedShuffle: 0.9,
  freshness: 1.5,
  popularity: 0.4,
  recentCategory: 0.3, // categorie deja mangee ces derniers repas
  repeatedCategory: 0.8, // categorie d'un des plats juste avant dans la liste
};

// 1 pour une saison courte, 0 pour un plat valable toute l'annee
function getSeasonScore(months) {
  const count = new Set(months || []).size;
  return Math.max(0, Math.min(1, (12 - count) / (12 - SHORT_SEASON_MONTHS)));
}

// Nombre stable entre 0 et 1 (FNV-1a) : meme ordre pour une meme date, donc une
// pagination sans doublon, et un autre ordre le lendemain.
function getShuffleScore(seed) {
  let hash = 0x811c9dc5;
  for (const char of String(seed)) {
    hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0xffffffff;
}

function getBaseScore(candidate, { referenceDate, recentCategoryIds }) {
  const isRecentCategory = candidate.categoryIds.some((id) => recentCategoryIds.has(id));
  const shuffleWeight = candidate.cookCount ? WEIGHTS.likedShuffle : WEIGHTS.shuffle;
  const score =
    WEIGHTS.season * getSeasonScore(candidate.months) +
    shuffleWeight * getShuffleScore(`${referenceDate}:${candidate.id}`) -
    (isRecentCategory ? WEIGHTS.recentCategory : 0);
  if (!candidate.cookCount) return score;

  const freshness = Math.max(0, Math.min(candidate.daysSinceCooked, FRESHNESS_CAP_DAYS)) / FRESHNESS_CAP_DAYS;
  const popularity = Math.min(candidate.cookCount, COOK_COUNT_CAP) / COOK_COUNT_CAP;
  return score + WEIGHTS.freshness * freshness + WEIGHTS.popularity * popularity;
}

function takeBest(pool, lastPicks) {
  const usedCategories = new Set(lastPicks.flatMap((pick) => pick.categoryIds));
  let bestIndex = 0;
  let bestScore = -Infinity;
  pool.forEach((candidate, index) => {
    const repeated = candidate.categoryIds.some((id) => usedCategories.has(id));
    const score = candidate.score - (repeated ? WEIGHTS.repeatedCategory : 0);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });
  return pool.splice(bestIndex, 1)[0];
}

// Un plat deja fait, puis deux jamais faits, et ainsi de suite tant qu'il en reste des deux
function rankGroup(candidates, context) {
  const scored = candidates.map((candidate) => ({ ...candidate, score: getBaseScore(candidate, context) }));
  const liked = scored.filter((candidate) => candidate.cookCount > 0);
  const neverCooked = scored.filter((candidate) => !candidate.cookCount);
  const ordered = [];

  while (liked.length || neverCooked.length) {
    const wantsLiked = ordered.length % (NEW_PER_LIKED + 1) === 0;
    const pool = (wantsLiked && liked.length) || !neverCooked.length ? liked : neverCooked;
    ordered.push(takeBest(pool, ordered.slice(-CATEGORY_WINDOW)));
  }
  return ordered;
}

// candidates : { id, months, categoryIds, cookCount, daysSinceCooked, isCompleteDish }
// Les plats complets passent tous avant les accompagnements, les soupes et les plats sans type.
function rankSuggestions(candidates, context) {
  return [
    ...rankGroup(candidates.filter((candidate) => candidate.isCompleteDish), context),
    ...rankGroup(candidates.filter((candidate) => !candidate.isCompleteDish), context),
  ];
}

module.exports = { rankSuggestions, getSeasonScore, getShuffleScore };
