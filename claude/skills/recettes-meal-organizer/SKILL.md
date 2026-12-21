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
| `search_recipes` | Chercher par titre, ingrédient, mois, catégorie, temps max ; renvoie des résumés |
| `get_recipe` | Lire une recette complète |
| `list_categories` | Catégories et leur identifiant |
| `import_recipe` | Importer depuis le lien d'un site (comme le bouton d'import de l'app) |
| `create_recipe` | Créer une recette saisie à la main |
| `update_recipe` | Modifier une recette existante |

## Ajouter une recette

1. **Éviter les doublons.** Chercher d'abord avec `search_recipes` (mots du titre). Si une recette proche existe, la montrer et demander s'il faut la modifier plutôt qu'en créer une autre.
2. **Choisir la voie.**
    - Lien d'un site de recettes : `import_recipe`. Un lien Pinterest n'est pas une recette : ouvrir l'épingle et utiliser le lien du site d'origine.
    - Si l'import renvoie des champs manquants : relancer avec `force: true`, puis compléter avec `update_recipe` (depuis la page de la recette ou ce que donne Antoine).
    - Texte, photo ou recette dictée, ou site qui refuse l'import : `create_recipe`, avec `sourceUrl` s'il y a un lien.
3. **Remplir correctement.**
    - `ingredients` : une ligne par ingrédient, quantité et unité en tête (« 200 g de riz basmati », « 2 oignons »). Garder la recette d'origine : les adaptations du foyer (sans gluten, portions) restent dans le planning, pas dans la base.
    - `steps` : une étape par entrée, sans numéro.
    - `servings` : portions de la recette d'origine. `prepTime` : minutes au total.
    - `months` : mois de saison sans accent, première lettre majuscule : Janvier, Fevrier, Mars, Avril, Mai, Juin, Juillet, Aout, Septembre, Octobre, Novembre, Decembre. Les omettre pour qu'ils soient déduits des ingrédients.
    - Catégorie : la laisser détecter, sauf demande ; sinon prendre l'identifiant dans `list_categories`.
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
