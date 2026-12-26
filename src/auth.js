import jwt from 'jsonwebtoken';
import { getDb, ObjectId } from './db.js';
import { fail, wrap } from './utils.js';

export const signToken = (user) =>
  jwt.sign({ id: String(user._id), v: user.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '7d' });

export const publicUser = ({ passwordHash, resetHash, resetExpires, tokenVersion, ...user }) => user;

/** Verify the bearer token, then re-read the user so deactivation and role are always current. */
export const requireAuth = (...roles) =>
  wrap(async (req, res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    if (!token) fail(401, 'Please log in');
    let payload;
    try {
      payload = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      fail(401, 'Session expired, please log in again');
    }
    const db = await getDb();
    const user = await db.collection('users').findOne({ _id: new ObjectId(payload.id) });
    if (!user || (user.tokenVersion || 0) !== payload.v) fail(401, 'Session expired, please log in again');
    if (user.active === false) fail(403, 'Your account has been deactivated');
    if (roles.length && !roles.includes(user.role)) fail(403, 'You do not have access to this resource');
    req.user = user;
    req.db = db;
    next();
  });
