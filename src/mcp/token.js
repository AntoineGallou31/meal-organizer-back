const crypto = require('crypto');

const MIN_TOKEN_LENGTH = 32;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

// Comparaison à durée constante
function isSameSecret(candidate, expected) {
  return crypto.timingSafeEqual(sha256(candidate), sha256(expected));
}

function isValidToken(candidate) {
  const expected = process.env.MCP_TOKEN || '';
  if (!candidate || expected.length < MIN_TOKEN_LENGTH) return false;
  return isSameSecret(candidate, expected);
}

module.exports = { isValidToken, isSameSecret };
