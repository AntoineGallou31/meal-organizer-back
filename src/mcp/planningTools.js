// Outils MCP du planning des repas. Comme ceux des recettes, ils appellent l'API REST.
const { z } = require('zod');
const { getParisToday, toIsoWeek } = require('../services/recipeRecommendation');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 62;
const MAX_ITEMS = 40;

const uuidSchema = z.string().uuid();
const dateSchema = z.iso.date();
const slotSchema = z.enum(['lunch', 'dinner']);
const noteSchema = z.string().trim().min(1);

const addDays = (date, count) => new Date(Date.parse(date) + count * DAY_MS).toISOString().slice(0, 10);

// toIsoWeek lit les composantes locales de la date
const weekOf = (date) => {
  const [year, month, day] = date.split('-').map(Number);
  return toIsoWeek(new Date(year, month - 1, day));
};

const compactItem = ({ id, type, recipeId, recipe, note }) => (type === 'recipe'
  ? { id, type, recipeId, title: recipe?.title ?? null }
  : { id, type, note });

const compactDay = ({ date, dayName, lunchItems, dinnerItems }) => ({
  date,
  dayName,
  lunch: lunchItems.map(compactItem),
  dinner: dinnerItems.map(compactItem),
});

const isSameContent = (existing, item) => (item.recipeId
  ? existing.recipeId === item.recipeId
  : existing.type === 'note' && existing.note === item.note);

