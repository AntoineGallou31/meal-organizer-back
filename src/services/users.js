// Personnes qui ont un accès à l'app (table app_users, voir src/scripts/sql/users.sql).
// Chacune a un code personnel, contenu dans son lien ; la base n'en garde que le hash.
const crypto = require('crypto');
const supabase = require('./supabase');
const { isMissingTableError } = require('./schemaFallback');

// Sans les caractères qui se confondent à la lecture (0/o, 1/l/i)
const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const CODE_LENGTH = 12;
// Durée pendant laquelle un code vérifié n'est pas redemandé à la base. Un accès
// retiré peut donc encore fonctionner pendant ce délai.
const CACHE_MS = 30 * 1000;
// Plus court, pour que la connexion s'active dès que users.sql est exécuté
const MISSING_TABLE_CACHE_MS = 5 * 1000;

const USER_COLUMNS = 'id,name,is_owner,created_at';
const cache = new Map();
let missingTableAt = 0;

function createCode() {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
}

// « K7MP-4xqd 9rtv » et « k7mp4xqd9rtv » sont le même code
function normalizeCode(code) {
  return String(code ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function hashCode(code) {
  return crypto.createHash('sha256').update(normalizeCode(code)).digest('hex');
}

const toUser = (row) => ({ id: row.id, name: row.name, isOwner: row.is_owner, createdAt: row.created_at });

// { enabled: false } tant que users.sql n'a pas été exécuté ; sinon { enabled: true, user },
// avec user à null si le code est inconnu.
async function findUserByCode(code) {
  if (Date.now() - missingTableAt < MISSING_TABLE_CACHE_MS) return { enabled: false, user: null };

  const hash = hashCode(code);
  const cached = cache.get(hash);
  if (cached && Date.now() - cached.at < CACHE_MS) return { enabled: true, user: cached.user };

  const { data, error } = await supabase.from('app_users').select(USER_COLUMNS).eq('code_hash', hash).maybeSingle();
  if (isMissingTableError(error)) {
    missingTableAt = Date.now();
    return { enabled: false, user: null };
  }
  if (error) throw error;

  cache.delete(hash);
  if (!data) return { enabled: true, user: null };
  const user = toUser(data);
  cache.set(hash, { user, at: Date.now() });
  return { enabled: true, user };
}

async function listUsers() {
  const { data, error } = await supabase
    .from('app_users')
    .select(USER_COLUMNS)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data.map(toUser);
}

async function createGuest(name) {
  const code = createCode();
  const { data, error } = await supabase
    .from('app_users')
    .insert({ name, code_hash: hashCode(code), is_owner: false })
    .select(USER_COLUMNS)
    .single();
  if (error) throw error;
  return { ...toUser(data), code };
}

// Nouveau code pour un invité : l'ancien lien ne marche plus, son planning est gardé.
// null si l'invité n'existe pas.
async function renewGuestCode(id) {
  const code = createCode();
  const { data, error } = await supabase
    .from('app_users')
    .update({ code_hash: hashCode(code) })
    .eq('id', id)
    .eq('is_owner', false)
    .select(USER_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  cache.clear();
  return data ? { ...toUser(data), code } : null;
}

// Son planning part avec lui (on delete cascade)
async function removeGuest(id) {
  const { data, error } = await supabase
    .from('app_users')
    .delete()
    .eq('id', id)
    .eq('is_owner', false)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  cache.clear();
  return Boolean(data);
}

// Limite une requête sur meal_plan_items au planning de la personne. Sans utilisateur
// (users.sql pas encore exécuté), il n'y a qu'un planning : pas de filtre.
function onlyPlanOf(query, user) {
  if (!user) return query;
  return user.isOwner ? query.is('user_id', null) : query.eq('user_id', user.id);
}

// Colonnes à ajouter à un nouveau repas
function planOwnerColumns(user) {
  return user && !user.isOwner ? { user_id: user.id } : {};
}

module.exports = {
  normalizeCode,
  findUserByCode,
  listUsers,
  createGuest,
  renewGuestCode,
  removeGuest,
  onlyPlanOf,
  planOwnerColumns,
};
