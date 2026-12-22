// Point d'entrée HTTP du connecteur MCP (transport "Streamable HTTP", sans session).
//
// Deux façons de s'authentifier avec le jeton MCP_TOKEN :
//   - /mcp/<MCP_TOKEN>                       (connecteur personnalisé claude.ai, app mobile)
//   - /mcp + en-tête Authorization: Bearer   (Claude Code : claude mcp add --header)
// Sans MCP_TOKEN (32 caractères minimum), le connecteur est désactivé.
const crypto = require('crypto');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { createRecipesServer } = require('./recipesServer');

const MIN_TOKEN_LENGTH = 32;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function isValidToken(candidate) {
  const expected = process.env.MCP_TOKEN || '';
  if (!candidate || expected.length < MIN_TOKEN_LENGTH) return false;
  return crypto.timingSafeEqual(sha256(candidate), sha256(expected));
}

function bearerToken(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function jsonRpcError(res, status, message) {
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

// Les outils passent par l'API REST de ce même déploiement.
function apiBaseUrl(req) {
  if (process.env.MCP_API_BASE_URL) return process.env.MCP_API_BASE_URL.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  return `${proto}://${req.headers.host}`;
}

function createApiCaller(baseUrl) {
  return async (method, path, body) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { error: text.slice(0, 500) };
    }
    return { status: response.status, data };
  };
}

async function handleMcp(req, res, token) {
  if (!(process.env.MCP_TOKEN || '').length) {
    return jsonRpcError(res, 503, 'Connecteur MCP désactivé : MCP_TOKEN n\'est pas configuré.');
  }
  if (!isValidToken(token)) {
    return jsonRpcError(res, 401, 'Jeton MCP invalide.');
  }
  // Sans session, seul POST a un sens (pas de flux SSE à reprendre ni de session à fermer)
  if (req.method !== 'POST') {
    res.set('Allow', 'POST');
    return jsonRpcError(res, 405, 'Méthode non autorisée.');
  }

  const server = createRecipesServer(createApiCaller(apiBaseUrl(req)));
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    transport.close();
    server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('[mcp] Erreur :', error.message || error);
    if (!res.headersSent) jsonRpcError(res, 500, 'Erreur interne du connecteur MCP.');
  }
}

function mountMcp(app) {
  app.all('/mcp', (req, res) => handleMcp(req, res, bearerToken(req)));
  app.all('/mcp/:token', (req, res) => handleMcp(req, res, req.params.token));
}

module.exports = { mountMcp, isValidToken };
