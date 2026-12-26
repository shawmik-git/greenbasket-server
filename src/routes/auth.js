import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { getDb } from '../db.js';
import { fail, passwordProblem, text, wrap } from '../utils.js';
import { publicUser, requireAuth, signToken } from '../auth.js';

const router = Router();
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
const session = (user) => ({ token: signToken(user), user: publicUser(user) });
const cleanEmail = (value) => {
  const email = text(value, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address');
  return email;
};

router.post('/register', wrap(async (req, res) => {
  const { password, role, photo } = req.body;
  const name = text(req.body.name, 'Name', { max: 80 });
  const email = cleanEmail(req.body.email);
  const problem = passwordProblem(password);
  if (problem) fail(400, problem);
  // Admin accounts can never be self-registered.
  if (!['customer', 'manager'].includes(role)) fail(400, 'Choose a valid role');
  const db = await getDb();
  if (await db.collection('users').findOne({ email })) fail(409, 'This email is already registered');
  await db.collection('users').insertOne({
    name, email, role,
    photo: text(photo, 'Photo URL', { max: 500, required: false }),
    passwordHash: await bcrypt.hash(password, 10),
    active: true, createdAt: new Date(),
  });
  res.status(201).json({ message: 'Registration successful. Please log in.' });
}));

router.post('/login', wrap(async (req, res) => {
  const db = await getDb();
  const user = await db.collection('users').findOne({ email: cleanEmail(req.body.email) });
  const ok = user?.passwordHash && (await bcrypt.compare(String(req.body.password || ''), user.passwordHash));
  if (!ok) fail(401, 'Wrong email or password');
  if (user.active === false) fail(403, 'Your account has been deactivated');
  res.json(session(user));
}));

router.post('/google', wrap(async (req, res) => {
  const credential = text(req.body.credential, 'Google credential', { max: 4000 });
  const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  const profile = await response.json();
  if (!response.ok || profile.aud !== process.env.GOOGLE_CLIENT_ID || String(profile.email_verified) !== 'true') {
    fail(401, 'Google sign-in failed');
  }
  const db = await getDb();
  const users = db.collection('users');
  const email = profile.email.toLowerCase();
  let user = await users.findOne({ email });
  if (!user) {
    const role = req.body.role === 'manager' ? 'manager' : 'customer';
    user = {
      name: profile.name || email, email, role, photo: profile.picture || '',
      google: true, active: true, createdAt: new Date(),
    };
    user._id = (await users.insertOne(user)).insertedId;
  } else if (!user.google) {
    // The email was never verified at registration, so drop that password before linking.
    const tokenVersion = (user.tokenVersion || 0) + 1;
    await users.updateOne({ _id: user._id }, { $set: { google: true, tokenVersion }, $unset: { passwordHash: '' } });
    user = { ...user, google: true, tokenVersion };
  }
  if (user.active === false) fail(403, 'Your account has been deactivated');
  res.json(session(user));
}));

router.post('/forgot-password', wrap(async (req, res) => {
  const email = cleanEmail(req.body.email);
  const db = await getDb();
  const user = await db.collection('users').findOne({ email });
  if (user) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.collection('users').updateOne(
      { _id: user._id },
      { $set: { resetHash: sha(token), resetExpires: new Date(Date.now() + 30 * 60 * 1000) } },
    );
    const link = `${process.env.CLIENT_URL.split(',')[0]}/reset-password?token=${token}`;
    if (process.env.RESEND_API_KEY) {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: process.env.MAIL_FROM, to: email, subject: 'Reset your GreenBasket password',
          text: `Reset your password within 30 minutes: ${link}`,
        }),
      });
    } else if (process.env.NODE_ENV !== 'production') {
      console.log('Password reset link:', link);
    }
  }
  // Same answer either way, so the form cannot be used to discover accounts.
  res.json({ message: 'If that email is registered, a reset link has been sent.' });
}));

router.post('/reset-password', wrap(async (req, res) => {
  const problem = passwordProblem(req.body.password);
  if (problem) fail(400, problem);
  const db = await getDb();
  const user = await db.collection('users').findOne({
    resetHash: sha(String(req.body.token || '')), resetExpires: { $gt: new Date() },
  });
  if (!user) fail(400, 'This reset link is invalid or expired');
  await db.collection('users').updateOne(
    { _id: user._id },
    {
      $set: { passwordHash: await bcrypt.hash(req.body.password, 10), tokenVersion: (user.tokenVersion || 0) + 1 },
      $unset: { resetHash: '', resetExpires: '' },
    },
  );
  res.json({ message: 'Password updated. Please log in.' });
}));

router.get('/me', requireAuth(), (req, res) => res.json(publicUser(req.user)));

router.patch('/me', requireAuth(), wrap(async (req, res) => {
  const update = {
    name: text(req.body.name, 'Name', { max: 80 }),
    photo: text(req.body.photo, 'Photo URL', { max: 500, required: false }),
    phone: text(req.body.phone, 'Phone', { max: 20, required: false }),
    address: text(req.body.address, 'Address', { max: 300, required: false }),
  };
  await req.db.collection('users').updateOne({ _id: req.user._id }, { $set: update });
  res.json(publicUser({ ...req.user, ...update }));
}));

export default router;
