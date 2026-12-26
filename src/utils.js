import { ObjectId } from './db.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const fail = (status, message) => {
  throw new HttpError(status, message);
};

/** Forward async errors to the Express error handler. */
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const oid = (value) => {
  if (typeof value !== 'string' || !/^[a-f\d]{24}$/i.test(value)) fail(400, 'Invalid id');
  return new ObjectId(value);
};

export const text = (value, label, { max = 200, required = true } = {}) => {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result && required) fail(400, `${label} is required`);
  if (result.length > max) fail(400, `${label} is too long`);
  return result;
};

export const num = (value, label, { min = 0 } = {}) => {
  const result = Number(value);
  if (value === '' || value === null || !Number.isFinite(result) || result < min) {
    fail(400, `${label} must be a number of at least ${min}`);
  }
  return result;
};

export const money = (value) => Math.round(value * 100) / 100;

export const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const passwordProblem = (password) => {
  if (typeof password !== 'string' || password.length < 6) return 'Password must be at least 6 characters';
  if (!/[A-Z]/.test(password)) return 'Password needs an uppercase letter';
  if (!/[a-z]/.test(password)) return 'Password needs a lowercase letter';
  return null;
};
