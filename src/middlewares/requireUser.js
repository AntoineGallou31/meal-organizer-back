const { findUserByCode, normalizeCode } = require('../services/users');
const { isValidToken } = require('../mcp/token');
const { handleError } = require('../services/errorHandler');

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function bearerToken(req) {
  const match = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

// Identifie la personne par son code (en-tête Authorization: Bearer) et la place dans
// req.user. Un invité lit les recettes et gère son propre planning, rien d'autre.
// Tant que users.sql n'est pas exécuté, l'API reste ouverte et req.user vaut null.
async function requireUser(req, res, next) {
  try {
    const token = bearerToken(req);

    // Le connecteur MCP appelle cette API pour le propriétaire
    if (isValidToken(token)) {
      req.user = { id: null, name: 'MCP', isOwner: true };
      return next();
    }

    const { enabled, user } = await findUserByCode(token);
    if (!enabled) {
      req.user = null;
      return next();
    }
    if (!user) {
      return res.status(401).json({
        error: normalizeCode(token) ? 'Ce code n\'est pas reconnu' : 'Connexion requise',
        code: 'AUTH_REQUIRED',
      });
    }

    req.user = user;
    const managesPlan = req.path.startsWith('/meal-plan/');
    if (!user.isOwner && !READ_METHODS.has(req.method) && !managesPlan) {
      return res.status(403).json({ error: 'Seul le propriétaire peut modifier les recettes', code: 'OWNER_ONLY' });
    }
    return next();
  } catch (error) {
    return handleError(error, res, { endpoint: 'requireUser' });
  }
}

module.exports = requireUser;
