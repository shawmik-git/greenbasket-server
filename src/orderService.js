/** Stock and order state changes shared by customers, managers and payment callbacks. */

export async function reserveStock(db, items) {
  const taken = [];
  for (const item of items) {
    // The stock condition makes the decrement safe when two people buy at once.
    const result = await db.collection('products').updateOne(
      { _id: item.productId, stock: { $gte: item.quantity } },
      { $inc: { stock: -item.quantity } },
    );
    if (!result.modifiedCount) {
      await releaseStock(db, taken);
      return item;
    }
    taken.push(item);
  }
  return null;
}

export async function releaseStock(db, items) {
  for (const item of items) {
    await db.collection('products').updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } });
  }
}

export async function cancelOrder(db, order, allowedStatuses, extra = {}) {
  const result = await db.collection('orders').updateOne(
    { _id: order._id, status: { $in: allowedStatuses } },
    { $set: { status: 'Cancelled', cancelledAt: new Date(), ...extra } },
  );
  if (!result.modifiedCount) return false;
  await releaseStock(db, order.items);
  if (order.paymentStatus === 'Paid') {
    await db.collection('transactions').updateOne({ orderId: order._id }, { $set: { refundDue: true } });
  }
  return true;
}

/** Cancel online orders that were never paid, returning their stock. */
export async function releaseStaleOrders(db) {
  const stale = await db.collection('orders').find({
    method: 'online', placed: false, status: 'Pending',
    createdAt: { $lt: new Date(Date.now() - 30 * 60 * 1000) },
  }).toArray();
  for (const order of stale) await cancelOrder(db, order, ['Pending']);
}

export async function markPaid(db, order, gateway = {}) {
  const paidAt = new Date();
  const result = await db.collection('orders').updateOne(
    { _id: order._id, paymentStatus: 'Unpaid' },
    { $set: { paymentStatus: 'Paid', placed: true, paidAt } },
  );
  if (!result.modifiedCount) return;
  await db.collection('transactions').updateOne(
    { orderId: order._id },
    { $set: { paymentStatus: 'Paid', paidAt, ...gateway } },
  );
}
