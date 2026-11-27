import './env.mjs';
import express from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import nodemailer from 'nodemailer';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { User, Session, records, profileFields } from './models.mjs';

const { MONGODB_URI, MONGODB_DB, JWT_SECRET, WEB_ORIGINS, SMTP_URL, RESET_FROM } = process.env;
if (!MONGODB_URI || !MONGODB_DB || !JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error('Set MONGODB_URI, MONGODB_DB and a random JWT_SECRET of at least 32 characters');
}
const app = express();
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
app.use(helmet());
app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production' && !req.secure) return res.sendStatus(403);
  next();
});
const origins = new Set([
  'https://billing-platform.netlify.app',
  ...(WEB_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean),
]);
app.use(cors({ origin: (origin, done) => done(null,
  !origin || origins.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) }));
app.use(express.json({ limit: '1mb' }));
app.use('/auth', rateLimit({ windowMs: 15 * 60_000, limit: 100,
  skip: req => req.method === 'GET' && req.path === '/me',
}));
const credentialsLimit = rateLimit({ windowMs: 15 * 60_000, limit: 15 });

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(8).refine(value => Buffer.byteLength(value) <= 72);
const text = z.string().trim().max(1000);
const logo = z.union([z.literal(''), z.url().refine(value => value.startsWith('https://'))]);
const profile = z.object(Object.fromEntries(profileFields.map(field =>
  [field, (field === 'logoUrl' ? logo : text).optional()])));
const digest = value => createHash('sha256').update(value).digest('hex');
const fail = (res, status, error) => res.status(status).json({ error });
const publicUser = user => ({
  _id: user.id, email: user.email, invoiceCounter: user.invoiceCounter,
  createdAt: user.createdAt, updatedAt: user.updatedAt,
  ...Object.fromEntries(profileFields.map(field => [field, user[field]])),
});
const access = (userId, sid) => jwt.sign({ sid }, JWT_SECRET, {
  subject: String(userId), expiresIn: '15m', issuer: 'bill-store', algorithm: 'HS256',
});
async function issue(userId) {
  const refreshToken = randomBytes(32).toString('hex');
  const session = await Session.create({
    userId, digest: digest(refreshToken), expiresAt: new Date(Date.now() + 30 * 86400_000),
    purpose: 'refresh',
  });
  return { accessToken: access(userId, session.id), refreshToken };
}
async function auth(req, res, next) {
  let claims;
  try {
    claims = jwt.verify(req.get('Authorization')?.replace(/^Bearer /, ''), JWT_SECRET,
      { issuer: 'bill-store', algorithms: ['HS256'] });
  } catch {
    return fail(res, 401, 'Sign in required');
  }
  if (!await Session.exists({ _id: claims.sid, userId: claims.sub, purpose: 'refresh', expiresAt: { $gt: new Date() } })) {
    return fail(res, 401, 'Session expired');
  }
  req.userId = claims.sub;
  req.sessionId = claims.sid;
  next();
}

