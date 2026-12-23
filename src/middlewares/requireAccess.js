// Mot de passe de l'app, défini par APP_PASSWORD. Il est demandé pour toute l'API,
// lecture comprise. Sans APP_PASSWORD (démo, développement), l'API reste ouverte.
// L'app l'envoie encodé dans l'en-tête Authorization: Bearer.
const { isValidToken, isSameSecret } = require('../mcp/token');

// Ralentit les essais de mots de passe à la chaîne
const WRONG_PASSWORD_DELAY_MS = 500;

function readPassword(req) {
  const match = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1].trim());
  } catch {
    return match[1].trim();
  }
}

function requireAccess(req, res, next) {
  // Les espaces autour, faciles à copier par erreur, sont ignorés des deux côtés
  const expected = (process.env.APP_PASSWORD || '').trim();
  if (!expected) return next();

  const candidate = readPassword(req).trim();
  // Le connecteur MCP appelle cette API avec son propre jeton
  if (candidate && (isSameSecret(candidate, expected) || isValidToken(candidate))) return next();

  const refuse = () => res.status(401).json({
    error: candidate ? 'Mot de passe incorrect' : 'Mot de passe requis',
    code: 'PASSWORD_REQUIRED',
  });
  if (candidate) setTimeout(refuse, WRONG_PASSWORD_DELAY_MS);
  else refuse();
}

module.exports = requireAccess;
