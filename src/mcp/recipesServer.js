// Serveur MCP "Meal Organizer" : expose la bibliothèque de recettes et le planning
// des repas (planningTools.js) à Claude (app, web, Claude Code). Chaque outil appelle l'API REST existante,
// pour garder exactement les mêmes règles que l'app (catégorisation, saison,
// détection de doublons, scraping).
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { z } = require('zod');
const { MONTHS } = require('../services/months');
const { registerPlanningTools } = require('./planningTools');

// Les écritures sans accent, qu'un client peut avoir gardées en mémoire, sont corrigées par l'API
const monthSchema = z.enum([...MONTHS, 'Fevrier', 'Aout', 'Decembre']);
const uuidSchema = z.string().uuid();
const PROTEIN_CATEGORIES = [
  'viande-rouge', 'volaille', 'porc', 'poisson-gras', 'poisson-blanc', 'fruits-de-mer', 'legumineuses', 'oeufs',
];

const recipeFields = {
  ingredients: z.array(z.string()).describe('Une ligne par ingrédient, quantité et unité comprises (ex. "200 g de riz basmati").'),
  steps: z.array(z.string()).describe('Une entrée par étape, dans l\'ordre.'),
  servings: z.number().int().positive().nullable().describe('Nombre de portions de la recette.'),
  sourceUrl: z.string().url().nullable().describe('Lien vers la recette d\'origine.'),
  imageUrl: z.string().url().nullable().describe('Lien vers une photo du plat.'),
  months: z.array(monthSchema).describe('Mois de saison, avec les accents. Si absent à la création, ils sont déduits des ingrédients.'),
  dishType: z.enum(['plat-complet', 'accompagnement']).nullable().describe('plat-complet : féculent, protéine et légumes aux bonnes doses ; accompagnement : il manque au moins un des trois ; null : non précisé.'),
  completeWith: z.array(z.enum(['proteine', 'feculent', 'legumes'])).describe('Pour un accompagnement seulement : ce qu\'il faut ajouter pour un repas complet.'),
  proteinCategory: z.enum(PROTEIN_CATEGORIES).nullable().describe('Protéine principale, une seule ; oeufs plutôt que produits laitiers, fruits-de-mer pour crevettes, moules, etc. ; null : non précisée. Pour un accompagnement, seulement s\'il apporte déjà la dose de protéines.'),
  containsGluten: z.boolean().nullable().describe('true : contient du gluten ; false : n\'en contient pas (pâtes sans gluten comprises) ; null : non précisé.'),
  glutenFreeVariant: z.string().nullable().describe('Seulement si la recette contient du gluten : ce qu\'il faut remplacer pour une version sans gluten.'),
  ingredientCorrections: z.array(z.object({
    rawText: z.string().describe('Texte exact de la ligne d\'ingrédient.'),
    foodId: uuidSchema.optional().describe('Aliment à utiliser (voir search_foods).'),
    grams: z.number().min(0).optional().describe('Poids total de la ligne, en grammes.'),
    ignored: z.literal(true).optional().describe('Ne pas compter cette ligne.'),
  })).describe('Corrections du calcul nutritionnel : aliment et poids des lignes non reconnues ou sans poids. Les autres lignes ne changent pas.'),
  categoryIds: z.array(uuidSchema).describe('Identifiants de catégories (voir list_categories).'),
};

function toolResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function toolError(message, details) {
  const text = details ? `${message}\n${JSON.stringify(details, null, 2)}` : message;
  return { isError: true, content: [{ type: 'text', text }] };
}

function compactRecipe(recipe) {
  const { similarRecipes, restrictedDetail, ...rest } = recipe;
  return rest;
}

