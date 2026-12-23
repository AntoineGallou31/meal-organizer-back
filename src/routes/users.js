const { Router } = require('express');
const { listUsers, createGuest, renewGuestCode, removeGuest } = require('../services/users');
const validateUUID = require('../middlewares/validateUUID');
const { APIError, handleError } = require('../services/errorHandler');
const router = Router();

const MAX_NAME_LENGTH = 40;

function requireOwner(req, _res, next) {
  // req.user est null tant que users.sql n'est pas exécuté : il n'y a personne à gérer
  if (!req.user?.isOwner) return next(new APIError('Réservé au propriétaire', 403, 'OWNER_ONLY'));
  return next();
}

const guestNotFound = () => new APIError('Invité introuvable', 404, 'GUEST_NOT_FOUND');

// GET /api/me : la personne connectée. authEnabled: false = app ouverte, sans connexion.
router.get('/me', (req, res) => {
  res.json({
    authEnabled: req.user !== null,
    name: req.user?.name ?? null,
    isOwner: req.user?.isOwner ?? true,
  });
});

// GET /api/users
router.get('/users', requireOwner, async (_req, res) => {
  try {
    res.json(await listUsers());
  } catch (error) {
    handleError(error, res, { endpoint: 'GET /api/users' });
  }
});

// POST /api/users { name } : le code n'est renvoyé qu'ici
router.post('/users', requireOwner, async (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > MAX_NAME_LENGTH) {
      throw new APIError(`Le prénom est requis (${MAX_NAME_LENGTH} caractères au maximum)`, 400, 'INVALID_NAME');
    }
    res.status(201).json(await createGuest(name));
  } catch (error) {
    handleError(error, res, { endpoint: 'POST /api/users' });
  }
});

// POST /api/users/:id/code : nouveau lien, l'ancien ne marche plus
router.post('/users/:id/code', requireOwner, validateUUID('id'), async (req, res) => {
  try {
    const guest = await renewGuestCode(req.params.id);
    if (!guest) throw guestNotFound();
    res.json(guest);
  } catch (error) {
    handleError(error, res, { endpoint: 'POST /api/users/:id/code' });
  }
});

// DELETE /api/users/:id : retire l'accès et supprime le planning de l'invité
router.delete('/users/:id', requireOwner, validateUUID('id'), async (req, res) => {
  try {
    if (!await removeGuest(req.params.id)) throw guestNotFound();
    res.status(204).send();
  } catch (error) {
    handleError(error, res, { endpoint: 'DELETE /api/users/:id' });
  }
});

router.use((error, _req, res, next) => (error instanceof APIError ? handleError(error, res) : next(error)));

module.exports = router;
