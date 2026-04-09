require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const { Pool } = require('pg');
const dishesRouter = require('./routes/dishes');
const { addClient, sendEvent } = require('./realtime');
const {
  readDb,
  writeDb,
  validateAndNormalizeDb,
  createSnapshot,
  listSnapshots,
  restoreSnapshot
} = require('./storage/db');

const app = express();
const START_PORT = Number(process.env.PORT || 3000);
const MAX_PORT_RETRIES = Number(process.env.PORT_RETRIES || 20);
const FRONTEND_DIR = path.join(__dirname, '..');
const CORS_ORIGIN = String(process.env.CORS_ORIGIN || '*').trim();
const LOG_REQUESTS = process.env.LOG_REQUESTS !== 'false';
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60000);
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX || 120);
const ORDER_IMAGE_MAX_BYTES = Number(process.env.ORDER_IMAGE_MAX_BYTES || 2 * 1024 * 1024);
const BACKUP_TOKEN = String(process.env.BACKUP_TOKEN || '').trim();
const DATABASE_URL = String(process.env.DATABASE_URL || '').trim();
const DATABASE_SSL = String(process.env.DATABASE_SSL || 'true').toLowerCase() !== 'false';
const USE_POSTGRES_USERS = Boolean(DATABASE_URL);
const rateLimitStore = new Map();
const USERS_FILE = path.join(__dirname, 'storage', 'users.json');
const AUTH_SESSION_TTL_MS = Number(process.env.AUTH_SESSION_TTL_MS || 7 * 24 * 60 * 60 * 1000);
const ADMIN_BOOTSTRAP_USERNAME = String(process.env.ADMIN_USERNAME || 'admin').trim() || 'admin';
const ADMIN_BOOTSTRAP_PASSWORD = String(process.env.ADMIN_PASSWORD || 'admin123456').trim();
const authSessionStore = new Map();

let usersPgPool = null;

function getUsersPgPool() {
  if (!USE_POSTGRES_USERS) {
    return null;
  }

  if (!usersPgPool) {
    usersPgPool = new Pool({
      connectionString: DATABASE_URL,
      ssl: DATABASE_SSL ? { rejectUnauthorized: false } : false
    });
  }

  return usersPgPool;
}

