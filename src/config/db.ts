import mongoose from 'mongoose';
import path from 'path';
import fs from 'fs';
import { env } from './env';

let memoryServer: { stop: () => Promise<boolean>; getUri: () => string } | null = null;
let transactionsSupported: boolean | null = null;

/** Connect to MongoDB. Without MONGODB_URI, start a persistent local in-memory replica set (dev convenience). */
export async function connectDb(uri?: string): Promise<void> {
  let target = uri ?? env.mongoUri;
  if (!target) {
    const { MongoMemoryReplSet } = await import('mongodb-memory-server');
    const dbPath = path.resolve(process.cwd(), '.data', 'mongo');
    fs.mkdirSync(dbPath, { recursive: true });
    console.log('[db] MONGODB_URI not set - starting local replica set (data in backend/.data). First run downloads mongod.');
    const repl = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger', dbName: 'cigarette-tracker' },
      instanceOpts: [{ dbPath, port: 27018, storageEngine: 'wiredTiger' }],
    });
    memoryServer = repl;
    target = repl.getUri('cigarette-tracker');
  }
  mongoose.set('strictQuery', true);
  await mongoose.connect(target);
  await detectTransactions();
  console.log(`[db] connected (transactions ${transactionsSupported ? 'enabled' : 'DISABLED - standalone mongod; use a replica set'})`);
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();
  memoryServer = null;
  transactionsSupported = null;
}

async function detectTransactions() {
  try {
    const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
    transactionsSupported = Boolean(hello.setName) || hello.msg === 'isdbgrid';
  } catch {
    transactionsSupported = false;
  }
}

export function supportsTransactions(): boolean {
  return Boolean(transactionsSupported);
}
