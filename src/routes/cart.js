import { Router } from 'express';
import { fail, money, oid, wrap } from '../utils.js';
import { requireAuth } from '../auth.js';
import { decorate } from './catalog.js';

const router = Router();
router.use(requireAuth('customer'));

/** Cart lines joined with live product data, so prices are never taken from the client. */
export async function loadCart(db, userId) {
  const cart = await db.collection('carts').findOne({ userId });
  const lines = cart?.items || [];
  const found = await db.collection('products').find({ _id: { $in: lines.map((l) => l.productId) } }).toArray();
  const products = new Map((await decorate(db, found)).map((p) => [String(p._id), p]));
  const items = lines
    .filter((l) => products.has(String(l.productId)))
    .map((l) => ({ product: products.get(String(l.productId)), quantity: l.quantity }));
  const count = items.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = money(items.reduce((sum, i) => sum + i.product.price * i.quantity, 0));
  const total = money(items.reduce((sum, i) => sum + i.product.finalPrice * i.quantity, 0));
  const storeCount = new Set(items.map((i) => String(i.product.storeId))).size;
  const deliveryCharge = storeCount * Number(process.env.DELIVERY_CHARGE || 60);
  return { items, count, subtotal, discount: money(subtotal - total), deliveryCharge, payable: money(total + deliveryCharge) };
}

async function setQuantity(db, userId, productId, quantity) {
  const product = await db.collection('products').findOne({ _id: productId });
  if (!product) fail(404, 'Product not found');
  if (quantity > product.stock) fail(409, product.stock ? `Only ${product.stock} left in stock` : 'Out of stock');
  const carts = db.collection('carts');
  const cart = await carts.findOne({ userId });
  const items = cart?.items || [];
  const line = items.find((i) => String(i.productId) === String(productId));
  if (line) line.quantity = quantity;
  else items.push({ productId, quantity });
  await carts.updateOne({ userId }, { $set: { items } }, { upsert: true });
}

router.get('/', wrap(async (req, res) => res.json(await loadCart(req.db, req.user._id))));

router.post('/', wrap(async (req, res) => {
  const productId = oid(req.body.productId);
  const cart = await req.db.collection('carts').findOne({ userId: req.user._id });
  const current = cart?.items.find((i) => String(i.productId) === String(productId))?.quantity || 0;
  await setQuantity(req.db, req.user._id, productId, current + 1);
  res.json(await loadCart(req.db, req.user._id));
}));

router.patch('/:productId', wrap(async (req, res) => {
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) fail(400, 'Quantity must be at least 1');
  await setQuantity(req.db, req.user._id, oid(req.params.productId), quantity);
  res.json(await loadCart(req.db, req.user._id));
}));

router.delete('/:productId', wrap(async (req, res) => {
  const productId = oid(req.params.productId);
  await req.db.collection('carts').updateOne({ userId: req.user._id }, { $pull: { items: { productId } } });
  res.json(await loadCart(req.db, req.user._id));
}));

export default router;
