const express = require('express');
const { readDb, writeDb, getNextId } = require('../storage/db');
const { sendEvent } = require('../realtime');

const router = express.Router();
const MAX_NAME_LENGTH = 40;
const MAX_CATEGORY_LENGTH = 20;
const MAX_INGREDIENTS_LENGTH = 2000;
const MAX_METHOD_LENGTH = 4000;
const MAX_IMAGE_BYTES = Number(process.env.MAX_IMAGE_BYTES || 2 * 1024 * 1024);

function isValidId(id) {
  return Number.isInteger(id) && id > 0;
}

function estimateBase64Bytes(base64Body) {
  const len = base64Body.length;
  const padding = base64Body.endsWith('==') ? 2 : (base64Body.endsWith('=') ? 1 : 0);
  return Math.floor((len * 3) / 4) - padding;
}

function validateImage(img) {
  if (!img) return null;

  const match = img.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
  if (!match) {
    return 'img must be a base64 data URL image';
  }

  const bytes = estimateBase64Bytes(match[2]);
  if (bytes > MAX_IMAGE_BYTES) {
    return `img too large, max ${MAX_IMAGE_BYTES} bytes`;
  }

  return null;
}

function normalizeDish(body) {
  return {
    name: String(body.name || '').trim(),
    price: Number(body.price),
    category: String(body.category || '未分类').trim() || '未分类',
    img: String(body.img || '').trim(),
    ingredients: String(body.ingredients || '').trim(),
    method: String(body.method || '').trim()
  };
}

function validateDish(dish) {
  if (!dish.name) return 'name is required';
  if (dish.name.length > MAX_NAME_LENGTH) return `name too long (max ${MAX_NAME_LENGTH})`;
  if (dish.category.length > MAX_CATEGORY_LENGTH) return `category too long (max ${MAX_CATEGORY_LENGTH})`;
  if (dish.ingredients.length > MAX_INGREDIENTS_LENGTH) return `ingredients too long (max ${MAX_INGREDIENTS_LENGTH})`;
  if (dish.method.length > MAX_METHOD_LENGTH) return `method too long (max ${MAX_METHOD_LENGTH})`;
  if (!Number.isFinite(dish.price) || dish.price < 0) return 'price must be a non-negative number';
  const imgError = validateImage(dish.img);
  if (imgError) return imgError;
  return null;
}

router.get('/', async (req, res) => {
  try {
    const db = await readDb();
    const { category } = req.query;

    if (category && category !== 'all') {
      return res.json(db.dishes.filter((item) => item.category === category));
    }

    return res.json(db.dishes);
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!isValidId(id)) {
      return res.status(400).json({ message: 'Invalid dish id' });
    }

    const db = await readDb();
    const dish = db.dishes.find((item) => item.id === id);

    if (!dish) {
      return res.status(404).json({ message: 'Dish not found' });
    }

    return res.json(dish);
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const db = await readDb();
    const incoming = normalizeDish(req.body);
    const error = validateDish(incoming);

    if (error) {
      return res.status(400).json({ message: error });
    }

    const dish = {
      id: getNextId(db.dishes),
      ...incoming
    };

    const nextDb = {
      ...db,
      dishes: [...db.dishes, dish]
    };

    await writeDb(nextDb);
    sendEvent('dishes.changed', { action: 'created', dishId: dish.id });
    return res.status(201).json(dish);
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!isValidId(id)) {
      return res.status(400).json({ message: 'Invalid dish id' });
    }

    const db = await readDb();
    const index = db.dishes.findIndex((item) => item.id === id);

    if (index === -1) {
      return res.status(404).json({ message: 'Dish not found' });
    }

    const updated = {
      ...db.dishes[index],
      ...normalizeDish(req.body)
    };

    const error = validateDish(updated);
    if (error) {
      return res.status(400).json({ message: error });
    }

    const nextDishes = [...db.dishes];
    nextDishes[index] = updated;

    await writeDb({ ...db, dishes: nextDishes });
    sendEvent('dishes.changed', { action: 'updated', dishId: updated.id });
    return res.json(updated);
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!isValidId(id)) {
      return res.status(400).json({ message: 'Invalid dish id' });
    }

    const db = await readDb();
    const exists = db.dishes.some((item) => item.id === id);

    if (!exists) {
      return res.status(404).json({ message: 'Dish not found' });
    }

    const nextDishes = db.dishes.filter((item) => item.id !== id);
    await writeDb({ ...db, dishes: nextDishes });
    sendEvent('dishes.changed', { action: 'deleted', dishId: id });

    return res.status(204).send();
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

module.exports = router;
