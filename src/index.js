require('dotenv').config();
const express = require('express');
const cors = require('cors');
const validateUUID = require('./middlewares/validateUUID');
const blockWritesInDemo = require('./middlewares/blockWritesInDemo');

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
require('./mcp/mountMcp').mountMcp(app);

app.get('/health', (_req, res) => {
  logKeepAlive('/health');
  res.json({ status: 'ok', timestamp: Date.now() });
});

app.get('/ping', (_req, res) => {
  logKeepAlive('/ping');
  res.send('pong');
});

app.use('/api', require('./middlewares/requireAccess'));
// Permet à l'app de vérifier un mot de passe
app.get('/api/access', (_req, res) => res.status(204).send());
app.use('/api', blockWritesInDemo, require('./routes/categories'));
app.use('/api', blockWritesInDemo, require('./routes/recipes'));
app.use('/api', blockWritesInDemo, require('./routes/mealPlan'));
app.use('/api', blockWritesInDemo, require('./routes/foods'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