// callApi(method, path, body) -> { status, data }
function createRecipesServer(callApi) {
  const server = new McpServer({ name: 'meal-organizer-recettes', version: '1.0.0' });

  async function call(method, path, body) {
    const { status, data } = await callApi(method, path, body);
    if (status >= 400) {
      const error = new Error((data && data.error) || `Erreur ${status}`);
      error.status = status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function safe(handler) {
    return async (args) => {
      try {
        return await handler(args);
      } catch (error) {
        return toolError(`Échec (${error.status || 'réseau'}) : ${error.message}`, error.data);
      }
    };
  }

  server.registerTool('search_recipes', {
    title: 'Chercher des recettes',
    description: 'Cherche dans la bibliothèque Meal Organizer. Renvoie un résumé (id, titre, catégorie) ; utiliser get_recipe pour le détail. Tous les filtres sont optionnels et se combinent.',
    inputSchema: {
      search: z.string().optional().describe('Texte cherché dans le titre.'),
      ingredient: z.string().optional().describe('Ingrédient contenu dans la recette.'),
      month: monthSchema.optional().describe('Mois de saison.'),
      categoryId: uuidSchema.optional(),
      incomplete: z.boolean().optional().describe('true : seulement les recettes sans ingrédients ou sans étapes.'),
      verified: z.boolean().optional().describe('true : seulement les recettes vérifiées ; false : celles qui restent à vérifier.'),
      proteinCategory: z.enum(PROTEIN_CATEGORIES).optional().describe('Protéine principale choisie à la main.'),
      dishType: z.enum(['plat-complet', 'accompagnement']).optional(),
      gluten: z.boolean().optional().describe('false : seulement les recettes sans gluten ; true : celles qui en contiennent.'),
      sort: z.enum(['newest', 'oldest', 'popular']).optional(),
      page: z.number().int().positive().optional(),
      limit: z.number().int().min(1).max(100).optional().describe('Résultats par page (24 par défaut).'),
    },
    annotations: { readOnlyHint: true },
  }, safe(async (args) => {
    const params = new URLSearchParams({ summary: 'true', includeCookCount: 'true' });
    for (const [key, value] of Object.entries(args)) {
      if (value !== undefined) params.set(key, String(value));
    }
    const data = await call('GET', `/api/recipes?${params}`);
    return toolResult({
      page: data.page,
      hasMore: data.hasMore,
      items: data.items.map(({ id, title, category, cookCount, verified, dishType, completeWith, proteinCategory, containsGluten }) => ({
        id, title, category, cookCount, verified, dishType, completeWith, proteinCategory, containsGluten,
      })),
    });
  }));

  server.registerTool('get_recipe', {
    title: 'Lire une recette',
    description: 'Renvoie une recette complète : ingrédients, étapes, portions, mois, catégories, lien.',
    inputSchema: { id: uuidSchema },
    annotations: { readOnlyHint: true },
  }, safe(async ({ id }) => toolResult(compactRecipe(await call('GET', `/api/recipes/${id}`)))));

  server.registerTool('list_categories', {
    title: 'Lister les catégories',
    description: 'Liste les catégories de recettes avec leur identifiant.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, safe(async () => {
    const data = await call('GET', '/api/categories');
    const list = Array.isArray(data) ? data : (data.items || data.categories || []);
    return toolResult(list.map(({ id, name, recipeCount, recipe_count }) => ({
      id, name, recipeCount: recipeCount ?? recipe_count,
    })));
  }));

  server.registerTool('search_foods', {
    title: 'Chercher un aliment',
    description: 'Cherche un aliment de la table Ciqual (valeurs pour 100 g), pour corriger une ligne avec ingredientCorrections.',
    inputSchema: { search: z.string().min(2) },
    annotations: { readOnlyHint: true },
  }, safe(async ({ search }) => toolResult((await call('GET', `/api/foods?${new URLSearchParams({ search })}`))
    .map(({ id, name, per100g }) => ({ id, name, kcalPer100g: per100g.kcal })))));

  server.registerTool('create_recipe', {
    title: 'Ajouter une recette',
    description: 'Crée une recette saisie à la main. Sans categoryIds, la catégorie est détectée depuis le titre. Pour une recette venant d\'un site, lire d\'abord la page avec import_recipe et attendre l\'accord d\'Antoine. Refusée si un ingrédient n\'a pas d\'aliment reconnu ou pas de poids : préciser les grammes dans le texte, ou utiliser ingredientCorrections.',
    inputSchema: {
      title: z.string().min(1),
      verified: z.boolean().optional().describe('true : seulement si Antoine a contrôlé la fiche et donné son accord.'),
      ...Object.fromEntries(Object.entries(recipeFields).map(([key, schema]) => [key, schema.optional()])),
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  }, safe(async (args) => {
    const recipe = await call('POST', '/api/recipes', { ...args, checkNutrition: true });
    return toolResult({ created: true, ...compactRecipe(recipe) });
  }));

  server.registerTool('import_recipe', {
    title: 'Lire une recette depuis un lien',
    description: 'Lit la page d\'une recette et propose une fiche adaptée au foyer. N\'ENREGISTRE RIEN : montrer la proposition à Antoine (portions, ingrédients, changements, type de plat, protéine, gluten, saison, catégorie, points à vérifier et champs manquants), attendre son accord, puis l\'ajouter avec create_recipe et verified=true. Refuse un lien déjà importé.',
    inputSchema: { url: z.string().url() },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ url }) => {
    const { status, data } = await callApi('POST', '/api/recipes/import/preview', { url });
    if (status === 200) {
      const { ingredientsAnalysis, nonMealCategories, ...preview } = data;
      // Lignes sans aliment ou sans poids (bloquantes), ou dont l'aliment est à confirmer
      preview.nutritionToCheck = ingredientsAnalysis.filter((line) => line.issue)
        .map(({ rawText, foodName, grams, issue }) => ({ rawText, foodName, grams, issue }));
      return toolResult({
        nextStep: 'Rien n\'est enregistré. Montrer cette proposition à Antoine et attendre son accord avant create_recipe (verified=true).',
        ...preview,
      });
    }
    if (data && data.code === 'DUPLICATE_IMPORTED_RECIPE') {
      return toolError('Cette recette est déjà dans la bibliothèque.', data.details || data);
    }
    return toolError(`Lecture impossible (${status}) : ${(data && data.error) || 'erreur inconnue'}`, data && data.details);
  });

  server.registerTool('update_recipe', {
    title: 'Modifier une recette',
    description: 'Met à jour une recette existante. Seuls les champs fournis changent ; une liste (ingredients, steps, months, categoryIds) remplace entièrement l\'ancienne : lire la recette avec get_recipe avant de la modifier.',
    inputSchema: {
      id: uuidSchema,
      title: z.string().min(1).optional(),
      verified: z.boolean().optional().describe('true : marque la recette comme vérifiée, à la date du jour ; false : annule la vérification.'),
      ...Object.fromEntries(Object.entries(recipeFields).map(([key, schema]) => [key, schema.optional()])),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, safe(async ({ id, categoryIds, ...fields }) => {
    if (Object.keys(fields).length === 0 && categoryIds === undefined) {
      return toolError('Aucun champ à modifier.');
    }
    if (fields.ingredientCorrections) {
      // L'API remplace toute la liste : on garde les corrections déjà faites sur les autres lignes
      const { ingredientsAnalysis = [] } = await call('GET', `/api/recipes/${id}`);
      const given = new Set(fields.ingredientCorrections.map((item) => item.rawText.trim()));
      const saved = ingredientsAnalysis
        .filter((line) => line.matchMethod === 'manual' && !given.has(line.rawText))
        .map(({ rawText, status, foodId, grams }) => (status === 'ignored' ? { rawText, ignored: true } : { rawText, foodId, grams }));
      fields.ingredientCorrections = [...fields.ingredientCorrections, ...saved];
    }
    if (Object.keys(fields).length > 0) {
      await call('PUT', `/api/recipes/${id}`, { ...fields, checkNutrition: true });
    }
    if (categoryIds !== undefined) {
      if (categoryIds.length === 0) return toolError('Une recette doit garder au moins une catégorie.');
      await call('POST', `/api/recipes/${id}/categories`, { categoryIds });
    }
    return toolResult({ updated: true, ...compactRecipe(await call('GET', `/api/recipes/${id}`)) });
  }));

  registerPlanningTools(server, { call, safe, toolResult, toolError });

  return server;
}

module.exports = { createRecipesServer, MONTHS };
