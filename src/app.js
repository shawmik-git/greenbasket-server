import express from 'express';
import cors from 'cors';
import auth from './routes/auth.js';
import catalog from './routes/catalog.js';
import cart from './routes/cart.js';
import orders from './routes/orders.js';
import payment from './routes/payment.js';
import manager from './routes/manager.js';
import admin from './routes/admin.js';
import ai from './routes/ai.js';

const app = express();
const origins = (process.env.CLIENT_URL || 'http://localhost:5173').split(',').map((o) => o.trim());

app.get('/', (req, res) => res.json({ name: 'GreenBasket API', status: 'ok' }));

// Payment callbacks are form posts from the gateway, so they sit before the CORS check.
app.use('/api/payment', payment);

app.use(cors({ origin: origins }));
app.use(express.json({ limit: '4mb' }));
app.use((req, res, next) => {
  req.body = req.body || {};
  next();
});

app.use('/api/auth', auth);
app.use('/api/cart', cart);
app.use('/api/orders', orders);
app.use('/api/manager', manager);
app.use('/api/admin', admin);
app.use('/api/ai', ai);
app.use('/api', catalog);

app.use((req, res) => res.status(404).json({ message: 'Route not found' }));

app.use((error, req, res, next) => {
  const status = error.status || 500;
  if (status === 500) console.error(error);
  res.status(status).json({ message: status === 500 ? 'Something went wrong. Please try again.' : error.message });
});

export default app;
