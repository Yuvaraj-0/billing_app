import mongoose from 'mongoose';

const { Schema } = mongoose;
const owner = { type: Schema.Types.ObjectId, ref: 'User', required: true };
export const profileFields = ['companyName', 'ownerName', 'phone', 'address', 'gstin', 'logoUrl'];
export const User = mongoose.model('User', new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, select: false },
  ...Object.fromEntries(profileFields.map(field => [field, { type: String, default: '' }])),
  invoiceCounter: { type: Number, default: 0 },
  logoImage: { type: Buffer, select: false },
  logoContentType: String,
  legacyIds: Schema.Types.Mixed,
  passwordChangedAt: Date,
}, { timestamps: true, collection: 'users' }));

export const records = {};
for (const [collection, key] of Object.entries({
  bills: 'billNumber', settings: 'type', customers: 'id', products: 'id',
})) {
  const schema = new Schema({
    userId: owner,
    [key]: { type: String, required: true },
    data: { type: Schema.Types.Mixed, required: true },
  }, { timestamps: true, collection });
  schema.index({ userId: 1, [key]: 1 }, { unique: true });
  records[collection] = { model: mongoose.model(collection, schema), key };
}

const sessionSchema = new Schema({
  userId: owner, digest: String, expiresAt: Date, purpose: String,
});
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const Session = mongoose.model('Session', sessionSchema);
