# GreenBasket API

Express + MongoDB backend for the GreenBasket smart grocery marketplace and delivery system.

Live API URL: https://greenbasket-server-flim.vercel.app

## Key features
- Custom JWT authentication with admin, store manager and customer roles; Google sign-in; password reset
- Store-scoped product and order management
- Search, filtering, sorting and pagination
- Server-side cart pricing, atomic stock reservation, per-store order splitting
- SSLCommerz payments with server-to-server validation and IPN
- Dashboard analytics with MongoDB aggregation pipelines
- Gemini grocery assistant with per-user rate limit

## npm packages
express, mongodb, jsonwebtoken, bcryptjs, cors, dotenv

## Run locally
```bash
npm install
cp .env.example .env   # fill in values
npm run seed
npm run dev
```

## Deploy (Vercel)
Import the repository, add every variable from `.env.example` in Project Settings, set `NODE_ENV=production`,
`SERVER_URL` to the deployed API URL and `CLIENT_URL` to the deployed site (no trailing slashes).
In MongoDB Atlas allow network access from `0.0.0.0/0`.

## API overview
| Area | Routes |
|---|---|
| Auth | `POST /api/auth/{register,login,google,forgot-password,reset-password}`, `GET/PATCH /api/auth/me` |
| Catalogue | `GET /api/products`, `/api/products/:id`, `/api/categories`, `/api/stores` |
| Cart | `GET/POST /api/cart`, `PATCH/DELETE /api/cart/:productId` |
| Orders | `POST /api/orders/checkout`, `GET /api/orders`, `/api/orders/stats`, `PATCH /api/orders/:id/cancel` |
| Payment | `POST /api/payment/{success,fail,cancel,ipn}` |
| Manager | `/api/manager/{store,stats,products,orders,upload}` |
| Admin | `/api/admin/{stats,users,transactions,orders,stores,categories}` |
| Assistant | `POST /api/ai/chat` |
