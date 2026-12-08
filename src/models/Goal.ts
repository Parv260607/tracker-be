import { Schema, model, Types, InferSchemaType } from 'mongoose';

export const GOAL_TYPES = ['DAILY_LIMIT', 'WEEKLY_LIMIT', 'MONTHLY_SPEND_LIMIT', 'REDUCTION_PERCENT'] as const;

const goalSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    goalType: { type: String, enum: GOAL_TYPES, required: true },
    /** cigarettes for limits, paise for spend limit, percent for reduction */
    targetValue: { type: Number, required: true, min: 0 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
goalSchema.index({ userId: 1, isActive: 1 });

export type GoalDoc = InferSchemaType<typeof goalSchema> & { _id: Types.ObjectId };
export const Goal = model('Goal', goalSchema);
