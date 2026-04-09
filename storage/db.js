const fs = require('fs/promises');
const path = require('path');
const { Pool } = require('pg');

const DB_FILE = path.join(__dirname, 'menu.json');
const BACKUP_DIR = path.join(__dirname, 'backups');
const MAX_SNAPSHOTS = Number(process.env.MAX_SNAPSHOTS || 30);
const DATABASE_URL = String(process.env.DATABASE_URL || '').trim();
const DATABASE_SSL = String(process.env.DATABASE_SSL || 'true').toLowerCase() !== 'false';
const USE_POSTGRES = Boolean(DATABASE_URL);
const APP_STATE_KEY = 'main';

let pgPool = null;

function getPgPool() {
  if (!USE_POSTGRES) {
    return null;
  }

  if (!pgPool) {
    pgPool = new Pool({
      connectionString: DATABASE_URL,
      ssl: DATABASE_SSL ? { rejectUnauthorized: false } : false
    });
  }

  return pgPool;
}

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

async function ensureAppStateTablePg(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      state_key TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

function isCompletedStatus(statusValue) {
  const status = String(statusValue || '').trim();
  if (!status) return false;
  if (status === '已完成') return true;
  return status.toLowerCase() === 'completed';
}

function toIsoOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toIsoOrNow(value) {
  const iso = toIsoOrNull(value);
  return iso || new Date().toISOString();
}

function normalizePrice(value) {
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0) return 0;
  return price;
}

async function loadDbFromRelationalTables(pool) {
  const [dishRes, orderRes, itemRes] = await Promise.all([
    pool.query('SELECT id, name, price, category, img, ingredients, method, updated_at FROM dishes ORDER BY id ASC'),
    pool.query('SELECT id, status, item_count, created_at, created_by_user_id, created_by_username, completed_at, completed_by_user_id, completed_by_username, order_image, updated_at FROM orders ORDER BY id DESC'),
    pool.query('SELECT order_id, line_no, dish_id, name_snapshot, category_snapshot FROM order_items ORDER BY order_id DESC, line_no ASC')
  ]);

  const dishes = dishRes.rows.map((row) => ({
    id: Number(row.id),
    name: String(row.name || '').trim(),
    price: normalizePrice(row.price),
    category: String(row.category || '未分类').trim() || '未分类',
    img: String(row.img || ''),
    ingredients: String(row.ingredients || ''),
    method: String(row.method || '')
  }));

  const allOrders = mapRowsToOrders(orderRes.rows, itemRes.rows);
  const history = allOrders.filter((order) => isCompletedStatus(order.status));
  const current = allOrders.filter((order) => !isCompletedStatus(order.status));
  const nextOrderId = allOrders.length
    ? Math.max(...allOrders.map((order) => Number(order.orderId) || 0)) + 1
    : 1;

  return validateAndNormalizeDb({
    meta: {
      version: 1,
      updatedAt: new Date().toISOString()
    },
    dishes,
    orders: {
      nextOrderId,
      current: { items: [], orders: current },
      history
    }
  });
}

function mapRowsToOrders(orderRows, itemRows) {
  const itemMap = new Map();

  itemRows.forEach((row) => {
    const key = Number(row.order_id);
    if (!itemMap.has(key)) {
      itemMap.set(key, []);
    }
    itemMap.get(key).push({
      id: row.dish_id === null || row.dish_id === undefined ? null : Number(row.dish_id),
      name: String(row.name_snapshot || '未命名菜品'),
      category: String(row.category_snapshot || '未分类')
    });
  });

  return orderRows.map((row) => {
    const orderId = Number(row.id);
    const createdBy = row.created_by_user_id
      ? {
        id: Number(row.created_by_user_id),
        username: String(row.created_by_username || '')
      }
      : undefined;
    const completedBy = row.completed_by_user_id
      ? {
        id: Number(row.completed_by_user_id),
        username: String(row.completed_by_username || '')
      }
      : undefined;

    const order = {
      orderId,
      createdAt: toIsoOrNow(row.created_at),
      itemCount: Number.isFinite(Number(row.item_count)) ? Number(row.item_count) : 0,
      items: itemMap.get(orderId) || [],
      status: String(row.status || '制作中') || '制作中'
    };

    if (createdBy) {
      order.createdBy = createdBy;
    }
    if (row.completed_at) {
      order.completedAt = toIsoOrNow(row.completed_at);
    }
    if (completedBy) {
      order.completedBy = completedBy;
    }
    if (row.order_image) {
      order.orderImage = String(row.order_image);
    }
    if (row.updated_at) {
      order.updatedAt = toIsoOrNow(row.updated_at);
    }

    return order;
  });
}

function normalizeOrders(orders) {
  if (!isObject(orders)) {
    return {
      nextOrderId: 1,
      current: { items: [], orders: [] },
      history: []
    };
  }

  const normalized = {
    nextOrderId: Number.isFinite(Number(orders.nextOrderId)) ? Number(orders.nextOrderId) : 1,
    current: isObject(orders.current) ? orders.current : { items: [], orders: [] },
    history: Array.isArray(orders.history) ? orders.history : []
  };

  if (!Array.isArray(normalized.current.items)) {
    normalized.current.items = [];
  }

  if (!Array.isArray(normalized.current.orders)) {
    normalized.current.orders = [];
  }

  if (normalized.nextOrderId < 1) {
    normalized.nextOrderId = normalized.history.length + 1;
  }

  return normalized;
}

