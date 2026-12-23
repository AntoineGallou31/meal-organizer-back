require('dotenv').config();
const express = require('express');
const cors = require('cors');
const validateUUID = require('../src/middlewares/validateUUID');
const blockWritesInDemo = require('../src/middlewares/blockWritesInDemo');

const app = express();

app.locals.validateUUID = validateUUID;

function logKeepAlive(path) {
  const now = new Date().toISOString();
  console.log(`[${now}] Keep-alive hit: ${path}`);
}

app.use(cors({
  origin: [
    'http://localhost:5173',
    'http://localhost:5174',
    'https://meal-organizer-front.vercel.app',
    'https://meal-organizer-front-demo.vercel.app'
  ]
}));
app.use(express.json({ limit: '10mb' }));

// Connecteur MCP pour Claude (voir src/mcp/mountMcp.js)
require('../src/mcp/mountMcp').mountMcp(app);

app.get('/health', (_req, res) => {
  logKeepAlive('/health');
  res.json({ status: 'ok', timestamp: Date.now() });
});

app.get('/ping', (_req, res) => {
  logKeepAlive('/ping');
  res.send('pong');
});

app.use('/api', require('../src/middlewares/requireAccess'));
// Permet à l'app de vérifier un mot de passe
app.get('/api/access', (_req, res) => res.status(204).send());
app.use('/api', blockWritesInDemo, require('../src/routes/categories'));
app.use('/api', blockWritesInDemo, require('../src/routes/recipes'));
app.use('/api', blockWritesInDemo, require('../src/routes/mealPlan'));
app.use('/api', blockWritesInDemo, require('../src/routes/foods'));

module.exports = app;
