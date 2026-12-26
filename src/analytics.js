/** MongoDB aggregation pipelines behind the dashboard charts. */

export async function ordersByStatus(db, match) {
  const rows = await db.collection('orders').aggregate([
    { $match: match },
    { $group: { _id: '$status', count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]).toArray();
  return rows.map((r) => ({ label: r._id, value: r.count }));
}

export async function dailyTotals(db, collection, match, field, days = 7) {
  const since = new Date(Date.now() - (days - 1) * 86400000);
  since.setUTCHours(0, 0, 0, 0);
  const rows = await db.collection(collection).aggregate([
    { $match: { ...match, paidAt: { $gte: since } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$paidAt' } }, total: { $sum: `$${field}` } } },
  ]).toArray();
  const byDay = new Map(rows.map((r) => [r._id, r.total]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(since.getTime() + i * 86400000).toISOString().slice(0, 10);
    return { label: day.slice(5), value: byDay.get(day) || 0 };
  });
}

export async function sum(db, collection, match, field) {
  const [row] = await db.collection(collection).aggregate([
    { $match: match },
    { $group: { _id: null, total: { $sum: `$${field}` } } },
  ]).toArray();
  return row?.total || 0;
}
