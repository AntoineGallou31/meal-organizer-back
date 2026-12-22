---
name: recettes-meal-organizer
description: Ajouter, importer, compléter ou corriger des recettes dans la bibliothèque Meal Organizer d'Antoine et Sophie, directement depuis Claude, via le connecteur « Meal Organizer — recettes ». À utiliser quand Antoine veut enregistrer une recette (lien, photo, texte dicté), modifier une recette existante (ingrédients, portions, saison, catégorie) ou retrouver une recette de la base.
---

# Recettes Meal Organizer

Ce skill modifie la vraie base de l'app Meal Organizer (celle que l'app affiche) grâce au connecteur MCP « Meal Organizer — recettes ». Toujours répondre en français.

Si les outils `search_recipes`, `get_recipe`, `list_categories`, `create_recipe`, `import_recipe` et `update_recipe` ne sont pas disponibles, le dire en une ligne : le connecteur n'est pas activé dans cette conversation. Ne pas passer par un autre moyen (export Drive, Sheet).

## Outils

| Outil | Rôle |
| --- | --- |
| `search_recipes` | Chercher par titre, ingrédient, mois, catégorie ; renvoie des résumés |
| `get_recipe` | Lire une recette complète |
| `list_categories` | Catégories et leur identifiant |
| `import_recipe` | Lire le lien d'un site et proposer une fiche ; n'enregistre rien |
| `search_foods` | Chercher un aliment Ciqual, pour corriger le calcul nutritionnel |
| `create_recipe` | Créer une recette saisie à la main |
| `update_recipe` | Modifier une recette existante |

## Ajouter une recette

1. **Éviter les doublons.** Chercher d'abord avec `search_recipes` (mots du titre). Si une recette proche existe, la montrer et demander s'il faut la modifier plutôt qu'en créer une autre.
2. **Choisir la voie.**
    - Lien d'un site de recettes : `import_recipe`. L'outil lit la page et propose une fiche, **sans rien enregistrer**. Un lien Pinterest dont le site d'origine n'est pas trouvé : ouvrir l'épingle et utiliser le lien du site.
    - Site bloqué (`blocked: true`), texte, photo ou recette dictée : remplir la fiche avec ce que donne Antoine.
3. **Faire vérifier avant tout ajout.** Montrer la fiche complète : titre, portions, ingrédients, étapes, catégorie, saison, et pour un plat le type, ce qu'il faut ajouter et la protéine, plus le gluten et la variante pour Sophie. Dire ce qui a été changé (`changes`), déduit (`checks`), ce qui manque (`missingFields`) et les avertissements (`warnings`). Attendre un accord explicite, puis `create_recipe` avec `verified: true` et `sourceUrl`. Ne jamais ajouter une recette sans cet accord.
    - `ingredients` : une ligne par ingrédient, quantité et unité en tête (« 200 g de riz basmati », « 2 oignons »). Pour un plat, la proposition `household` est la version du foyer pour 4 portions ; `site` garde les quantités du site, si Antoine les préfère.
    - `steps` : une étape par entrée, sans numéro, comme sur le site. Corriger seulement celles qui citent un ingrédient retiré, avec l'accord d'Antoine.
    - Obligatoires : titre, portions, ingrédients, étapes, catégorie, et pour un plat le type, le gluten, et la protéine d'un plat complet. Pas de type ni de protéine pour les desserts, soupes et apéritifs.
    - `months` : mois de saison avec les accents, première lettre majuscule : Janvier, Février, Mars, Avril, Mai, Juin, Juillet, Août, Septembre, Octobre, Novembre, Décembre.
    - Nutrition : chaque ingrédient compté doit avoir un aliment et un poids, sinon l'ajout est refusé. Pour les lignes de `nutritionToCheck`, écrire les grammes dans le texte (« 3 coings (~600 g) » si le poids est estimé), ou envoyer `ingredientCorrections`. Ne jamais inventer un poids sans dire qu'il est estimé. Montrer les alertes (`alerts`).
    - Catégorie : identifiant pris dans `list_categories`.
4. **Confirmer.** Après la création, donner en une ou deux lignes le titre, la catégorie retenue, les portions et les mois.

## Modifier une recette

1. Trouver la recette (`search_recipes`), puis la lire en entier (`get_recipe`).
2. Une liste envoyée (`ingredients`, `steps`, `months`, `categoryIds`) **remplace toute l'ancienne** : repartir de la liste actuelle et n'y changer que ce qui est demandé.
3. Avant d'écrire, montrer le changement (avant → après) et attendre l'accord d'Antoine, sauf s'il a déjà dit précisément quoi changer.
4. Après `update_recipe`, confirmer en une ligne ce qui a changé.

Il n'y a pas d'outil de suppression : pour supprimer une recette, Antoine passe par l'app.

## Erreurs

- « déjà dans la bibliothèque » : donner l'identifiant de la recette existante et proposer de la modifier.
- 403 « démo publique » : le connecteur pointe sur la démo, qui est en lecture seule.
- 401 « Jeton MCP invalide » : le lien du connecteur est faux ou le jeton a changé ; Antoine doit mettre à jour le connecteur.