// call(method, path, body) lève une erreur si l'API refuse ; safe la transforme en réponse d'outil
function registerPlanningTools(server, { call, safe, toolResult, toolError }) {
  // Jours demandés, dans l'ordre, lus par semaine ISO comme dans l'app
  async function readDays(dates) {
    const wanted = new Set(dates);
    const weeks = [...new Set(dates.map(weekOf))];
    const schedules = await Promise.all(weeks.map((week) => call('GET', `/api/meal-plan?week=${week}`)));
    return schedules.flat()
      .filter((day) => wanted.has(day.date))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(compactDay);
  }

  server.registerTool('get_meal_plan', {
    title: 'Lire le planning',
    description: 'Renvoie le planning des repas jour par jour : midi (lunch) et soir (dinner), avec les recettes et les notes de chaque repas et leur identifiant. Sans dates : les 7 prochains jours à partir d\'aujourd\'hui. Une liste vide veut dire que rien n\'est prévu.',
    inputSchema: {
      from: dateSchema.optional().describe('Premier jour, AAAA-MM-JJ (aujourd\'hui par défaut).'),
      to: dateSchema.optional().describe('Dernier jour inclus, AAAA-MM-JJ (6 jours après le premier par défaut).'),
    },
    annotations: { readOnlyHint: true },
  }, safe(async ({ from = getParisToday(), to = addDays(from, 6) }) => {
    const count = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
    if (count < 1) return toolError('La date de fin est avant la date de début.');
    if (count > MAX_RANGE_DAYS) return toolError(`Période trop longue : ${MAX_RANGE_DAYS} jours au plus.`);
    return toolResult(await readDays(Array.from({ length: count }, (_, i) => addDays(from, i))));
  }));

  server.registerTool('add_to_meal_plan', {
    title: 'Ajouter au planning',
    description: 'Ajoute un ou plusieurs éléments au planning, à la suite de ce que le repas contient déjà : rien n\'est remplacé. Un repas peut avoir plusieurs éléments, par exemple une recette et une note pour l\'accompagnement. Lire d\'abord la période avec get_meal_plan, montrer les ajouts à Antoine et attendre son accord, sauf s\'il a dit précisément quoi ajouter. Un élément déjà présent dans le même repas n\'est pas ajouté deux fois.',
    inputSchema: {
      items: z.array(z.object({
        date: dateSchema.describe('Jour du repas, AAAA-MM-JJ.'),
        slot: slotSchema.describe('lunch : midi ; dinner : soir.'),
        recipeId: uuidSchema.optional().describe('Recette de l\'app (voir search_recipes).'),
        note: noteSchema.optional().describe('Texte libre pour un repas sans recette : « Steak haché, riz », « Restes de gratin », « Dehors ».'),
      }).refine((item) => (item.recipeId === undefined) !== (item.note === undefined), {
        message: 'Donner recipeId ou note, un seul des deux. Pour les deux, faire deux éléments.',
      })).min(1).max(MAX_ITEMS).describe('Un élément par recette ou par note.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, safe(async ({ items }) => {
    const dates = [...new Set(items.map((item) => item.date))];
    const slots = new Map();
    for (const day of await readDays(dates)) {
      slots.set(`${day.date} lunch`, [...day.lunch]);
      slots.set(`${day.date} dinner`, [...day.dinner]);
    }

    let added = 0;
    const alreadyPlanned = [];
    const failed = [];
    // Un par un : la date de création donne l'ordre dans le repas
    for (const item of items) {
      const present = slots.get(`${item.date} ${item.slot}`);
      if (present.some((existing) => isSameContent(existing, item))) {
        alreadyPlanned.push(item);
        continue;
      }
      try {
        const created = await call('POST', '/api/meal-plan/items', { ...item, type: item.recipeId ? 'recipe' : 'note' });
        present.push(compactItem(created));
        added += 1;
      } catch (error) {
        failed.push({ ...item, error: error.message });
      }
    }

    const result = { added, alreadyPlanned, failed };
    if (failed.length) return toolError('Certains éléments n\'ont pas été ajoutés.', result);
    return toolResult({ ...result, days: await readDays(dates) });
  }));

  server.registerTool('update_meal_plan_item', {
    title: 'Modifier un élément du planning',
    description: 'Déplace un élément du planning (date, slot) ou change son contenu : recipeId le remplace par une recette, note par un texte. Seuls les champs fournis changent. L\'identifiant vient de get_meal_plan. Pour échanger deux repas, déplacer chaque élément. Montrer le changement à Antoine et attendre son accord, sauf s\'il a dit précisément quoi changer.',
    inputSchema: {
      id: uuidSchema.describe('Identifiant de l\'élément, pas de la recette.'),
      date: dateSchema.optional().describe('Nouveau jour, AAAA-MM-JJ.'),
      slot: slotSchema.optional().describe('lunch : midi ; dinner : soir.'),
      recipeId: uuidSchema.optional(),
      note: noteSchema.optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, safe(async ({ id, date, slot, recipeId, note }) => {
    if (recipeId !== undefined && note !== undefined) return toolError('Donner recipeId ou note, pas les deux.');
    const updates = {};
    if (date !== undefined) updates.date = date;
    if (slot !== undefined) updates.slot = slot;
    // L'élément déplacé se range après ceux qui ont une position
    if (date !== undefined || slot !== undefined) updates.position = null;
    if (recipeId !== undefined) Object.assign(updates, { type: 'recipe', recipeId, note: null });
    if (note !== undefined) Object.assign(updates, { type: 'note', note, recipeId: null });
    if (Object.keys(updates).length === 0) return toolError('Aucun champ à modifier.');

    const item = await call('PUT', `/api/meal-plan/items/${id}`, updates);
    return toolResult({ updated: true, date: item.date, slot: item.slot, ...compactItem(item) });
  }));

  server.registerTool('remove_from_meal_plan', {
    title: 'Retirer du planning',
    description: 'Retire des éléments du planning, définitivement. Les recettes restent dans la bibliothèque. Les identifiants viennent de get_meal_plan. Dire à Antoine ce qui sera retiré et attendre son accord, sauf s\'il a dit précisément quoi retirer.',
    inputSchema: {
      ids: z.array(uuidSchema).min(1).max(MAX_ITEMS).describe('Identifiants des éléments, pas des recettes.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, safe(async ({ ids }) => {
    let removed = 0;
    const failed = [];
    for (const id of new Set(ids)) {
      try {
        await call('DELETE', `/api/meal-plan/items/${id}`);
        removed += 1;
      } catch (error) {
        failed.push({ id, error: error.message });
      }
    }
    if (failed.length) return toolError('Certains éléments n\'ont pas été retirés.', { removed, failed });
    return toolResult({ removed });
  }));
}

module.exports = { registerPlanningTools };
