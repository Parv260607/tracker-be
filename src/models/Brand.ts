import { Schema, model, Types, InferSchemaType } from 'mongoose';

const brandSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    brandName: { type: String, required: true, trim: true, maxlength: 80 },
    productName: { type: String, trim: true, maxlength: 80, default: '' },
    cigarettesPerBox: { type: Number, default: 20, min: 1 },
    defaultBoxPrice: { type: Number, default: 0, min: 0 }, // paise
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
brandSchema.index({ userId: 1, brandName: 1, productName: 1 }, { unique: true });

export type BrandDoc = InferSchemaType<typeof brandSchema> & { _id: Types.ObjectId };
export const Brand = model('Brand', brandSchema);