app.get('/health', (_, res) => res.json({ ok: true }));
app.post('/auth/signup', credentialsLimit, async (req, res) => {
  const { password: secret, ...details } = z.object({
    email, password, ownerName: text.min(1), companyName: text.min(1),
  }).parse(req.body);
  const user = await User.create({
    ...details, passwordHash: await bcrypt.hash(secret, 12), passwordChangedAt: new Date(),
  });
  res.status(201).json({ ...await issue(user.id), user: publicUser(user) });
});
app.post('/auth/login', credentialsLimit, async (req, res) => {
  const input = z.object({ email, password: z.string().min(1).max(1024) }).parse(req.body);
  const user = await User.findOne({ email: input.email }).select('+passwordHash');
  const hash = user?.passwordHash ?? '';
  const legacy = /^[a-f0-9]{64}$/.test(hash);
  const valid = legacy
    ? digest(input.password + 'mk_star_studio_salt_2026') === hash
    : /^\$2[aby]\$/.test(hash) && Buffer.byteLength(input.password) <= 72 &&
      await bcrypt.compare(input.password, hash.replace(/^\$2y\$/, '$2b$'));
  if (!valid) return fail(res, 401, 'Invalid email or password');
  if (legacy) {
    if (Buffer.byteLength(input.password) > 72) return fail(res, 401, 'Use Forgot password to set a new password');
    const result = await User.updateOne({ _id: user.id, passwordHash: hash },
      { passwordHash: await bcrypt.hash(input.password, 12) });
    if (!result.matchedCount) return fail(res, 401, 'Sign in again');
  }
  res.json({ ...await issue(user.id), user: publicUser(user) });
});
const tokenInput = z.string().regex(/^[a-f0-9]{64}$/);
app.post('/auth/refresh', async (req, res) => {
  const token = tokenInput.parse(req.body.refreshToken);
  const replacement = randomBytes(32).toString('hex');
  const session = await Session.findOneAndUpdate(
    { digest: digest(token), purpose: 'refresh', expiresAt: { $gt: new Date() } },
    { digest: digest(replacement) },
  );
  if (!session) return fail(res, 401, 'Session expired');
  res.json({ accessToken: access(session.userId, session.id), refreshToken: replacement });
});
app.post('/auth/logout', async (req, res) => {
  const token = tokenInput.parse(req.body.refreshToken);
  await Session.deleteOne({ digest: digest(token), purpose: 'refresh' });
  res.json({ ok: true });
});
app.post('/auth/forgot-password', credentialsLimit, async (req, res) => {
  const address = email.parse(req.body.email);
  if (!SMTP_URL || !RESET_FROM) return fail(res, 503, 'Password reset is temporarily unavailable');
  const user = await User.findOne({ email: address });
  if (user) {
    const token = randomBytes(32).toString('hex');
    const reset = await Session.create({
      userId: user.id, digest: digest(token), purpose: 'reset',
      expiresAt: new Date(Date.now() + 20 * 60_000),
    });
    try {
      await nodemailer.createTransport(SMTP_URL).sendMail({
        from: RESET_FROM, to: address, subject: 'Bill Store password reset',
        text: 'Enter this code on the Bill Store password reset screen within 20 minutes:\n' + token,
      });
    } catch {
      await reset.deleteOne();
      console.error('Password reset email delivery failed');
    }
  }
  res.json({ ok: true });
});
app.post('/auth/reset-password', credentialsLimit, async (req, res) => {
  const input = z.object({ token: tokenInput, password }).parse(req.body);
  const reset = await Session.findOneAndDelete({
    digest: digest(input.token), purpose: 'reset', expiresAt: { $gt: new Date() },
  });
  if (!reset) return fail(res, 400, 'Invalid or expired reset code');
  await User.updateOne({ _id: reset.userId },
    { passwordHash: await bcrypt.hash(input.password, 12), passwordChangedAt: new Date() });
  await Session.deleteMany({ userId: reset.userId });
  res.json({ ok: true });
});
app.get('/auth/me', auth, async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return fail(res, 401, 'Sign in required');
  res.json(publicUser(user));
});
app.post('/users/me/logo', auth, express.raw({ type: ['image/jpeg', 'image/png'], limit: '2mb' }), async (req, res) => {
  const bytes = req.body;
  const png = Buffer.isBuffer(bytes) && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = Buffer.isBuffer(bytes) && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpeg) return fail(res, 400, 'Choose a JPEG or PNG image');
  const version = randomBytes(12).toString('hex');
  const logoUrl = req.protocol + '://' + req.get('host') + '/users/' + req.userId + '/logo?v=' + version;
  const user = await User.findByIdAndUpdate(req.userId, {
    logoImage: bytes, logoContentType: png ? 'image/png' : 'image/jpeg', logoUrl,
  }, { returnDocument: 'after' });
  res.json(publicUser(user));
});
app.get('/users/:id/logo', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.sendStatus(404);
  const user = await User.findById(req.params.id).select('+logoImage');
  if (!user?.logoImage) return res.sendStatus(404);
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  res.set('Cache-Control', 'no-cache');
  res.type(user.logoContentType).send(user.logoImage);
});
app.put('/users/me', auth, async (req, res) => {
  const user = await User.findByIdAndUpdate(req.userId, profile.parse(req.body), { returnDocument: 'after' });
  res.json(publicUser(user));
});
app.post('/bills/next-number', auth, async (req, res) => {
  const user = await User.findByIdAndUpdate(req.userId, { $inc: { invoiceCounter: 1 } }, { returnDocument: 'after' });
  res.json({ billNumber: 'BS-' + String(user.invoiceCounter).padStart(3, '0') });
});

const amount = z.number().finite().nonnegative();
const item = z.object({ itemName: text, price: amount.nullable(), showPrice: z.boolean().optional() });
const bill = z.object({
  customerName: text.min(1), customerPhone: text.nullish(), serviceType: text,
  dateTime: z.string().refine(value => !Number.isNaN(Date.parse(value))),
  subtotal: amount, grandTotal: amount, advancePayment: amount,
  comboPrice: amount, remainingAmount: amount, isPaidInFull: z.boolean(),
  items: z.array(item).max(500),
});
const settings = z.object({ autoIncrement: z.boolean(), currencySymbol: text.max(10) });
const packages = z.object({ packages: z.array(z.object({
  id: text, name: text, description: text.nullish(), comboPrice: amount.nullish(),
  items: z.array(item).max(500),
})).max(500) });
const schemas = {
  bills: bill, customers: z.object({ name: text.min(1), phone: text.optional(), address: text.optional() }),
  products: z.object({ name: text.min(1), price: amount, description: text.optional() }),
};
for (const [collection, { model, key }] of Object.entries(records)) {
  const path = '/' + collection;
  const toJson = row => ({ ...row.data, [key]: row[key], userId: String(row.userId), updatedAt: row.updatedAt });
  app.get(path, auth, async (req, res) => {
    const sort = collection === 'bills' ? { 'data.dateTime': -1 } : { updatedAt: -1 };
    const rows = await model.find({ userId: req.userId }).sort(sort);
    res.json(rows.map(toJson));
  });
  app.put(path + '/:id', auth, async (req, res) => {
    const id = text.min(1).max(160).parse(req.params.id);
    const schema = collection === 'settings'
      ? ({ app_settings: settings, service_packages: packages })[id]
      : schemas[collection];
    if (!schema?.parse) return fail(res, 404, 'Unknown settings');
    const row = await model.findOneAndUpdate({ userId: req.userId, [key]: id },
      { data: schema.parse(req.body) }, { upsert: true, returnDocument: 'after' });
    res.json(toJson(row));
  });
  app.delete(path + '/:id', auth, async (req, res) => {
    await model.deleteOne({ userId: req.userId, [key]: req.params.id });
    res.json({ ok: true });
  });
}
app.use((error, req, res, next) => {
  if (error instanceof z.ZodError) return fail(res, 400, error.issues.map(issue => issue.path.join('.') + ' ' + issue.message).join(', '));
  if (error.code === 11000) return fail(res, 409, 'A record with that identifier already exists');
  if (error.status >= 400 && error.status < 500) return fail(res, error.status, 'Invalid request');
  console.error('API request failed', error.name);
  fail(res, 500, 'Request failed');
});

await mongoose.connect(MONGODB_URI, { dbName: MONGODB_DB });
await Promise.all([User.init(), Session.init(), ...Object.values(records).map(({ model }) => model.init())]);
app.listen(process.env.PORT || 3000, () => console.log('Bill Store API listening'));
