import { Schema, model, Types, InferSchemaType } from 'mongoose';

const settingsSchema = new Schema(
  {
    defaultBrandId: { type: Schema.Types.ObjectId, ref: 'Brand', default: null },
    defaultCigarettesPerBox: { type: Number, default: 20, min: 1 },
    dailyTarget: { type: Number, default: null, min: 0 },
    goalNotifications: { type: Boolean, default: true },
    stockWarnings: { type: Boolean, default: true },
    /** When true, smoking beyond tracked stock is logged as untracked instead of being rejected. */
    allowUntrackedConsumption: { type: Boolean, default: false },
    theme: { type: String, enum: ['dark', 'light'], default: 'dark' },
  },
  { _id: false },
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    timezone: { type: String, default: 'Asia/Kolkata' },
    currency: { type: String, default: 'INR' },
    settings: { type: settingsSchema, default: () => ({}) },
    /** Family group membership (members can view each other's data, read-only). */
    familyId: { type: Schema.Types.ObjectId, ref: 'Family', default: null, index: true },
  },
  { timestamps: true },
);

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: Types.ObjectId };
export const User = model('User', userSchema);
