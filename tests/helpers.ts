import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';
import { connectDb, disconnectDb } from '../src/config/db';

let repl: MongoMemoryReplSet;
export const app = createApp();

export async function startDb() {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await connectDb(repl.getUri('test'));
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
}
export async function stopDb() {
  await disconnectDb();
  await repl.stop();
}
export async function clearDb() {
  await Promise.all(Object.values(mongoose.models).map((m) => m.deleteMany({})));
}

let n = 0;
export async function newUser(timezone = 'Asia/Kolkata') {
  const email = `user${++n}@test.dev`;
  const res = await request(app).post('/api/auth/register').send({ name: 'Tester', email, password: 'password123', timezone });
  const token: string = res.body.data.token;
  const auth = { Authorization: `Bearer ${token}` };
  return {
    token,
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body?: object) => request(app).post(url).set(auth).send(body),
    put: (url: string, body?: object) => request(app).put(url).set(auth).send(body),
    patch: (url: string, body?: object) => request(app).patch(url).set(auth).send(body),
    del: (url: string) => request(app).delete(url).set(auth),
  };
}
export type Api = Awaited<ReturnType<typeof newUser>>;

export async function brand(api: Api, brandName = 'Classic') {
  const r = await api.post('/api/brands', { brandName, cigarettesPerBox: 20 });
  return r.body.data._id as string;
}

/** Create a MULTI_BOX purchase; price in rupees per box for readability. */
export function buy(api: Api, brandId: string, opts: { boxes?: number; perBox?: number; priceRupees: number; date: string }) {
  return api.post('/api/purchases', {
    brandId,
    purchaseType: 'MULTI_BOX',
    boxesPurchased: opts.boxes ?? 1,
    cigarettesPerBox: opts.perBox ?? 20,
    pricePerBox: opts.priceRupees * 100,
    purchaseDate: opts.date,
  });
}
export const smoke = (api: Api, brandId: string, quantity: number, date: string, extra: object = {}) =>
  api.post('/api/smoking', { brandId, quantity, smokingDateTime: date, ...extra });
export const stock = async (api: Api) => (await api.get('/api/inventory/summary')).body.data;