function validateAndNormalizeDb(input) {
  if (!isObject(input)) {
    throw new Error('Invalid database structure: root must be an object');
  }

  if (!Array.isArray(input.dishes)) {
    throw new Error('Invalid database structure: dishes must be an array');
  }

  const seenIds = new Set();
  const dishes = input.dishes.map((dish, index) => {
    if (!isObject(dish)) {
      throw new Error(`Invalid dish at index ${index}: must be an object`);
    }

    const id = Number(dish.id);
    const name = String(dish.name || '').trim();
    const price = Number(dish.price);
    const category = String(dish.category || '未分类').trim() || '未分类';
    const img = String(dish.img || '').trim();
    const ingredients = String(dish.ingredients || '').trim();
    const method = String(dish.method || '').trim();

    if (!Number.isInteger(id) || id <= 0) {
      throw new Error(`Invalid dish id at index ${index}`);
    }

    if (seenIds.has(id)) {
      throw new Error(`Duplicate dish id: ${id}`);
    }
    seenIds.add(id);

    if (!name) {
      throw new Error(`Invalid dish name at index ${index}`);
    }

    if (!Number.isFinite(price) || price < 0) {
      throw new Error(`Invalid dish price at index ${index}`);
    }

    return {
      id,
      name,
      price,
      category,
      img,
      ingredients,
      method
    };
  });

  return {
    meta: isObject(input.meta) ? input.meta : {},
    dishes,
    orders: normalizeOrders(input.orders)
  };
}

async function readDb() {
  if (USE_POSTGRES) {
    const pool = getPgPool();
    await ensureAppStateTablePg(pool);
    const stateRes = await pool.query('SELECT payload FROM app_state WHERE state_key = $1 LIMIT 1', [APP_STATE_KEY]);

    if (stateRes.rows.length && stateRes.rows[0].payload) {
      return validateAndNormalizeDb(stateRes.rows[0].payload);
    }

    let bootstrapData;
    try {
      bootstrapData = await loadDbFromRelationalTables(pool);
    } catch (err) {
      // Fallback to local JSON seed if relational tables are missing.
      const raw = await fs.readFile(DB_FILE, 'utf8');
      bootstrapData = validateAndNormalizeDb(JSON.parse(raw));
    }

    await pool.query(
      'INSERT INTO app_state (state_key, payload, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at',
      [APP_STATE_KEY, JSON.stringify(bootstrapData)]
    );

    return bootstrapData;
  }

  const raw = await fs.readFile(DB_FILE, 'utf8');
  const data = JSON.parse(raw);
  return validateAndNormalizeDb(data);
}

async function ensureBackupDir() {
  await fs.mkdir(BACKUP_DIR, { recursive: true });
}

function buildSnapshotFileName(tag = 'snapshot') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeTag = String(tag || 'snapshot').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${stamp}_${safeTag}.json`;
}

async function createSnapshot(tag = 'snapshot') {
  await ensureBackupDir();
  const db = await readDb();
  const fileName = buildSnapshotFileName(tag);
  const filePath = path.join(BACKUP_DIR, fileName);
  await fs.writeFile(filePath, JSON.stringify(db, null, 2), 'utf8');
  await pruneSnapshots();
  return { fileName, filePath };
}

async function listSnapshots() {
  await ensureBackupDir();
  const items = await fs.readdir(BACKUP_DIR);
  const snapshots = [];

  for (const fileName of items) {
    if (!fileName.endsWith('.json')) continue;
    const filePath = path.join(BACKUP_DIR, fileName);
    const stat = await fs.stat(filePath);
    snapshots.push({
      fileName,
      size: stat.size,
      modifiedAt: stat.mtime.toISOString()
    });
  }

  snapshots.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return snapshots;
}

async function pruneSnapshots() {
  if (!Number.isFinite(MAX_SNAPSHOTS) || MAX_SNAPSHOTS <= 0) {
    return;
  }

  const snapshots = await listSnapshots();
  const stale = snapshots.slice(MAX_SNAPSHOTS);

  for (const item of stale) {
    const filePath = path.join(BACKUP_DIR, item.fileName);
    try {
      await fs.unlink(filePath);
    } catch (err) {
      // Ignore if file vanished before deletion.
    }
  }
}

async function restoreSnapshot(fileName) {
  if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
    throw new Error('Invalid snapshot file name');
  }

  await ensureBackupDir();
  const filePath = path.join(BACKUP_DIR, fileName);
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  const normalized = validateAndNormalizeDb(parsed);
  await writeDb(normalized);
  return normalized;
}

async function writeDb(nextData) {
  const validated = validateAndNormalizeDb(nextData);
  const payload = {
    ...validated,
    meta: {
      ...(validated.meta || {}),
      version: 1,
      updatedAt: new Date().toISOString()
    }
  };

  if (USE_POSTGRES) {
    const pool = getPgPool();
    await ensureAppStateTablePg(pool);
    await pool.query(
      'INSERT INTO app_state (state_key, payload, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at',
      [APP_STATE_KEY, JSON.stringify(payload)]
    );
    return payload;
  }

  const tmpFile = `${DB_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(payload, null, 2), 'utf8');
  await fs.rename(tmpFile, DB_FILE);

  return payload;
}

function getNextId(dishes) {
  if (!dishes.length) return 1;
  return Math.max(...dishes.map((item) => Number(item.id) || 0)) + 1;
}

module.exports = {
  readDb,
  writeDb,
  getNextId,
  validateAndNormalizeDb,
  createSnapshot,
  listSnapshots,
  restoreSnapshot
};
