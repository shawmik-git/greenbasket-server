import { Router } from 'express';
import { getDb } from '../db.js';
import { escapeRegex, fail, oid, wrap } from '../utils.js';
import { requireAuth } from '../auth.js';

const router = Router();

const activeStores = (db) => db.collection('stores').find({ active: true }).toArray();

/** Attach store and category names to product documents. */
export async function decorate(db, products) {
  const [stores, categories] = await Promise.all([
    db.collection('stores').find({}).toArray(),
    db.collection('categories').find({}).toArray(),
  ]);
  const storeMap = new Map(stores.map((s) => [String(s._id), s]));
  const categoryMap = new Map(categories.map((c) => [String(c._id), c.name]));
  return products.map((p) => ({
    ...p,
    storeName: storeMap.get(String(p.storeId))?.name || 'Unknown store',
    categoryName: categoryMap.get(String(p.categoryId)) || 'Uncategorised',
  }));
}

router.get('/categories', wrap(async (req, res) => {
  const db = await getDb();
  res.json(await db.collection('categories').find({}).sort({ name: 1 }).toArray());
}));

router.get('/stores', wrap(async (req, res) => {
  const db = await getDb();
  const stores = await activeStores(db);
  res.json(stores.map(({ _id, name, area, description }) => ({ _id, name, area, description })));
}));

const SORTS = {
  newest: { createdAt: -1, _id: -1 },
  priceAsc: { finalPrice: 1, _id: 1 },
  priceDesc: { finalPrice: -1, _id: 1 },
  discount: { discountPercent: -1, _id: 1 },
  name: { name: 1, _id: 1 },
};

/** Search, filter, sort and paginate the catalogue. */
router.get('/products', wrap(async (req, res) => {
  const db = await getDb();
  const { q, category, store, min, max, inStock, sale, sort } = req.query;
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(48, Math.max(1, Number.parseInt(req.query.limit, 10) || 12));

  const openIds = (await activeStores(db)).map((s) => s._id);
  const filter = { storeId: { $in: openIds } };
  if (store) {
    const wanted = oid(store);
    filter.storeId = { $in: openIds.filter((id) => String(id) === String(wanted)) };
  }
  if (category) filter.categoryId = oid(category);
  if (typeof q === 'string' && q.trim()) {
    const pattern = { $regex: escapeRegex(q.trim().slice(0, 60)), $options: 'i' };
    filter.$or = [{ name: pattern }, { description: pattern }];
  }
  if (Number(min) > 0 || Number(max) > 0) {
    filter.finalPrice = {};
    if (Number(min) > 0) filter.finalPrice.$gte = Number(min);
    if (Number(max) > 0) filter.finalPrice.$lte = Number(max);
  }
  if (inStock === 'true') filter.stock = { $gt: 0 };
  if (sale === 'true') filter.discountPercent = { $gt: 0 };

  const collection = db.collection('products');
  const [items, total] = await Promise.all([
    collection.find(filter).sort(SORTS[sort] || SORTS.newest).skip((page - 1) * limit).limit(limit).toArray(),
    collection.countDocuments(filter),
  ]);
  res.json({ items: await decorate(db, items), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));

router.get('/products/:id', requireAuth(), wrap(async (req, res) => {
  const product = await req.db.collection('products').findOne({ _id: oid(req.params.id) });
  const store = product && (await req.db.collection('stores').findOne({ _id: product.storeId }));
  if (!product || !store?.active) fail(404, 'Product not found');
  const [decorated] = await decorate(req.db, [product]);
  res.json({ ...decorated, store: { name: store.name, area: store.area, description: store.description, phone: store.phone } });
}));

export default router;
