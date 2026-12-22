const { getNonMealKind } = require('./mealCategories');

function pickPrimaryCategory(categories = []) {
  if (!Array.isArray(categories) || categories.length === 0) return null;
  return categories.find((category) => category && !category.is_default) || categories[0] || null;
}

// Minéraux et vitamines : pour les plats seulement (ni desserts, ni apéros, ni boissons, ni soupes)
function keepMicronutrientsForMeals(nutrition, isMeal) {
  if (!nutrition || isMeal) return nutrition ?? null;
  const { micronutrients, ...rest } = nutrition;
  return rest;
}

function mapRecipeWithCategories(recipe, { cookCount } = {}) {
  const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
  const steps = Array.isArray(recipe.steps) ? recipe.steps : [];
  const months = Array.isArray(recipe.months) ? recipe.months : [];
  const categories = (recipe.recipe_categories || [])
    .map((rc) => rc.categories)
    .filter(Boolean);
  const primaryCategory = pickPrimaryCategory(categories);
  const restrictedDetail = ingredients.length === 0 || steps.length === 0;

  return {
    id: recipe.id,
    title: recipe.title,
    imageUrl: recipe.image_url ?? null,
    category: primaryCategory?.name ?? null,
    categories,
    months,
    ingredients,
    steps,
    servings: recipe.servings,
    sourceUrl: recipe.source_url,
    createdAt: recipe.created_at,
    restrictedDetail,
    cookCount: Number.isInteger(cookCount) ? cookCount : 0,
    // Analyse nutritionnelle (src/services/ingredientAnalyzer.js) ; vides tant
    // que la recette n'a pas été analysée
    nutrition: keepMicronutrientsForMeals(recipe.nutrition, categories.length > 0 && !categories.some(getNonMealKind)),
    dietTags: Array.isArray(recipe.diet_tags) ? recipe.diet_tags : [],
    mainProtein: recipe.main_protein ?? null,
    verified: Boolean(recipe.verified_at),
    verifiedAt: recipe.verified_at ?? null,
    dishType: recipe.dish_type ?? null,
    completeWith: Array.isArray(recipe.complete_with) ? recipe.complete_with : [],
    // Choisis à la main, contrairement à mainProtein et dietTags
    proteinCategory: recipe.protein_category ?? null,
    containsGluten: recipe.contains_gluten ?? null,
    glutenFreeVariant: recipe.gluten_free_variant ?? null,
  };
}

module.exports = { mapRecipeWithCategories, keepMicronutrientsForMeals, pickPrimaryCategory };
