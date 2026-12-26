import { Router } from 'express';
import { fail, oid, text, wrap } from '../utils.js';
import { publicUser, requireAuth } from '../auth.js';
import { dailyTotals, ordersByStatus, sum } from '../analytics.js';

const router = Router();
router.use(requireAuth('admin'));

const REVENUE = { paymentStatus: 'Paid', refundDue: { $ne: true } };

router.get('/stats', wrap(async (req, res) => {
  const { db } = req;
  const count = (name, filter = {}) => db.collection(name).countDocuments(filter);
  const [customers, managers, stores, products, byStatus, revenue, daily] = await Promise.all([
    count('users', { role: 'customer' }),
    count('users', { role: 'manager' }),
    count('stores'),
    count('products'),
    ordersByStatus(db, { placed: true }),
    sum(db, 'transactions', REVENUE, 'amount'),
    dailyTotals(db, 'transactions', REVENUE, 'amount'),
  ]);
  const of = (label) => byStatus.find((s) => s.label === label)?.value || 0;
  res.json({
    customers, managers, stores, products, revenue, daily, byStatus,
    orders: byStatus.reduce((s, r) => s + r.value, 0),
    pending: of('Pending'), delivered: of('Delivered'),
  });
}));

router.get('/users', wrap(async (req, res) => {
  const filter = ['customer', 'manager'].includes(req.query.role) ? { role: req.query.role } : {};
  const users = await req.db.collection('users').find(filter).sort({ createdAt: -1 }).toArray();
  res.json(users.map(publicUser));
}));

router.patch('/users/:id', wrap(async (req, res) => {
  const result = await req.db.collection('users').updateOne(
    { _id: oid(req.params.id), role: { $ne: 'admin' } },
    { $set: { active: req.body.active === true } },
  );
  if (!result.matchedCount) fail(404, 'User not found');
  res.json({ message: req.body.active === true ? 'Account activated' : 'Account deactivated' });
}));

router.get('/transactions', wrap(async (req, res) => {
  const filter = ['Paid', 'Unpaid'].includes(req.query.status) ? { paymentStatus: req.query.status } : {};
  res.json(await req.db.collection('transactions').find(filter).sort({ createdAt: -1 }).toArray());
}));

router.get('/orders', wrap(async (req, res) => {
  res.json(await req.db.collection('orders').find({ placed: true }).sort({ createdAt: -1 }).toArray());
}));

async function storeFields(req, currentId) {
  const body = req.body;
  let managerId = null;
  if (body.managerId) {
    managerId = oid(body.managerId);
    if (!(await req.db.collection('users').findOne({ _id: managerId, role: 'manager' }))) fail(400, 'Unknown manager');
    const other = await req.db.collection('stores').findOne({ managerId });
    if (other && String(other._id) !== String(currentId)) fail(409, `That manager already runs ${other.name}`);
  }
  return {
    name: text(body.name, 'Store name', { max: 80 }),
    area: text(body.area, 'Area', { max: 120 }),
    phone: text(body.phone, 'Phone', { max: 20, required: false }),
    description: text(body.description, 'Description', { max: 500, required: false }),
    active: body.active !== false,
    managerId,
  };
}

router.get('/stores', wrap(async (req, res) => {
  res.json(await req.db.collection('stores').find({}).sort({ name: 1 }).toArray());
}));

router.post('/stores', wrap(async (req, res) => {
  await req.db.collection('stores').insertOne({ ...(await storeFields(req)), createdAt: new Date() });
  res.status(201).json({ message: 'Store created' });
}));

router.put('/stores/:id', wrap(async (req, res) => {
  const _id = oid(req.params.id);
  const result = await req.db.collection('stores').updateOne({ _id }, { $set: await storeFields(req, _id) });
  if (!result.matchedCount) fail(404, 'Store not found');
  res.json({ message: 'Store updated' });
}));

router.delete('/stores/:id', wrap(async (req, res) => {
  const storeId = oid(req.params.id);
  if (await req.db.collection('products').countDocuments({ storeId })) {
    fail(409, 'This store still has products. Deactivate it instead.');
  }
  await req.db.collection('stores').deleteOne({ _id: storeId });
  res.json({ message: 'Store deleted' });
}));

router.post('/categories', wrap(async (req, res) => {
  const name = text(req.body.name, 'Category name', { max: 40 });
  const all = await req.db.collection('categories').find({}).toArray();
  if (all.some((c) => c.name.toLowerCase() === name.toLowerCase())) fail(409, 'Category already exists');
  await req.db.collection('categories').insertOne({ name });
  res.status(201).json({ message: 'Category added' });
}));

router.delete('/categories/:id', wrap(async (req, res) => {
  const categoryId = oid(req.params.id);
  if (await req.db.collection('products').countDocuments({ categoryId })) fail(409, 'Category is in use');
  await req.db.collection('categories').deleteOne({ _id: categoryId });
  res.json({ message: 'Category deleted' });
}));

export default router;
