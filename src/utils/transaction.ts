import mongoose, { ClientSession } from 'mongoose';
import { supportsTransactions } from '../config/db';

/** Run fn inside a MongoDB transaction (when the deployment supports it). Errors abort and roll back. */
export async function runInTransaction<T>(fn: (session: ClientSession | undefined) => Promise<T>): Promise<T> {
  if (!supportsTransactions()) return fn(undefined);
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
