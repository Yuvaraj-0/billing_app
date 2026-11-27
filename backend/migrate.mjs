import './env.mjs';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { User, records, profileFields } from './models.mjs';

const apply = process.argv.includes('--apply');
const sources = JSON.parse(process.env.MIGRATION_SOURCES || '[]');
const { MONGODB_URI, MONGODB_DB } = process.env;
if (!MONGODB_URI || !MONGODB_DB || !sources.length) {
  throw new Error('Configure MONGODB_URI, MONGODB_DB and MIGRATION_SOURCES');
}
const time = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
const updated = row => time(row.updatedAt) || time(row.createdAt) || time(row.dateTime);
const owners = new Map();
const users = new Map();
const children = new Map();
const counts = { sourceUsers: 0, mergedUsers: 0, duplicateUsers: 0, passwordConflicts: 0,
  missingPasswords: 0, invalidUsers: 0, ambiguousIds: 0, orphans: 0, recordConflicts: 0, records: {} };
const aliases = { companyName: ['companyName', 'shopName'], ownerName: ['ownerName', 'name'],
  gstin: ['gstin', 'taxId'] };
const sourceConnections = [];
try {
  for (const source of sources) {
    if (!['app', 'web'].includes(source.side)) throw new Error('Each source needs side app or web');
    let read;
    if (source.file) {
      const data = JSON.parse(await readFile(source.file, 'utf8'));
      read = async name => data[name] ?? [];
    } else {
      if (!source.db || source.db === MONGODB_DB) throw new Error('Use a separate target database');
      const uri = source.uriEnv ? process.env[source.uriEnv] : MONGODB_URI;
      if (!uri) throw new Error('Missing source URI environment variable');
      const connection = mongoose.createConnection(uri, { dbName: source.db, autoIndex: false });
      sourceConnections.push(connection);
      await connection.asPromise();
      read = name => connection.db.collection(source.collections?.[name] ?? name).find({}).toArray();
    }
    const recordsByType = Object.fromEntries(await Promise.all(
      ['users', ...Object.keys(records)].map(async name => [name, await read(name)])));
    const localOwners = new Map();
    owners.set(source, localOwners);
    for (const row of recordsByType.users) {
      counts.sourceUsers++;
      const email = String(row.email ?? row.emailId ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        counts.invalidUsers++;
        continue;
      }
      const originals = [row.id, row._id].filter(value => value != null).map(String);
      for (const id of originals) {
        if (localOwners.has(id) && localOwners.get(id) !== email) {
          counts.ambiguousIds++;
          localOwners.set(id, null);
        } else localOwners.set(id, email);
      }
      const merged = users.get(email) ?? {
        email, profile: {}, legacyIds: { app: [], web: [] }, passwords: new Set(),
        invoiceCounter: 0, createdAt: Infinity, updatedAt: 0,
      };
      if (users.has(email)) counts.duplicateUsers++;
      users.set(email, merged);
      merged.legacyIds[source.side] = [...new Set([...merged.legacyIds[source.side], ...originals])];
      merged.createdAt = Math.min(merged.createdAt, time(row.createdAt) || Infinity);
      merged.updatedAt = Math.max(merged.updatedAt, updated(row));
      merged.invoiceCounter = Math.max(merged.invoiceCounter, Number(row.invoiceCounter) || 0);
      for (const field of profileFields) {
        const value = (aliases[field] ?? [field]).map(key => row[key]).find(item => typeof item === 'string');
        if (value !== undefined && (!merged.profile[field] || updated(row) > merged.profile[field].at)) {
          merged.profile[field] = { value: value.trim(), at: updated(row) };
        }
      }
      const hash = row.passwordHash ?? row.password;
      if (typeof hash === 'string' && /^(?:[a-f0-9]{64}|\$2[aby]\$\d\d\$[./A-Za-z0-9]{53})$/.test(hash)) {
        merged.passwords.add(hash);
        const at = time(row.lastPasswordUsedAt) || time(row.passwordChangedAt) || updated(row);
        if (!merged.credential || at > merged.credential.at) merged.credential = { hash, at };
      }
    }
    children.set(source, recordsByType);
  }
  const deduped = new Map();
  for (const [source, sourceRows] of children) {
    for (const [name, { key }] of Object.entries(records)) {
      for (const row of sourceRows[name]) {
        const email = owners.get(source).get(String(row.userId));
        const id = row[key] ?? (key === 'id' ? row._id : undefined);
        if (!email || id == null || String(id).trim() === '') {
          counts.orphans++;
          continue;
        }
        const user = users.get(email);
        if (name === 'settings' && id === 'app_settings') {
          const value = row.companyName ?? row.shopName;
          if (typeof value === 'string' && (!user.profile.companyName || updated(row) > user.profile.companyName.at)) {
            user.profile.companyName = { value: value.trim(), at: updated(row) };
          }
          user.invoiceCounter = Math.max(user.invoiceCounter, Number(row.lastBillNumber) || 0);
        }
        if (name === 'bills' && /^(?:MK|BS)-\d+$/.test(id)) {
          user.invoiceCounter = Math.max(user.invoiceCounter, Number(String(id).split('-')[1]));
        }
        const { _id, userId, createdAt, updatedAt, migrated, ...fields } = row;
        if (name === 'settings') {
          for (const field of ['companyName', 'shopName', 'logoImagePath', 'lastBillNumber']) delete fields[field];
        }
        const index = JSON.stringify([name, email, String(id)]);
        const previous = deduped.get(index);
        if (previous) counts.recordConflicts++;
        if (!previous || updated(row) > previous.updatedAt) {
          deduped.set(index, { name, email, key, id: String(id), data: row.data ?? fields,
            createdAt: time(createdAt) || updated(row), updatedAt: updated(row) });
        }
      }
    }
  }
  counts.mergedUsers = users.size;
  for (const user of users.values()) {
    if (user.passwords.size > 1) counts.passwordConflicts++;
    if (!user.credential) counts.missingPasswords++;
  }
  for (const { name } of deduped.values()) counts.records[name] = (counts.records[name] || 0) + 1;
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...counts }, null, 2));
  if (apply) {
    if (process.env.MIGRATION_CONFIRM !== MONGODB_DB) throw new Error('Set MIGRATION_CONFIRM to the target database name after reviewing the dry-run');
    await mongoose.connect(MONGODB_URI, { dbName: MONGODB_DB, autoIndex: false });
    const db = mongoose.connection.db;
    const existing = await db.listCollections().toArray();
    if (existing.length) throw new Error('Target database must be empty');
    const ids = new Map();
    // The target stays offline during import. A failed import must use a fresh target.
    for (const user of users.values()) {
      const _id = new mongoose.Types.ObjectId();
      ids.set(user.email, _id);
      await User.collection.insertOne({
        _id, email: user.email, legacyIds: user.legacyIds, invoiceCounter: user.invoiceCounter,
        ...Object.fromEntries(Object.entries(user.profile).map(([key, field]) => [key, field.value])),
        ...(user.credential ? { passwordHash: user.credential.hash,
          passwordChangedAt: new Date(user.credential.at) } : {}),
        createdAt: new Date(Number.isFinite(user.createdAt) ? user.createdAt : user.updatedAt),
        updatedAt: new Date(user.updatedAt || (Number.isFinite(user.createdAt) ? user.createdAt : 0)),
      });
    }
    for (const row of deduped.values()) {
      await records[row.name].model.collection.insertOne({
        userId: ids.get(row.email), [row.key]: row.id, data: row.data,
        createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt),
      });
    }
    await User.createIndexes();
    for (const { model } of Object.values(records)) await model.createIndexes();
    console.log('Migration complete. Original records remain intact.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await Promise.all(sourceConnections.map(connection => connection.close()));
  await mongoose.disconnect();
}
