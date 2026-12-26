/** Creates the admin, two managers, stores, categories and sample products. Safe to re-run. */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { getDb } from './src/db.js';
import { passwordProblem } from './src/utils.js';
import { catalogue, categories } from './src/sampleData.js';

const env = process.env;
for (const key of ['SEED_ADMIN_PASSWORD', 'SEED_MANAGER_PASSWORD']) {
  const problem = passwordProblem(env[key]);
  if (problem) throw new Error(`${key}: ${problem}`);
}

const db = await getDb();

async function user(name, email, role, password) {
  await db.collection('users').updateOne(
    { email },
    { $setOnInsert: { name, email, role, photo: '', active: true, createdAt: new Date(), passwordHash: await bcrypt.hash(password, 10) } },
    { upsert: true },
  );
  return (await db.collection('users').findOne({ email }))._id;
}

await user('GreenBasket Admin', env.SEED_ADMIN_EMAIL, 'admin', env.SEED_ADMIN_PASSWORD);
const first = await user('Store Manager', env.SEED_MANAGER_EMAIL, 'manager', env.SEED_MANAGER_PASSWORD);
const second = await user('Second Manager', `second.${env.SEED_MANAGER_EMAIL}`, 'manager', env.SEED_MANAGER_PASSWORD);

async function upsert(collection, filter, doc) {
  await db.collection(collection).updateOne(filter, { $setOnInsert: doc }, { upsert: true });
  return (await db.collection(collection).findOne(filter))._id;
}

const categoryIds = {};
for (const name of categories) categoryIds[name] = await upsert('categories', { name }, { name });

const stores = [
  { name: 'Fresh Corner', area: 'Dhanmondi, Dhaka', phone: '01700000001', description: 'Farm vegetables, fruit and dairy.', managerId: first },
  { name: 'Daily Pantry', area: 'Uttara, Dhaka', phone: '01700000002', description: 'Staples, bakery and household basics.', managerId: second },
];
const storeIds = [];
for (const store of stores) {
  storeIds.push(await upsert('stores', { name: store.name }, { ...store, active: true, createdAt: new Date() }));
}

for (const [name, category, unit, price, discountPrice, stock, store, slug, description] of catalogue) {
  await upsert('products', { name, storeId: storeIds[store] }, {
    name, unit, price, discountPrice, stock, description,
    storeId: storeIds[store], categoryId: categoryIds[category], image: `/products/${slug}.svg`,
    finalPrice: discountPrice ?? price,
    discountPercent: discountPrice ? Math.round((1 - discountPrice / price) * 100) : 0,
    createdAt: new Date(),
  });
}

console.log('Seed complete.');
process.exit(0);
