import { Router } from 'express';
import crypto from 'node:crypto';
import { fail, money, oid, text, wrap } from '../utils.js';
import { requireAuth } from '../auth.js';
import { loadCart } from './cart.js';
import { cancelOrder, releaseStaleOrders, reserveStock } from '../orderService.js';
import { createGatewaySession } from '../sslcommerz.js';

const router = Router();
router.use(requireAuth('customer'));

router.post('/checkout', wrap(async (req, res) => {
  const { db, user } = req;
  const delivery = {
    name: text(req.body.name, 'Customer name', { max: 80 }),
    phone: text(req.body.phone, 'Contact number', { max: 20 }),
    address: text(req.body.address, 'Delivery address', { max: 300 }),
  };
  if (!/^\+?[\d\s-]{7,18}$/.test(delivery.phone)) fail(400, 'Enter a valid contact number');
  const method = req.body.method === 'online' ? 'online' : 'cod';

  await releaseStaleOrders(db);
  const cart = await loadCart(db, user._id);
  if (!cart.items.length) fail(400, 'Your cart is empty');

  const openStores = await db.collection('stores').find({ active: true }).toArray();
  const open = new Set(openStores.map((s) => String(s._id)));
  const closed = cart.items.find((i) => !open.has(String(i.product.storeId)));
  if (closed) fail(409, `${closed.product.name} is from a store that is currently closed`);

  const lines = cart.items.map(({ product, quantity }) => ({
    productId: product._id, storeId: product.storeId, storeName: product.storeName,
    name: product.name, image: product.image, unit: product.unit,
    price: product.price, finalPrice: product.finalPrice, quantity,
  }));
  const short = await reserveStock(db, lines);
  if (short) fail(409, `Not enough stock for ${short.name}`);

  const tranId = `GB${Date.now()}${crypto.randomBytes(6).toString('hex')}`;
  const charge = Number(process.env.DELIVERY_CHARGE || 60);
  const createdAt = new Date();

  // One order per store, so each manager only receives their own items.
  const orders = [...new Set(lines.map((l) => String(l.storeId)))].map((storeId) => {
    const items = lines.filter((l) => String(l.storeId) === storeId);
    const subtotal = money(items.reduce((s, i) => s + i.price * i.quantity, 0));
    const goods = money(items.reduce((s, i) => s + i.finalPrice * i.quantity, 0));
    return {
      orderNo: `ORD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      customerId: user._id, customerName: delivery.name,
      storeId: items[0].storeId, storeName: items[0].storeName,
      items, delivery, method, tranId, createdAt,
      subtotal, discount: money(subtotal - goods), deliveryCharge: charge, total: money(goods + charge),
      status: 'Pending', paymentStatus: 'Unpaid', placed: method === 'cod',
    };
  });

  for (const order of orders) {
    order._id = (await db.collection('orders').insertOne(order)).insertedId;
    await db.collection('transactions').insertOne({
      transactionId: tranId, orderId: order._id, orderNo: order.orderNo,
      customerId: user._id, customerName: order.customerName,
      amount: order.total, method, paymentStatus: 'Unpaid', createdAt, paidAt: null,
    });
  }

  if (method === 'cod') {
    await db.collection('carts').updateOne({ userId: user._id }, { $set: { items: [] } });
    return res.status(201).json({ tranId });
  }

  try {
    const amount = money(orders.reduce((s, o) => s + o.total, 0));
    const gatewayUrl = await createGatewaySession({ tranId, amount, user, delivery });
    res.status(201).json({ tranId, gatewayUrl });
  } catch (error) {
    for (const order of orders) await cancelOrder(db, order, ['Pending']);
    throw error;
  }
}));

router.get('/', wrap(async (req, res) => {
  const orders = await req.db.collection('orders')
    .find({ customerId: req.user._id }).sort({ createdAt: -1 }).toArray();
  res.json(orders);
}));

router.get('/stats', wrap(async (req, res) => {
  const orders = req.db.collection('orders');
  const [byStatus, recent] = await Promise.all([
    orders.aggregate([
      { $match: { customerId: req.user._id } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).toArray(),
    orders.find({ customerId: req.user._id }).sort({ createdAt: -1 }).limit(5).toArray(),
  ]);
  const count = (status) => byStatus.find((s) => s._id === status)?.count || 0;
  const total = byStatus.reduce((s, r) => s + r.count, 0);
  res.json({
    total,
    pending: total - count('Delivered') - count('Cancelled'),
    completed: count('Delivered'),
    cancelled: count('Cancelled'),
    byStatus: byStatus.map((s) => ({ label: s._id, value: s.count })),
    recent,
  });
}));

router.patch('/:id/cancel', wrap(async (req, res) => {
  const order = await req.db.collection('orders').findOne({ _id: oid(req.params.id), customerId: req.user._id });
  if (!order) fail(404, 'Order not found');
  if (!(await cancelOrder(req.db, order, ['Pending', 'Confirmed']))) {
    fail(409, 'This order can no longer be cancelled');
  }
  res.json({ message: 'Order cancelled' });
}));

export default router;