async function ensureUsersTablePg() {
  const pool = getUsersPgPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      salt TEXT,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function ensureAuthSessionsTablePg() {
  if (!USE_POSTGRES_USERS) {
    return;
  }

  const pool = getUsersPgPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token TEXT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires_at ON auth_sessions(expires_at)');
}

const CORS_ALLOWLIST = CORS_ORIGIN === '*'
  ? '*'
  : CORS_ORIGIN.split(',').map((item) => String(item || '').trim()).filter(Boolean);

function resolveCorsOrigin(origin, callback) {
  if (CORS_ALLOWLIST === '*') {
    callback(null, true);
    return;
  }

  // Allow non-browser tools (no Origin header) such as CLI probes.
  if (!origin) {
    callback(null, true);
    return;
  }

  if (Array.isArray(CORS_ALLOWLIST) && CORS_ALLOWLIST.includes(origin)) {
    callback(null, true);
    return;
  }

  callback(new Error('CORS origin not allowed'));
}

function hashPassword(password, salt) {
  return crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
}

async function ensureUsersFile() {
  if (USE_POSTGRES_USERS) {
    await ensureUsersTablePg();
    return;
  }

  try {
    await fs.access(USERS_FILE);
  } catch (err) {
    const seed = { nextUserId: 1, users: [] };
    await fs.writeFile(USERS_FILE, JSON.stringify(seed, null, 2), 'utf8');
  }
}

async function readUsersDb() {
  if (USE_POSTGRES_USERS) {
    await ensureUsersTablePg();
    const pool = getUsersPgPool();
    const res = await pool.query('SELECT id, username, salt, password_hash, role, created_at FROM users ORDER BY id ASC');
    const users = res.rows.map((row) => ({
      id: Number(row.id),
      username: String(row.username || ''),
      salt: String(row.salt || ''),
      passwordHash: String(row.password_hash || ''),
      role: String(row.role || '').toLowerCase() === 'admin' ? 'admin' : 'user',
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString()
    }));
    const maxUserId = users.length ? Math.max(...users.map((user) => Number(user.id) || 0)) : 0;
    return { nextUserId: Math.max(1, maxUserId + 1), users };
  }

  await ensureUsersFile();
  const raw = await fs.readFile(USERS_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  const users = Array.isArray(parsed.users)
    ? parsed.users.map((user) => ({
      ...user,
      role: String(user && user.role ? user.role : 'user').toLowerCase() === 'admin' ? 'admin' : 'user'
    }))
    : [];
  const nextUserId = Number.isInteger(Number(parsed.nextUserId)) ? Number(parsed.nextUserId) : (users.length + 1);
  return { nextUserId, users };
}

async function writeUsersDb(nextDb) {
  const payload = {
    nextUserId: Number.isInteger(Number(nextDb.nextUserId)) ? Number(nextDb.nextUserId) : 1,
    users: Array.isArray(nextDb.users) ? nextDb.users : []
  };

  if (USE_POSTGRES_USERS) {
    await ensureUsersTablePg();
    const pool = getUsersPgPool();
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      for (const user of payload.users) {
        const role = String(user && user.role ? user.role : 'user').toLowerCase() === 'admin' ? 'admin' : 'user';
        const createdAt = user && user.createdAt ? new Date(user.createdAt) : new Date();
        const normalizedCreatedAt = Number.isNaN(createdAt.getTime()) ? new Date().toISOString() : createdAt.toISOString();

        await client.query(
          `INSERT INTO users (id, username, salt, password_hash, role, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET
             username = EXCLUDED.username,
             salt = EXCLUDED.salt,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role,
             created_at = EXCLUDED.created_at`,
          [
            Number(user.id),
            String(user.username || ''),
            String(user.salt || ''),
            String(user.passwordHash || ''),
            role,
            normalizedCreatedAt
          ]
        );
      }

      const maxUserId = payload.users.length
        ? Math.max(...payload.users.map((item) => Number(item.id) || 0))
        : 1;
      await client.query('SELECT setval(pg_get_serial_sequence(\'users\', \'id\'), $1, true)', [Math.max(1, maxUserId)]);
      await client.query('COMMIT');
      return;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  await fs.writeFile(USERS_FILE, JSON.stringify(payload, null, 2), 'utf8');
}

async function createAuthSession(user) {
  const token = crypto.randomBytes(24).toString('hex');

  if (USE_POSTGRES_USERS) {
    await ensureAuthSessionsTablePg();
    const pool = getUsersPgPool();
    const expiresAt = new Date(Date.now() + AUTH_SESSION_TTL_MS).toISOString();
    await pool.query(
      'INSERT INTO auth_sessions (token, user_id, expires_at) VALUES ($1, $2, $3)',
      [token, Number(user.id), expiresAt]
    );
    return token;
  }

  authSessionStore.set(token, {
    user,
    expiresAt: Date.now() + AUTH_SESSION_TTL_MS
  });
  return token;
}

function toSafeUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: String(user.role || 'user').toLowerCase() === 'admin' ? 'admin' : 'user'
  };
}

async function ensureAdminUser() {
  const db = await readUsersDb();
  const hasAdmin = db.users.some((u) => String(u.role || '').toLowerCase() === 'admin');
  if (hasAdmin) {
    return;
  }

  if (ADMIN_BOOTSTRAP_PASSWORD.length < 6 || ADMIN_BOOTSTRAP_PASSWORD.length > 64) {
    console.warn('Skip admin bootstrap: ADMIN_PASSWORD must be 6-64 characters');
    return;
  }

  const existing = db.users.find((u) => String(u.username || '').toLowerCase() === ADMIN_BOOTSTRAP_USERNAME.toLowerCase());
  if (existing) {
    const promoted = db.users.map((u) => {
      if (Number(u.id) !== Number(existing.id)) return u;
      return {
        ...u,
        role: 'admin'
      };
    });

    await writeUsersDb({
      nextUserId: db.nextUserId,
      users: promoted
    });

    console.log(`Admin account promoted: ${existing.username}`);
    return;
  }

  const salt = crypto.randomBytes(8).toString('hex');
  const adminUser = {
    id: db.nextUserId,
    username: ADMIN_BOOTSTRAP_USERNAME,
    salt,
    passwordHash: hashPassword(ADMIN_BOOTSTRAP_PASSWORD, salt),
    role: 'admin',
    createdAt: new Date().toISOString()
  };

  await writeUsersDb({
    nextUserId: db.nextUserId + 1,
    users: [...db.users, adminUser]
  });

  console.log(`Admin account created: ${adminUser.username}`);
}

async function getAuthSession(token) {
  if (USE_POSTGRES_USERS) {
    await ensureAuthSessionsTablePg();
    const pool = getUsersPgPool();
    const res = await pool.query('SELECT token, user_id, expires_at FROM auth_sessions WHERE token = $1 LIMIT 1', [token]);
    if (!res.rows.length) {
      return null;
    }

    const row = res.rows[0];
    const expiresAt = new Date(row.expires_at).getTime();
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
      await pool.query('DELETE FROM auth_sessions WHERE token = $1', [token]);
      return null;
    }

    const userRes = await pool.query('SELECT id, username, role FROM users WHERE id = $1 LIMIT 1', [Number(row.user_id)]);
    if (!userRes.rows.length) {
      await pool.query('DELETE FROM auth_sessions WHERE token = $1', [token]);
      return null;
    }

    const dbUser = userRes.rows[0];
    return {
      user: toSafeUser({
        id: Number(dbUser.id),
        username: String(dbUser.username || ''),
        role: String(dbUser.role || 'user')
      }),
      expiresAt
    };
  }

  const session = authSessionStore.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    authSessionStore.delete(token);
    return null;
  }
  return session;
}

