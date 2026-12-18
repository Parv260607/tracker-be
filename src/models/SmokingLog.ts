import { Schema, model, Types, InferSchemaType } from 'mongoose';

export const OCCASIONS = [
  'AFTER_WAKING_UP', 'AFTER_BREAKFAST', 'AFTER_LUNCH', 'AFTER_DINNER', 'DURING_WORK',
  'WITH_TEA_COFFEE', 'DURING_STRESS', 'SOCIAL', 'OTHER',
] as const;

const allocationSchema = new Schema(
  {
    /** null => untracked consumption (no purchase batch backs it). */
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', default: null },
    quantity: { type: Number, required: true, min: 1 },
    unitCost: { type: Number, required: true, min: 0 }, // paise (fractional allowed)
    totalCost: { type: Number, required: true, min: 0 }, // paise, integer
  },
  { _id: false },
);

const smokingLogSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand', required: true },
    brandNameSnapshot: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1, validate: Number.isInteger },
    smokingDateTime: { type: Date, required: true },
    occasion: { type: String, enum: [...OCCASIONS, null], default: null },
    mood: { type: String, trim: true, maxlength: 60, default: '' },
    location: { type: String, trim: true, maxlength: 120, default: '' },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    /** Explicit opt-in: this entry may exceed tracked stock. */
    allowUntracked: { type: Boolean, default: false },
    /** Logged together with a purchase made via Quick Log's "Just bought". */
    justBought: { type: Boolean, default: false },
    /** The purchase made together with this log; FIFO draws from it first, then falls back to oldest-first. */
    sourcePurchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', default: null },
    /** Logged with a family member ("Together"). Both people's entries carry this flag. */
    together: { type: Boolean, default: false },
    /** Extra cigarettes taken from THIS user's stock and handed to the partner. They use stock (FIFO) but are not counted as smoked by this user. */
    sharedQuantity: { type: Number, default: 0, min: 0 },
    togetherWithName: { type: String, default: '' },
    untrackedQuantity: { type: Number, default: 0, min: 0 },
    totalCost: { type: Number, default: 0, min: 0 }, // paise: sum of allocations
    batchAllocations: { type: [allocationSchema], default: [] },
  },
  { timestamps: true },
);
smokingLogSchema.index({ userId: 1, smokingDateTime: -1 });
smokingLogSchema.index({ userId: 1, brandId: 1, smokingDateTime: 1 });

export type SmokingLogDoc = InferSchemaType<typeof smokingLogSchema> & { _id: Types.ObjectId };
export const SmokingLog = model('SmokingLog', smokingLogSchema);
