import { Router } from 'express';
import { fail, money, num, oid, text, wrap } from '../utils.js';
import { requireAuth } from '../auth.js';
import { cancelOrder, markPaid } from '../orderService.js';
import { dailyTotals, ordersByStatus, sum } from '../analytics.js';
import { decorate } from './catalog.js';

const router = Router();
router.use(requireAuth('manager'));

// Every query below is scoped to req.store, which comes from the database and never from the client.
router.use(wrap(async (req, res, next) => {
  req.store = await req.db.collection('stores').findOne({ managerId: req.user._id });
  if (!req.store) fail(409, 'No store is assigned to your account yet. Please contact the administrator.');
  next();
}));

router.get('/store', (req, res) => res.json(req.store));

router.get('/stats', wrap(async (req, res) => {
  const { db, store } = req;
  const products = db.collection('products');
  const scope = { storeId: store._id };
  const placed = { storeId: store._id, placed: true };
  const [total, available, low, out, byStatus, sales, daily] = await Promise.all([
    products.countDocuments(scope),
    products.countDocuments({ ...scope, stock: { $gt: 0 } }),
    products.countDocuments({ ...scope, stock: { $gt: 0, $lte: 5 } }),
    products.countDocuments({ ...scope, stock: 0 }),
    ordersByStatus(db, placed),
    sum(db, 'orders', { ...placed, paymentStatus: 'Paid', status: { $ne: 'Cancelled' } }, 'total'),
    dailyTotals(db, 'orders', { ...placed, paymentStatus: 'Paid', status: { $ne: 'Cancelled' } }, 'total'),
  ]);
  const count = (label) => byStatus.find((s) => s.label === label)?.value || 0;
  res.json({
    storeName: store.name, total, available, low, out,
    orders: byStatus.reduce((s, r) => s + r.value, 0),
    pending: count('Pending'), completed: count('Delivered'), sales, byStatus, daily,
  });
}));

router.get('/products', wrap(async (req, res) => {
  const items = await req.db.collection('products').find({ storeId: req.store._id }).sort({ createdAt: -1 }).toArray();
  res.json(await decorate(req.db, items));
}));

async function productFields(req) {
  const body = req.body;
  const price = money(num(body.price, 'Price', { min: 1 }));
  const hasDiscount = body.discountPrice !== '' && body.discountPrice != null;
  const discountPrice = hasDiscount ? money(num(body.discountPrice, 'Discounted price', { min: 1 })) : null;
  if (discountPrice !== null && discountPrice >= price) fail(400, 'Discounted price must be lower than the price');
  const stock = num(body.stock, 'Stock');
  if (!Number.isInteger(stock)) fail(400, 'Stock must be a whole number');
  const categoryId = oid(body.categoryId);
  if (!(await req.db.collection('categories').findOne({ _id: categoryId }))) fail(400, 'Unknown category');
  const image = text(body.image, 'Product image', { max: 500 });
  if (!/^(https:\/\/|\/products\/)/.test(image)) fail(400, 'Image must be an https URL');
  return {
    name: text(body.name, 'Product name', { max: 100 }),
    description: text(body.description, 'Description', { max: 1000 }),
    unit: text(body.unit, 'Unit', { max: 30 }),
    categoryId, image, price, discountPrice, stock,
    finalPrice: discountPrice ?? price,
    discountPercent: discountPrice ? Math.round((1 - discountPrice / price) * 100) : 0,
  };
}

router.post('/products', wrap(async (req, res) => {
  const product = { ...(await productFields(req)), storeId: req.store._id, createdAt: new Date() };
  const { insertedId } = await req.db.collection('products').insertOne(product);
  res.status(201).json({ ...product, _id: insertedId });
}));

router.put('/products/:id', wrap(async (req, res) => {
  const result = await req.db.collection('products').updateOne(
    { _id: oid(req.params.id), storeId: req.store._id },
    { $set: await productFields(req) },
  );
  if (!result.matchedCount) fail(404, 'Product not found in your store');
  res.json({ message: 'Product updated' });
}));

router.delete('/products/:id', wrap(async (req, res) => {
  const result = await req.db.collection('products').deleteOne({ _id: oid(req.params.id), storeId: req.store._id });
  if (!result.deletedCount) fail(404, 'Product not found in your store');
  res.json({ message: 'Product deleted' });
}));

/** Upload through the server so the image host key stays secret. */
router.post('/upload', wrap(async (req, res) => {
  if (!process.env.IMGBB_API_KEY) fail(503, 'Image upload is not configured. Paste an image URL instead.');
  const image = String(req.body.image || '').replace(/^data:image\/[\w+.-]+;base64,/, '');
  if (!image) fail(400, 'Choose an image');
  const response = await fetch(`https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`, {
    method: 'POST', body: new URLSearchParams({ image }),
  });
  const data = await response.json().catch(() => ({}));
  if (!data.success) fail(502, 'Image upload failed');
  res.json({ url: data.data.url });
}));

export const NEXT_STATUS = {
  Pending: ['Confirmed', 'Cancelled'],
  Confirmed: ['Processing', 'Cancelled'],
  Processing: ['Ready for Delivery', 'Cancelled'],
  'Ready for Delivery': ['Out for Delivery', 'Cancelled'],
  'Out for Delivery': ['Delivered', 'Cancelled'],
};

router.get('/orders', wrap(async (req, res) => {
  const orders = await req.db.collection('orders')
    .find({ storeId: req.store._id, placed: true }).sort({ createdAt: -1 }).toArray();
  res.json(orders.map((o) => ({ ...o, nextStatuses: NEXT_STATUS[o.status] || [] })));
}));

router.patch('/orders/:id', wrap(async (req, res) => {
  const orders = req.db.collection('orders');
  const order = await orders.findOne({ _id: oid(req.params.id), storeId: req.store._id, placed: true });
  if (!order) fail(404, 'Order not found in your store');
  const { status } = req.body;
  if (!NEXT_STATUS[order.status]?.includes(status)) fail(409, `Cannot change ${order.status} to ${status}`);
  if (status === 'Cancelled') {
    if (!(await cancelOrder(req.db, order, [order.status]))) fail(409, 'Order changed, please refresh');
  } else {
    const result = await orders.updateOne({ _id: order._id, status: order.status }, { $set: { status } });
    if (!result.modifiedCount) fail(409, 'Order changed, please refresh');
    // Cash is collected on the doorstep.
    if (status === 'Delivered' && order.method === 'cod') await markPaid(req.db, order);
  }
  res.json({ message: `Order marked ${status}` });
}));

export default router;
