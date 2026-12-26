import { MongoClient, ObjectId } from 'mongodb';

let promise;

/** Cached connection so serverless invocations reuse one client. */
export function getDb() {
  if (!promise) {
    const client = new MongoClient(process.env.MONGODB_URI);
    promise = client
      .connect()
      .then(async () => {
        const db = client.db(process.env.DB_NAME || 'greenbasket');
        await Promise.all([
          db.collection('users').createIndex({ email: 1 }, { unique: true }),
          db.collection('carts').createIndex({ userId: 1 }, { unique: true }),
          db.collection('products').createIndex({ storeId: 1 }),
          db.collection('orders').createIndex({ customerId: 1 }),
          db.collection('orders').createIndex({ tranId: 1 }),
          db.collection('ai_usage').createIndex({ key: 1 }, { unique: true }),
        ]);
        return db;
      })
      .catch((error) => {
        promise = undefined;
        throw error;
      });
  }
  return promise;
}

export { ObjectId };
