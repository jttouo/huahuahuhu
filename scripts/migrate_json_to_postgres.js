const fs = require('fs/promises');
const path = require('path');
const { Client } = require('pg');

const backendRoot = path.join(__dirname, '..');
const menuPath = path.join(backendRoot, 'storage', 'menu.json');
const usersPath = path.join(backendRoot, 'storage', 'users.json');
const schemaPath = path.join(backendRoot, 'sql', 'schema.postgres.sql');

function toIsoOrNow(value) {
  if (!value) return new Date().toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function toIsoOrNull(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function normalizeRole(role) {
  return String(role || '').toLowerCase() === 'admin' ? 'admin' : 'user';
}

function statusText(raw) {
  const s = String(raw || '').trim();
  if (!s) return '制作中';
  if (s.toLowerCase() === 'completed') return '已完成';
  return s;
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

function mergeOrders(menuDb) {
  const map = new Map();
  const currentOrders = Array.isArray(menuDb.orders?.current?.orders) ? menuDb.orders.current.orders : [];
  const historyOrders = Array.isArray(menuDb.orders?.history) ? menuDb.orders.history : [];

  for (const order of currentOrders) {
    if (!order || !Number.isInteger(Number(order.orderId))) continue;
    map.set(Number(order.orderId), order);
  }

  for (const order of historyOrders) {
    if (!order || !Number.isInteger(Number(order.orderId))) continue;
    map.set(Number(order.orderId), order);
  }

  return Array.from(map.values()).sort((a, b) => Number(a.orderId) - Number(b.orderId));
}

function buildUserMap(usersDb, orders) {
  const userMap = new Map();
  const sourceUsers = Array.isArray(usersDb.users) ? usersDb.users : [];

  for (const u of sourceUsers) {
    if (!u || !Number.isInteger(Number(u.id))) continue;
    userMap.set(Number(u.id), {
      id: Number(u.id),
      username: String(u.username || `user_${u.id}`),
      salt: String(u.salt || ''),
      passwordHash: String(u.passwordHash || ''),
      role: normalizeRole(u.role),
      createdAt: toIsoOrNow(u.createdAt)
    });
  }

  const ensureFromOrderRef = (ref) => {
    if (!ref || !Number.isInteger(Number(ref.id))) return;
    const id = Number(ref.id);
    if (userMap.has(id)) return;
    userMap.set(id, {
      id,
      username: String(ref.username || `imported_user_${id}`),
      salt: '',
      passwordHash: '',
      role: 'user',
      createdAt: new Date().toISOString()
    });
  };

  for (const o of orders) {
    ensureFromOrderRef(o.createdBy);
    ensureFromOrderRef(o.completedBy);
  }

  return userMap;
}

async function run() {
  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const sslEnabled = String(process.env.DATABASE_SSL || 'true').toLowerCase() !== 'false';
  const client = new Client({
    connectionString: databaseUrl,
    ssl: sslEnabled ? { rejectUnauthorized: false } : false
  });

  const [menuDb, usersDb, schemaSql] = await Promise.all([
    readJson(menuPath),
    readJson(usersPath),
    fs.readFile(schemaPath, 'utf8')
  ]);

  const orders = mergeOrders(menuDb);
  const dishes = Array.isArray(menuDb.dishes) ? menuDb.dishes : [];
  const userMap = buildUserMap(usersDb, orders);

  await client.connect();

  try {
    await client.query(schemaSql);
    await client.query('BEGIN');

    await client.query('TRUNCATE TABLE auth_sessions, order_items, orders, dishes, users RESTART IDENTITY CASCADE');

    for (const u of userMap.values()) {
      await client.query(
        `INSERT INTO users (id, username, salt, password_hash, role, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [u.id, u.username, u.salt, u.passwordHash, u.role, u.createdAt]
      );
    }

    for (const d of dishes) {
      if (!Number.isInteger(Number(d.id))) continue;
      await client.query(
        `INSERT INTO dishes (id, name, price, category, img, ingredients, method, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          Number(d.id),
          String(d.name || `菜品_${d.id}`),
          Number.isFinite(Number(d.price)) ? Number(d.price) : 0,
          String(d.category || '未分类'),
          String(d.img || ''),
          String(d.ingredients || ''),
          String(d.method || ''),
          toIsoOrNow(menuDb.meta?.updatedAt)
        ]
      );
    }

    for (const o of orders) {
      const orderId = Number(o.orderId);
      const items = Array.isArray(o.items) ? o.items : [];

      await client.query(
        `INSERT INTO orders (
           id, status, item_count, created_at, created_by_user_id, created_by_username,
           completed_at, completed_by_user_id, completed_by_username, order_image, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          orderId,
          statusText(o.status),
          Number.isInteger(Number(o.itemCount)) ? Number(o.itemCount) : items.length,
          toIsoOrNow(o.createdAt),
          Number.isInteger(Number(o.createdBy?.id)) ? Number(o.createdBy.id) : null,
          o.createdBy?.username ? String(o.createdBy.username) : null,
          toIsoOrNull(o.completedAt),
          Number.isInteger(Number(o.completedBy?.id)) ? Number(o.completedBy.id) : null,
          o.completedBy?.username ? String(o.completedBy.username) : null,
          String(o.orderImage || ''),
          toIsoOrNull(o.updatedAt)
        ]
      );

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i] || {};
        await client.query(
          `INSERT INTO order_items (order_id, line_no, dish_id, name_snapshot, category_snapshot, qty)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            orderId,
            i + 1,
            Number.isInteger(Number(item.id)) ? Number(item.id) : null,
            String(item.name || '未命名菜品'),
            String(item.category || '未分类'),
            1
          ]
        );
      }
    }

    const maxUserId = Math.max(1, ...Array.from(userMap.values()).map((u) => Number(u.id) || 1));
    const maxDishId = Math.max(1, ...dishes.map((d) => Number(d.id) || 1));
    const maxOrderId = Math.max(1, ...orders.map((o) => Number(o.orderId) || 1));

    await client.query("SELECT setval(pg_get_serial_sequence('users', 'id'), $1, true)", [maxUserId]);
    await client.query("SELECT setval(pg_get_serial_sequence('dishes', 'id'), $1, true)", [maxDishId]);
    await client.query("SELECT setval(pg_get_serial_sequence('orders', 'id'), $1, true)", [maxOrderId]);

    await client.query('COMMIT');

    console.log('Migration completed successfully.');
    console.log(`Users: ${userMap.size}`);
    console.log(`Dishes: ${dishes.length}`);
    console.log(`Orders: ${orders.length}`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exitCode = 1;
});
