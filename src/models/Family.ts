import { Schema, model } from 'mongoose';

const familySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** Anyone holding this code can join and will see every member's data - owner-only to view/regenerate. */
    inviteCode: { type: String, required: true, unique: true },
  },
  { timestamps: true },
);

export const Family = model('Family', familySchema);