async function deleteAuthSession(token) {
  if (!token) {
    return;
  }

  if (USE_POSTGRES_USERS) {
    await ensureAuthSessionsTablePg();
    const pool = getUsersPgPool();
    await pool.query('DELETE FROM auth_sessions WHERE token = $1', [token]);
    return;
  }

  authSessionStore.delete(token);
}

async function updateAuthSessionUser(token, user) {
  if (!token || !user) {
    return;
  }

  if (USE_POSTGRES_USERS) {
    // Session stores user_id in PostgreSQL mode, username update is reflected from users table on next read.
    return;
  }

  const tokenSession = authSessionStore.get(token);
  if (tokenSession && tokenSession.user) {
    tokenSession.user = toSafeUser(user);
    authSessionStore.set(token, tokenSession);
  }
}

async function requireAuth(req, res, next) {
  const token = String(req.headers['x-auth-token'] || '').trim();
  if (!token) {
    return res.status(401).json({ message: '请先登录' });
  }

  try {
    const session = await getAuthSession(token);
    if (!session) {
      return res.status(401).json({ message: '登录已过期，请重新登录' });
    }

    req.authToken = token;
    req.authUser = session.user;
    return next();
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

function requireAdmin(req, res, next) {
  if (!req.authUser || String(req.authUser.role || '').toLowerCase() !== 'admin') {
    return res.status(403).json({ message: '仅管理员可执行该操作' });
  }
  return next();
}

function normalizeOrderOwner(order, authUser) {
  const createdBy = order && order.createdBy && typeof order.createdBy === 'object'
    ? {
      id: Number.isInteger(Number(order.createdBy.id)) ? Number(order.createdBy.id) : null,
      username: String(order.createdBy.username || '').trim() || '未知下单人'
    }
    : { id: null, username: '未知下单人' };

  const isMine = createdBy.id !== null && Number(createdBy.id) === Number(authUser.id);
  return {
    ...order,
    createdBy,
    isMine
  };
}

function canManageOrder(order, authUser) {
  if (!order || !authUser) return false;
  if (String(authUser.role || '').toLowerCase() === 'admin') return true;
  const ownerId = Number(order && order.createdBy ? order.createdBy.id : null);
  return Number.isInteger(ownerId) && ownerId === Number(authUser.id);
}

function normalizeIncomingOrderItems(rawItems) {
  const list = Array.isArray(rawItems) ? rawItems : [];
  return list
    .map((item) => ({
      id: Number(item?.id),
      name: String(item?.name || '').trim(),
      category: String(item?.category || '未分类').trim() || '未分类'
    }))
    .filter((item) => Number.isInteger(item.id) && item.id > 0 && item.name);
}

function estimateBase64Bytes(base64Body) {
  const len = base64Body.length;
  const padding = base64Body.endsWith('==') ? 2 : (base64Body.endsWith('=') ? 1 : 0);
  return Math.floor((len * 3) / 4) - padding;
}

function normalizeOrderImage(rawImage) {
  const value = String(rawImage || '').trim();
  if (!value) {
    return '';
  }

  const match = value.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([a-zA-Z0-9+/=]+)$/i);
  if (!match) {
    throw new Error('orderImage must be a base64 data URL image');
  }

  const bytes = estimateBase64Bytes(match[2]);
  if (bytes > ORDER_IMAGE_MAX_BYTES) {
    throw new Error(`orderImage too large, max ${ORDER_IMAGE_MAX_BYTES} bytes`);
  }

  return value;
}

function readBackupToken(req) {
  return String(req.headers['x-backup-token'] || req.query.token || '').trim();
}

function isBackupEnabled() {
  return Boolean(BACKUP_TOKEN);
}

function setSecurityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

function requestLogger(req, res, next) {
  if (!LOG_REQUESTS) {
    return next();
  }

  const startedAt = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - startedAt;
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${duration}ms`);
  });

  return next();
}

function apiRateLimiter(req, res, next) {
  if (req.path === '/stream') {
    return next();
  }

  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const record = rateLimitStore.get(key) || { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };

  if (now > record.resetAt) {
    record.count = 0;
    record.resetAt = now + RATE_LIMIT_WINDOW_MS;
  }

  record.count += 1;
  rateLimitStore.set(key, record);

  if (record.count > RATE_LIMIT_MAX) {
    const retryAfterSec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(429).json({ message: 'Too many requests, please retry later' });
  }

  return next();
}

app.use(cors({ origin: resolveCorsOrigin }));
app.use(setSecurityHeaders);
app.use(requestLogger);
app.use(express.json({ limit: '5mb' }));

app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ message: 'Invalid JSON payload' });
  }
  return next(err);
});

app.use('/api', apiRateLimiter);

setInterval(() => {
  const now = Date.now();
  rateLimitStore.forEach((record, key) => {
    if (record.resetAt < now) {
      rateLimitStore.delete(key);
    }
  });
}, RATE_LIMIT_WINDOW_MS).unref();

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'ordering-backend' });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();

    if (username.length < 3 || username.length > 32) {
      return res.status(400).json({ message: '用户名长度需为 3-32 位' });
    }

    if (password.length < 6 || password.length > 64) {
      return res.status(400).json({ message: '密码长度需为 6-64 位' });
    }

    const db = await readUsersDb();
    const exists = db.users.some((u) => String(u.username).toLowerCase() === username.toLowerCase());
    if (exists) {
      return res.status(409).json({ message: '用户名已存在' });
    }

    const salt = crypto.randomBytes(8).toString('hex');
    const user = {
      id: db.nextUserId,
      username,
      salt,
      passwordHash: hashPassword(password, salt),
      role: 'user',
      createdAt: new Date().toISOString()
    };

    await writeUsersDb({
      nextUserId: db.nextUserId + 1,
      users: [...db.users, user]
    });

    return res.status(201).json({ ok: true, user: toSafeUser(user) });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();
    if (!username || !password) {
      return res.status(400).json({ message: '用户名和密码不能为空' });
    }

    const db = await readUsersDb();
    const user = db.users.find((u) => String(u.username).toLowerCase() === username.toLowerCase());
    if (!user) {
      return res.status(401).json({ message: '用户名或密码错误' });
    }

    const incoming = hashPassword(password, user.salt);
    if (incoming !== user.passwordHash) {
      return res.status(401).json({ message: '用户名或密码错误' });
    }

    const safeUser = toSafeUser(user);
    const token = await createAuthSession(safeUser);
    return res.json({ ok: true, token, user: safeUser });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  try {
    const currentPassword = String(req.body?.currentPassword || '').trim();
    const newPassword = String(req.body?.newPassword || '').trim();

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: '当前密码和新密码不能为空' });
    }

    if (newPassword.length < 6 || newPassword.length > 64) {
      return res.status(400).json({ message: '新密码长度需为 6-64 位' });
    }

    const db = await readUsersDb();
    const found = db.users.find((u) => Number(u.id) === Number(req.authUser.id));
    if (!found) {
      return res.status(404).json({ message: '用户不存在' });
    }

    const incoming = hashPassword(currentPassword, found.salt);
    if (incoming !== found.passwordHash) {
      return res.status(401).json({ message: '当前密码错误' });
    }

    const salt = crypto.randomBytes(8).toString('hex');
    const passwordHash = hashPassword(newPassword, salt);
    const nextUsers = db.users.map((user) => {
      if (Number(user.id) !== Number(found.id)) return user;
      return {
        ...user,
        salt,
        passwordHash
      };
    });

    await writeUsersDb({
      nextUserId: db.nextUserId,
      users: nextUsers
    });

    await deleteAuthSession(req.authToken);
    return res.json({ ok: true, message: '密码修改成功，请重新登录' });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.post('/api/auth/change-username', requireAuth, async (req, res) => {
  try {
    const newUsername = String(req.body?.newUsername || '').trim();
    if (newUsername.length < 3 || newUsername.length > 32) {
      return res.status(400).json({ message: '用户名长度需为 3-32 位' });
    }

    const db = await readUsersDb();
    const found = db.users.find((u) => Number(u.id) === Number(req.authUser.id));
    if (!found) {
      return res.status(404).json({ message: '用户不存在' });
    }

    const duplicated = db.users.some(
      (u) => Number(u.id) !== Number(found.id) && String(u.username || '').toLowerCase() === newUsername.toLowerCase()
    );
    if (duplicated) {
      return res.status(409).json({ message: '用户名已存在' });
    }

    const nextUsers = db.users.map((u) => {
      if (Number(u.id) !== Number(found.id)) return u;
      return {
        ...u,
        username: newUsername
      };
    });

    await writeUsersDb({
      nextUserId: db.nextUserId,
      users: nextUsers
    });

    req.authUser.username = newUsername;
    await updateAuthSessionUser(req.authToken, req.authUser);

    return res.json({ ok: true, user: toSafeUser(req.authUser) });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.post('/api/auth/register-admin', requireAuth, requireAdmin, async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();

    if (username.length < 3 || username.length > 32) {
      return res.status(400).json({ message: '用户名长度需为 3-32 位' });
    }

    if (password.length < 6 || password.length > 64) {
      return res.status(400).json({ message: '密码长度需为 6-64 位' });
    }

    const db = await readUsersDb();
    const exists = db.users.some((u) => String(u.username).toLowerCase() === username.toLowerCase());
    if (exists) {
      return res.status(409).json({ message: '用户名已存在' });
    }

    const salt = crypto.randomBytes(8).toString('hex');
    const user = {
      id: db.nextUserId,
      username,
      salt,
      passwordHash: hashPassword(password, salt),
      role: 'admin',
      createdAt: new Date().toISOString()
    };

    await writeUsersDb({
      nextUserId: db.nextUserId + 1,
      users: [...db.users, user]
    });

    return res.status(201).json({ ok: true, user: toSafeUser(user) });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  return res.json({ ok: true, user: req.authUser });
});

app.post('/api/auth/logout', requireAuth, async (req, res) => {
  try {
    await deleteAuthSession(req.authToken);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const removeClient = addClient(res);

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  const keepAliveTimer = setInterval(() => {
    res.write(': ping\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAliveTimer);
    removeClient();
  });
});

app.get('/api/admin/backup', async (req, res) => {
  try {
    const providedToken = readBackupToken(req);

    if (!isBackupEnabled()) {
      return res.status(403).json({ message: 'Backup endpoint disabled: BACKUP_TOKEN is not configured' });
    }

    if (!providedToken || providedToken !== BACKUP_TOKEN) {
      return res.status(401).json({ message: 'Unauthorized backup token' });
    }

    const db = await readDb();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="menu-backup-${stamp}.json"`);
    return res.status(200).send(JSON.stringify(db, null, 2));
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.post('/api/admin/import', async (req, res) => {
  try {
    const providedToken = readBackupToken(req);
    const dryRun = String(req.query.dryRun || '').toLowerCase() === 'true' || req.body?.dryRun === true;
    const mode = String(req.query.mode || req.body?.mode || 'replace').toLowerCase();
    const payload = req.body?.data || req.body;

    if (!isBackupEnabled()) {
      return res.status(403).json({ message: 'Import endpoint disabled: BACKUP_TOKEN is not configured' });
    }

    if (!providedToken || providedToken !== BACKUP_TOKEN) {
      return res.status(401).json({ message: 'Unauthorized backup token' });
    }

    if (mode !== 'replace' && mode !== 'merge') {
      return res.status(400).json({ message: 'Invalid mode, expected merge or replace' });
    }

    const normalized = validateAndNormalizeDb(payload);
    const report = {
      overwrittenDishIds: [],
      addedDishIds: []
    };
    if (mode === 'replace') {
      report.addedDishIds = normalized.dishes.map((item) => item.id);
    }

    let nextDb = normalized;
    if (mode === 'merge') {
      const current = await readDb();
      const mergedMap = new Map();
      current.dishes.forEach((item) => mergedMap.set(item.id, item));
      normalized.dishes.forEach((item) => {
        if (mergedMap.has(item.id)) {
          report.overwrittenDishIds.push(item.id);
        } else {
          report.addedDishIds.push(item.id);
        }
        mergedMap.set(item.id, item);
      });
      nextDb = {
        ...current,
        dishes: Array.from(mergedMap.values()).sort((a, b) => a.id - b.id),
        orders: normalized.orders || current.orders,
        meta: {
          ...(current.meta || {}),
          ...(normalized.meta || {})
        }
      };
      nextDb = validateAndNormalizeDb(nextDb);
    }

    if (dryRun) {
      return res.json({
        ok: true,
        dryRun: true,
        mode,
        dishes: nextDb.dishes.length,
        historyOrders: nextDb.orders.history.length,
        report
      });
    }

    const snapshot = await createSnapshot('pre_import');
    await writeDb(nextDb);
    sendEvent('dishes.changed', { action: 'imported' });
    return res.json({
      ok: true,
      imported: true,
      mode,
      dishes: nextDb.dishes.length,
      snapshot: snapshot.fileName,
      report
    });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.get('/api/admin/snapshots', async (req, res) => {
  try {
    const providedToken = readBackupToken(req);

    if (!isBackupEnabled()) {
      return res.status(403).json({ message: 'Snapshot endpoint disabled: BACKUP_TOKEN is not configured' });
    }

    if (!providedToken || providedToken !== BACKUP_TOKEN) {
      return res.status(401).json({ message: 'Unauthorized backup token' });
    }

    const snapshots = await listSnapshots();
    return res.json({ ok: true, snapshots });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.post('/api/admin/restore', async (req, res) => {
  try {
    const providedToken = readBackupToken(req);
    const fileName = String(req.body?.fileName || '').trim();

    if (!isBackupEnabled()) {
      return res.status(403).json({ message: 'Restore endpoint disabled: BACKUP_TOKEN is not configured' });
    }

    if (!providedToken || providedToken !== BACKUP_TOKEN) {
      return res.status(401).json({ message: 'Unauthorized backup token' });
    }

    if (!fileName) {
      return res.status(400).json({ message: 'fileName is required' });
    }

    await createSnapshot('pre_restore');
    const restored = await restoreSnapshot(fileName);
    sendEvent('dishes.changed', { action: 'restored' });
    return res.json({ ok: true, restored: true, fileName, dishes: restored.dishes.length });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.get('/api/orders/history', requireAuth, async (req, res) => {
  try {
    const db = await readDb();
    const allHistory = Array.isArray(db.orders?.history) ? db.orders.history : [];
    const completedHistory = allHistory.filter((order) => {
      const status = String(order && order.status ? order.status : '').trim();
      if (!status) return true;
      return status === '已完成' || status.toLowerCase() === 'completed';
    });
    const history = completedHistory.map((order) => normalizeOrderOwner(order, req.authUser));
    return res.json({ ok: true, history });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.get('/api/orders/current', requireAuth, async (req, res) => {
  try {
    const db = await readDb();
    const currentOrders = Array.isArray(db.orders?.current?.orders) ? db.orders.current.orders : [];
    const orders = currentOrders.map((order) => normalizeOrderOwner(order, req.authUser));
    return res.json({ ok: true, orders });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.post('/api/orders/checkout', requireAuth, async (req, res) => {
  try {
    const items = normalizeIncomingOrderItems(req.body?.items);

    if (!items.length) {
      return res.status(400).json({ message: 'items is required' });
    }

    const db = await readDb();
    const nextOrderId = Number.isInteger(Number(db.orders?.nextOrderId)) ? Number(db.orders.nextOrderId) : 1;

    const order = {
      orderId: nextOrderId,
      createdAt: new Date().toISOString(),
      itemCount: items.length,
      items,
      status: '制作中',
      createdBy: {
        id: req.authUser.id,
        username: req.authUser.username
      }
    };

    const currentOrders = db.orders || { nextOrderId: 1, current: { items: [], orders: [] }, history: [] };
    const currentQueue = Array.isArray(currentOrders.current?.orders) ? currentOrders.current.orders : [];
    const nextOrders = {
      ...currentOrders,
      nextOrderId: nextOrderId + 1,
      current: {
        ...(currentOrders.current || {}),
        items: Array.isArray(currentOrders.current?.items) ? currentOrders.current.items : [],
        orders: [order, ...currentQueue]
      },
      history: Array.isArray(currentOrders.history) ? currentOrders.history : []
    };

    await writeDb({
      ...db,
      orders: nextOrders
    });

    sendEvent('orders.changed', {
      action: 'checkout',
      orderId: order.orderId,
      createdBy: order.createdBy,
      itemCount: order.itemCount
    });
    return res.status(201).json({ ok: true, order });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.put('/api/categories/rename', requireAuth, async (req, res) => {
  try {
    const oldCategory = String(req.body?.oldCategory || '').trim();
    const newCategory = String(req.body?.newCategory || '').trim();

    if (!oldCategory) {
      return res.status(400).json({ message: 'oldCategory is required' });
    }

    if (!newCategory) {
      return res.status(400).json({ message: 'newCategory is required' });
    }

    if (oldCategory === newCategory) {
      return res.status(400).json({ message: '分类名称未变化' });
    }

    const db = await readDb();
    let affected = 0;
    const nextDishes = db.dishes.map((dish) => {
      if (String(dish.category || '未分类') !== oldCategory) {
        return dish;
      }
      affected += 1;
      return {
        ...dish,
        category: newCategory
      };
    });

    if (!affected) {
      return res.status(404).json({ message: '未找到该分类' });
    }

    await writeDb({
      ...db,
      dishes: nextDishes
    });

    sendEvent('dishes.changed', {
      action: 'category_renamed',
      oldCategory,
      newCategory,
      affected
    });

    return res.json({ ok: true, affected, oldCategory, newCategory });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.delete('/api/categories/:categoryName', requireAuth, async (req, res) => {
  try {
    const categoryName = decodeURIComponent(String(req.params.categoryName || '')).trim();
    if (!categoryName) {
      return res.status(400).json({ message: 'categoryName is required' });
    }

    const db = await readDb();
    let affected = 0;
    const nextDishes = db.dishes.map((dish) => {
      if (String(dish.category || '未分类') !== categoryName) {
        return dish;
      }
      affected += 1;
      return {
        ...dish,
        category: '未分类'
      };
    });

    if (!affected) {
      return res.status(404).json({ message: '未找到该分类' });
    }

    await writeDb({
      ...db,
      dishes: nextDishes
    });

    sendEvent('dishes.changed', {
      action: 'category_deleted',
      categoryName,
      movedTo: '未分类',
      affected
    });

    return res.json({ ok: true, affected, categoryName, movedTo: '未分类' });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.post('/api/orders/:orderId/complete', requireAuth, requireAdmin, async (req, res) => {
  try {
    const orderId = Number(req.params.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ message: 'invalid orderId' });
    }

    const db = await readDb();
    const currentOrders = db.orders || { nextOrderId: 1, current: { items: [], orders: [] }, history: [] };
    const queue = Array.isArray(currentOrders.current?.orders) ? currentOrders.current.orders : [];
    const target = queue.find((item) => Number(item.orderId) === orderId);
    if (!target) {
      return res.status(404).json({ message: '订单不存在或已完成' });
    }

    const remaining = queue.filter((item) => Number(item.orderId) !== orderId);
    const completedOrder = {
      ...target,
      status: '已完成',
      completedAt: new Date().toISOString(),
      completedBy: {
        id: req.authUser.id,
        username: req.authUser.username
      }
    };

    const nextOrders = {
      ...currentOrders,
      current: {
        ...(currentOrders.current || {}),
        items: Array.isArray(currentOrders.current?.items) ? currentOrders.current.items : [],
        orders: remaining
      },
      history: [completedOrder, ...(Array.isArray(currentOrders.history) ? currentOrders.history : [])]
    };

    await writeDb({
      ...db,
      orders: nextOrders
    });

    sendEvent('orders.changed', {
      action: 'completed',
      orderId: completedOrder.orderId,
      createdBy: completedOrder.createdBy,
      completedBy: completedOrder.completedBy,
      itemCount: completedOrder.itemCount
    });

    return res.json({ ok: true, order: completedOrder });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.put('/api/orders/current/:orderId', requireAuth, async (req, res) => {
  try {
    const orderId = Number(req.params.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ message: 'invalid orderId' });
    }

    const items = normalizeIncomingOrderItems(req.body?.items);
    if (!items.length) {
      return res.status(400).json({ message: 'items is required' });
    }

    const db = await readDb();
    const currentOrders = db.orders || { nextOrderId: 1, current: { items: [], orders: [] }, history: [] };
    const queue = Array.isArray(currentOrders.current?.orders) ? currentOrders.current.orders : [];
    const target = queue.find((item) => Number(item.orderId) === orderId);
    if (!target) {
      return res.status(404).json({ message: '订单不存在或已完成' });
    }

    if (!canManageOrder(target, req.authUser)) {
      return res.status(403).json({ message: '仅下单人或管理员可编辑该订单' });
    }

    const updatedOrder = {
      ...target,
      items,
      itemCount: items.length,
      updatedAt: new Date().toISOString()
    };

    const nextQueue = queue.map((item) => (Number(item.orderId) === orderId ? updatedOrder : item));

    const nextOrders = {
      ...currentOrders,
      current: {
        ...(currentOrders.current || {}),
        items: Array.isArray(currentOrders.current?.items) ? currentOrders.current.items : [],
        orders: nextQueue
      }
    };

    await writeDb({
      ...db,
      orders: nextOrders
    });

    sendEvent('orders.changed', {
      action: 'current_updated',
      orderId: updatedOrder.orderId,
      createdBy: updatedOrder.createdBy,
      itemCount: updatedOrder.itemCount
    });

    return res.json({ ok: true, order: updatedOrder });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.delete('/api/orders/current/:orderId', requireAuth, async (req, res) => {
  try {
    const orderId = Number(req.params.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ message: 'invalid orderId' });
    }

    const db = await readDb();
    const currentOrders = db.orders || { nextOrderId: 1, current: { items: [], orders: [] }, history: [] };
    const queue = Array.isArray(currentOrders.current?.orders) ? currentOrders.current.orders : [];
    const target = queue.find((item) => Number(item.orderId) === orderId);
    if (!target) {
      return res.status(404).json({ message: '订单不存在或已完成' });
    }

    if (!canManageOrder(target, req.authUser)) {
      return res.status(403).json({ message: '仅下单人或管理员可删除该订单' });
    }

    const nextQueue = queue.filter((item) => Number(item.orderId) !== orderId);
    const nextOrders = {
      ...currentOrders,
      current: {
        ...(currentOrders.current || {}),
        items: Array.isArray(currentOrders.current?.items) ? currentOrders.current.items : [],
        orders: nextQueue
      }
    };

    await writeDb({
      ...db,
      orders: nextOrders
    });

    sendEvent('orders.changed', {
      action: 'current_deleted',
      orderId: target.orderId,
      createdBy: target.createdBy,
      itemCount: target.itemCount
    });

    return res.json({ ok: true, deleted: true, orderId: target.orderId });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.delete('/api/orders/history/:orderId', requireAuth, async (req, res) => {
  try {
    const orderId = Number(req.params.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ message: 'invalid orderId' });
    }

    const db = await readDb();
    const currentOrders = db.orders || { nextOrderId: 1, current: { items: [], orders: [] }, history: [] };
    const history = Array.isArray(currentOrders.history) ? currentOrders.history : [];
    const target = history.find((item) => Number(item.orderId) === orderId);
    if (!target) {
      return res.status(404).json({ message: '历史订单不存在' });
    }

    if (!canManageOrder(target, req.authUser)) {
      return res.status(403).json({ message: '仅下单人或管理员可删除历史订单' });
    }

    const nextHistory = history.filter((item) => Number(item.orderId) !== orderId);
    const nextOrders = {
      ...currentOrders,
      history: nextHistory
    };

    await writeDb({
      ...db,
      orders: nextOrders
    });

    sendEvent('orders.changed', {
      action: 'history_deleted',
      orderId: target.orderId,
      createdBy: target.createdBy,
      itemCount: target.itemCount
    });

    return res.json({ ok: true, deleted: true, orderId: target.orderId });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.put('/api/orders/history/:orderId/image', requireAuth, async (req, res) => {
  try {
    const orderId = Number(req.params.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ message: 'invalid orderId' });
    }

    if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'orderImage')) {
      return res.status(400).json({ message: 'orderImage is required' });
    }

    const orderImage = normalizeOrderImage(req.body?.orderImage);

    const db = await readDb();
    const currentOrders = db.orders || { nextOrderId: 1, current: { items: [], orders: [] }, history: [] };
    const history = Array.isArray(currentOrders.history) ? currentOrders.history : [];
    const target = history.find((item) => Number(item.orderId) === orderId);
    if (!target) {
      return res.status(404).json({ message: '历史订单不存在' });
    }

    if (!canManageOrder(target, req.authUser)) {
      return res.status(403).json({ message: '仅下单人或管理员可修改历史订单图片' });
    }

    const normalizedStatus = String(target.status || '').trim().toLowerCase();
    if (normalizedStatus && normalizedStatus !== '已完成' && normalizedStatus !== 'completed') {
      return res.status(409).json({ message: '仅已完成历史订单支持图片操作' });
    }

    const updatedOrder = {
      ...target,
      orderImage,
      updatedAt: new Date().toISOString()
    };

    const nextHistory = history.map((item) => (Number(item.orderId) === orderId ? updatedOrder : item));
    const nextOrders = {
      ...currentOrders,
      history: nextHistory
    };

    await writeDb({
      ...db,
      orders: nextOrders
    });

    sendEvent('orders.changed', {
      action: 'history_image_updated',
      orderId: updatedOrder.orderId,
      createdBy: updatedOrder.createdBy,
      hasImage: Boolean(updatedOrder.orderImage)
    });

    return res.json({ ok: true, order: normalizeOrderOwner(updatedOrder, req.authUser) });
  } catch (err) {
    return res.status(400).json({ message: err.message });
  }
});

app.use('/api/dishes', (req, res, next) => {
  if (req.method === 'GET') {
    return next();
  }
  return requireAuth(req, res, next);
});

app.use('/api/dishes', dishesRouter);

app.use(express.static(FRONTEND_DIR));

app.get('/', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'menu.html'));
});

app.get('/mune.html', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'mune.html'));
});

app.use((req, res) => {
  res.status(404).json({ message: 'Not found' });
});

function startServerWithRetry(port, retriesLeft) {
  const server = app.listen(port, () => {
    if (port !== START_PORT) {
      console.warn(`Port ${START_PORT} is unavailable, switched to port ${port}`);
    }
    console.log(`API server running on http://localhost:${port}`);
  });

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && retriesLeft > 0) {
      const nextPort = port + 1;
      console.warn(`Port ${port} is in use, trying ${nextPort}...`);
      setTimeout(() => {
        startServerWithRetry(nextPort, retriesLeft - 1);
      }, 100);
      return;
    }

    console.error('Failed to start server:', err.message);
    process.exit(1);
  });
}

ensureAdminUser()
  .then(() => {
    startServerWithRetry(START_PORT, MAX_PORT_RETRIES);
  })
  .catch((err) => {
    console.error('Failed to initialize admin user:', err.message);
    process.exit(1);
  });
