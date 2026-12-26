import 'dotenv/config';
import app from './src/app.js';

if (!process.env.VERCEL) {
  const port = process.env.PORT || 5000;
  app.listen(port, () => console.log(`GreenBasket API on port ${port}`));
}

export default app;
