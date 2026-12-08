import { Schema, model } from 'mongoose';

/**
 * Append-only audit ledger. PURCHASE / ADJUSTMENT / REVERSAL are written when stock is added or removed.
 * CONSUMPTION rows are derived from smoking-log allocations and rewritten when a brand is re-allocated.
 */
const inventoryTransactionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'Brand' },
    transactionType: { type: String, enum: ['PURCHASE', 'CONSUMPTION', 'ADJUSTMENT', 'REVERSAL'], required: true },
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', default: null },
    smokingLogId: { type: Schema.Types.ObjectId, ref: 'SmokingLog', default: null },
    quantity: { type: Number, required: true }, // + adds stock, - removes stock
    transactionDate: { type: Date, required: true },
    notes: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
inventoryTransactionSchema.index({ userId: 1, transactionDate: -1 });
inventoryTransactionSchema.index({ userId: 1, smokingLogId: 1 });
inventoryTransactionSchema.index({ userId: 1, purchaseId: 1 });

export const InventoryTransaction = model('InventoryTransaction', inventoryTransactionSchema);
