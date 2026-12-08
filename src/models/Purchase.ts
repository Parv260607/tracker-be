import { Schema, model, Types, InferSchemaType } from 'mongoose';

export const PURCHASE_TYPES = ['INDIVIDUAL', 'BOX', 'MULTI_BOX'] as const;

const purchaseSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand', required: true },
    brandNameSnapshot: { type: String, required: true },
    productNameSnapshot: { type: String, default: '' },
    /** PURCHASE counts as an expense; ADJUSTMENT adds stock without being an expense. */
    kind: { type: String, enum: ['PURCHASE', 'ADJUSTMENT'], default: 'PURCHASE' },
    purchaseType: { type: String, enum: PURCHASE_TYPES, required: true },
    boxesPurchased: { type: Number, default: 0, min: 0 },
    cigarettesPerBox: { type: Number, default: 0, min: 0 },
    totalCigarettes: { type: Number, required: true, min: 1 },
    pricePerBox: { type: Number, default: 0, min: 0 }, // paise
    pricePerCigarette: { type: Number, default: 0, min: 0 }, // paise, input for INDIVIDUAL
    totalAmount: { type: Number, required: true, min: 0 }, // paise
    costPerCigarette: { type: Number, required: true, min: 0 }, // paise (may be fractional)
    /** Derived by the FIFO replay. */
    remainingQuantity: { type: Number, required: true, min: 0 },
    purchaseDate: { type: Date, required: true },
    vendor: { type: String, trim: true, maxlength: 120, default: '' },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: true },
);
purchaseSchema.index({ userId: 1, purchaseDate: -1 });
purchaseSchema.index({ userId: 1, brandId: 1, purchaseDate: 1 });

export type PurchaseDoc = InferSchemaType<typeof purchaseSchema> & { _id: Types.ObjectId };
export const Purchase = model('Purchase', purchaseSchema);
