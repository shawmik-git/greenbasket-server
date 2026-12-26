import { fail } from './utils.js';

const host = () =>
  process.env.SSL_LIVE === 'true' ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com';

export async function createGatewaySession({ tranId, amount, user, delivery }) {
  const { SSL_STORE_ID, SSL_STORE_PASSWORD, SERVER_URL } = process.env;
  if (!SSL_STORE_ID || !SSL_STORE_PASSWORD) fail(503, 'Online payment is not configured. Choose Cash on Delivery.');
  const callback = `${SERVER_URL}/api/payment`;
  const body = new URLSearchParams({
    store_id: SSL_STORE_ID, store_passwd: SSL_STORE_PASSWORD,
    total_amount: amount.toFixed(2), currency: 'BDT', tran_id: tranId,
    success_url: `${callback}/success`, fail_url: `${callback}/fail`,
    cancel_url: `${callback}/cancel`, ipn_url: `${callback}/ipn`,
    cus_name: delivery.name, cus_email: user.email, cus_add1: delivery.address,
    cus_city: 'Dhaka', cus_country: 'Bangladesh', cus_phone: delivery.phone,
    shipping_method: 'NO', product_name: 'Groceries', product_category: 'Grocery', product_profile: 'general',
  });
  const response = await fetch(`${host()}/gwprocess/v4/api.php`, { method: 'POST', body });
  const data = await response.json().catch(() => ({}));
  if (data.status !== 'SUCCESS' || !data.GatewayPageURL) fail(502, 'Could not start the payment. Please try again.');
  return data.GatewayPageURL;
}

/** Never trust the browser redirect: confirm the payment with SSLCommerz. */
export async function validatePayment(valId) {
  const query = new URLSearchParams({
    val_id: valId, store_id: process.env.SSL_STORE_ID, store_passwd: process.env.SSL_STORE_PASSWORD, format: 'json',
  });
  const response = await fetch(`${host()}/validator/api/validationserverAPI.php?${query}`);
  return response.json();
}
