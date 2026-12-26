# Connecteur Claude « Meal Organizer »

Le back expose un serveur MCP (transport Streamable HTTP, sans session) qui permet à Claude de chercher, lire, ajouter, importer et modifier les recettes, et de gérer le planning des repas (lire, ajouter, déplacer, modifier, retirer). Les outils passent par l'API REST du même déploiement : mêmes règles que l'app (catégorie et saison détectées, doublons d'import refusés). Il n'y a pas d'outil de suppression de recette.

Code : `src/mcp/recipesServer.js` (outils des recettes), `src/mcp/planningTools.js` (outils du planning) et `src/mcp/mountMcp.js` (route et jeton).

## Mise en service

1. Générer un jeton secret :
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
2. Sur Vercel, projet du back de **prod** : ajouter la variable d'environnement `MCP_TOKEN` avec ce jeton, puis redéployer. Ne pas la mettre sur la démo (de toute façon en lecture seule).
3. Ajouter le connecteur dans Claude :
   - **claude.ai** (app mobile, web, et Claude Code connecté au même compte) : Paramètres → Connecteurs → Ajouter un connecteur personnalisé. Nom : `Meal Organizer — recettes`. URL : `https://<domaine-du-back>/mcp/<MCP_TOKEN>`. Laisser les champs OAuth vides.
   - **Claude Code seul** (le jeton ne figure pas dans l'URL) :
     ```
     claude mcp add --transport http meal-organizer https://<domaine-du-back>/mcp --header "Authorization: Bearer <MCP_TOKEN>"
     ```
4. Importer le skill : zipper le dossier `skills/recettes-meal-organizer`, puis claude.ai → Paramètres → Capacités → Skills → Importer.

## Sécurité

- Sans `MCP_TOKEN` (ou s'il fait moins de 32 caractères), `/mcp` répond 503 : le connecteur est désactivé.
- L'URL du connecteur contient le jeton : la traiter comme un mot de passe. Pour révoquer l'accès, changer `MCP_TOKEN` sur Vercel et mettre à jour le connecteur.
- Le jeton ne protège que `/mcp`. Les routes `/api/*` restent, comme avant, sans authentification.

## Tester en local sans écrire en base

```
$env:DEMO_MODE='true'; $env:MCP_TOKEN='<un jeton de 32 caractères ou plus>'; npm start
```
`DEMO_MODE=true` bloque toutes les écritures : les lectures se testent sur la base configurée dans `.env`, les écritures répondent 403.
