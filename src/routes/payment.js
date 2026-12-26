import { Router, urlencoded } from 'express';
import { getDb } from '../db.js';
import { wrap } from '../utils.js';
import { cancelOrder, markPaid, reserveStock } from '../orderService.js';
import { validatePayment } from '../sslcommerz.js';

const router = Router();
router.use(urlencoded({ extended: false }));

/** Returns true when the gateway confirms the full amount for this transaction. */
async function settle(body) {
  const tranId = String(body.tran_id || '');
  if (!tranId || !body.val_id) return false;
  const db = await getDb();
  const orders = await db.collection('orders').find({ tranId, method: 'online' }).toArray();
  if (!orders.length) return false;

  const result = await validatePayment(String(body.val_id));
  const expected = orders.reduce((s, o) => s + o.total, 0);
  const paid = Number(result.currency_amount ?? result.amount);
  if (!['VALID', 'VALIDATED'].includes(result.status) || result.tran_id !== tranId || !(paid >= expected - 0.01)) {
    return false;
  }

  for (const order of orders) {
    // Money arrived after the order expired or was cancelled: revive it if stock allows.
    if (order.status === 'Cancelled' && order.paymentStatus === 'Unpaid') {
      if (await reserveStock(db, order.items)) {
        await db.collection('transactions').updateOne({ orderId: order._id }, { $set: { refundDue: true } });
      } else {
        await db.collection('orders').updateOne({ _id: order._id }, { $set: { status: 'Pending' } });
      }
    }
    await markPaid(db, order, { bankTranId: result.bank_tran_id, cardType: result.card_type });
    await db.collection('carts').updateOne(
      { userId: order.customerId },
      { $pull: { items: { productId: { $in: order.items.map((i) => i.productId) } } } },
    );
  }
  return true;
}

async function abandon(body) {
  const db = await getDb();
  const orders = await db.collection('orders').find({ tranId: String(body.tran_id || ''), method: 'online' }).toArray();
  for (const order of orders) {
    if (order.paymentStatus === 'Unpaid') await cancelOrder(db, order, ['Pending']);
  }
}

// 303 turns the gateway's POST into a GET on the single-page app.
const back = (res, outcome) => res.redirect(303, `${process.env.CLIENT_URL.split(',')[0]}/payment/${outcome}`);

router.post('/success', wrap(async (req, res) => back(res, (await settle(req.body)) ? 'success' : 'fail')));
router.post('/fail', wrap(async (req, res) => { await abandon(req.body); back(res, 'fail'); }));
router.post('/cancel', wrap(async (req, res) => { await abandon(req.body); back(res, 'cancel'); }));
router.post('/ipn', wrap(async (req, res) => { await settle(req.body); res.sendStatus(200); }));

export default router;
