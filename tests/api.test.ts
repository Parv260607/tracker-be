import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Api, app, brand, buy, clearDb, newUser, smoke, startDb, stock, stopDb } from './helpers';

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe('auth & validation', () => {
  it('requires a token and rejects bad ones', async () => {
    expect((await request(app).get('/api/purchases')).status).toBe(401);
    expect((await request(app).get('/api/purchases').set('Authorization', 'Bearer nope')).status).toBe(401);
  });
  it('registers, logs in, rejects wrong password and duplicate email', async () => {
    const body = { name: 'A', email: 'a@x.dev', password: 'password123' };
    expect((await request(app).post('/api/auth/register').send(body)).status).toBe(201);
    expect((await request(app).post('/api/auth/register').send(body)).status).toBe(409);
    expect((await request(app).post('/api/auth/login').send({ email: 'a@x.dev', password: 'wrongpass' })).status).toBe(401);
    const ok = await request(app).post('/api/auth/login').send({ email: 'a@x.dev', password: 'password123' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.token).toBeTruthy();
    expect(ok.body.data.user.passwordHash).toBeUndefined();
  });
  it('rejects invalid purchases and smoking entries with VALIDATION_ERROR', async () => {
    const api = await newUser();
    const b = await brand(api);
    const d = '2025-01-01T00:00:00Z';
    const bad = [
      { brandId: b, purchaseType: 'BOX', cigarettesPerBox: 20, pricePerBox: -5, purchaseDate: d },
      { brandId: b, purchaseType: 'MULTI_BOX', boxesPurchased: 0, cigarettesPerBox: 20, pricePerBox: 100, purchaseDate: d },
      { brandId: b, purchaseType: 'BOX', cigarettesPerBox: 20, pricePerBox: 10.5, purchaseDate: d },
      { brandId: b, purchaseType: 'BOX', cigarettesPerBox: 20, pricePerBox: 100, purchaseDate: 'not-a-date' },
      { purchaseType: 'BOX', cigarettesPerBox: 20, pricePerBox: 100, purchaseDate: d },
    ];
    for (const body of bad) {
      const r = await api.post('/api/purchases', body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_ERROR');
    }
    const badLogs = [{ brandId: b, quantity: 0 }, { brandId: b, quantity: -2 }, { brandId: b, quantity: 1.5 }, { brandId: b, quantity: 1, smokingDateTime: 'garbage' }, { quantity: 1 }];
    for (const body of badLogs) expect((await api.post('/api/smoking', body)).status).toBe(400);
  });
  it('isolates data between users', async () => {
    const a = await newUser();
    const b = await newUser();
    const brandA = await brand(a);
    const p = await buy(a, brandA, { priceRupees: 200, date: '2025-01-01T00:00:00Z' });
    expect((await b.get(`/api/purchases/${p.body.data._id}`)).status).toBe(404);
    expect((await smoke(b, brandA, 1, '2025-01-02T00:00:00Z')).status).toBe(404);
    expect((await stock(b)).available).toBe(0);
  });
});

describe('purchases & inventory', () => {
  it('purchase: 2 x 20 @ Rs180 => 40 cigarettes, Rs360, Rs9 each, stock +40', async () => {
    const api = await newUser();
    const b = await brand(api);
    const r = await buy(api, b, { boxes: 2, priceRupees: 180, date: '2025-01-01T08:00:00Z' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ totalCigarettes: 40, totalAmount: 36000, costPerCigarette: 900, remainingQuantity: 40 });
    expect((await stock(api)).available).toBe(40);
  });
  it('preview endpoint uses the same server maths', async () => {
    const api = await newUser();
    const r = await api.post('/api/purchases/preview', { purchaseType: 'MULTI_BOX', boxesPurchased: 2, cigarettesPerBox: 20, pricePerBox: 18000 });
    expect(r.body.data).toMatchObject({ totalCigarettes: 40, totalAmount: 36000, costPerCigarette: 900 });
  });
  it('find-or-creates a brand from a name', async () => {
    const api = await newUser();
    const mk = () => api.post('/api/purchases', { brandName: 'Gold Flake', productName: 'Kings', purchaseType: 'BOX', cigarettesPerBox: 10, pricePerBox: 15000, purchaseDate: '2025-01-01T00:00:00Z' });
    const [a, b] = [await mk(), await mk()];
    expect(a.body.data.brandId).toBe(b.body.data.brandId);
    expect((await api.get('/api/brands')).body.data).toHaveLength(1);
  });
  it('20 box, smoke 3 => 17; two brands stay separate', async () => {
    const api = await newUser();
    const classic = await brand(api, 'Classic');
    const gold = await brand(api, 'Gold');
    await buy(api, classic, { priceRupees: 180, date: '2025-01-01T08:00:00Z' });
    await buy(api, gold, { priceRupees: 300, date: '2025-01-01T08:00:00Z' });
    expect((await smoke(api, classic, 3, '2025-01-02T08:00:00Z')).status).toBe(201);
    const byBrand = (await api.get('/api/inventory/by-brand')).body.data;
    expect(byBrand.find((b: any) => b.brandName === 'Classic').available).toBe(17);
    expect(byBrand.find((b: any) => b.brandName === 'Gold').available).toBe(20);
    const r = await smoke(api, gold, 21, '2025-01-02T09:00:00Z');
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('INSUFFICIENT_STOCK');
  });
  it('FIFO across batches with different prices stores batch allocations (spec: Rs210)', async () => {
    const api = await newUser();
    const b = await brand(api);
    const p1 = (await buy(api, b, { priceRupees: 160, date: '2025-01-01T08:00:00Z' })).body.data; // Rs8 each
    const p2 = (await buy(api, b, { priceRupees: 200, date: '2025-01-02T08:00:00Z' })).body.data; // Rs10 each
    const r = await smoke(api, b, 25, '2025-01-03T08:00:00Z');
    expect(r.status).toBe(201);
    const log = r.body.data.log;
    expect(log.totalCost).toBe(21000);
    expect(log.batchAllocations.map((a: any) => [a.purchaseId, a.quantity, a.totalCost])).toEqual([[p1._id, 20, 16000], [p2._id, 5, 5000]]);
    const s = await stock(api);
    expect(s).toMatchObject({ available: 15, totalSmoked: 25, totalPurchased: 40 });
    expect(s.remainingValue).toBe(15000);
    const list = (await api.get('/api/purchases')).body.data.items;
    expect(list.find((p: any) => p._id === p1._id).remainingQuantity).toBe(0);
  });
  it('rejects overdraw with a clear 409 and leaves stock untouched; explicit untracked option works', async () => {
    const api = await newUser();
    const b = await brand(api);
    await buy(api, b, { priceRupees: 200, date: '2025-01-01T00:00:00Z' });
    const r = await smoke(api, b, 22, '2025-01-02T00:00:00Z');
    expect(r.status).toBe(409);
    expect(r.body.error.message).toMatch(/Not enough/);
    expect((await stock(api)).available).toBe(20);
    expect((await api.get('/api/smoking')).body.data.total).toBe(0);

    const u = await smoke(api, b, 22, '2025-01-02T00:00:00Z', { allowUntracked: true });
    expect(u.status).toBe(201);
    expect(u.body.data.log.untrackedQuantity).toBe(2);
    expect(u.body.data.alerts.some((a: any) => a.type === 'UNTRACKED')).toBe(true);
    const s = await stock(api);
    expect(s.available).toBe(0);
    expect(s.untrackedConsumed).toBe(2);
  });
  it('allowUntrackedConsumption setting lets plain requests through; a later purchase absorbs untracked entries', async () => {
    const api = await newUser();
    const b = await brand(api);
    await api.put('/api/settings', { allowUntrackedConsumption: true });
    expect((await smoke(api, b, 4, '2025-01-02T00:00:00Z')).status).toBe(201);
    expect((await stock(api)).untrackedConsumed).toBe(4);
    await buy(api, b, { priceRupees: 200, date: '2025-01-01T00:00:00Z' }); // back-dated purchase covers it
    expect(await stock(api)).toMatchObject({ untrackedConsumed: 0, available: 16 });
  });
  it('inventory adjustment adds stock without counting as an expense', async () => {
    const api = await newUser();
    const b = await brand(api);
    const r = await api.post('/api/inventory/adjustment', { brandId: b, quantity: 5, notes: 'found a pack' });
    expect(r.status).toBe(201);
    const s = await stock(api);
    expect(s.available).toBe(5);
    expect(s.totalPurchaseValue).toBe(0);
    expect((await api.get('/api/expenses/summary')).body.data.actual.lifetime).toBe(0);
  });
});

describe('smoking logs', () => {
  it('a historical entry slots in chronologically and re-costs later entries', async () => {
    const api = await newUser();
    const b = await brand(api);
    await buy(api, b, { priceRupees: 160, date: '2025-01-01T00:00:00Z' });
    await buy(api, b, { priceRupees: 200, date: '2025-01-02T00:00:00Z' });
    const later = (await smoke(api, b, 20, '2025-01-10T00:00:00Z')).body.data.log;
    expect(later.totalCost).toBe(16000);
    await smoke(api, b, 10, '2025-01-05T00:00:00Z'); // back-dated: takes the first 10 of P1
    const reread = (await api.get(`/api/smoking/${later._id}`)).body.data;
    expect(reread.totalCost).toBe(10 * 800 + 10 * 1000);
    expect((await stock(api)).available).toBe(10);
  });
  it('refuses a historical entry that predates any stock', async () => {
    const api = await newUser();
    const b = await brand(api);
    await buy(api, b, { priceRupees: 160, date: '2025-01-05T00:00:00Z' });
    expect((await smoke(api, b, 1, '2025-01-01T00:00:00Z')).status).toBe(409);
  });
});

describe('immutability', () => {
  it('purchases and smoking logs can never be edited or deleted', async () => {
    const api = await newUser();
    const b = await brand(api);
    const p = (await buy(api, b, { priceRupees: 160, date: '2025-01-01T00:00:00Z' })).body.data;
    const log = (await smoke(api, b, 5, '2025-01-02T00:00:00Z')).body.data.log;
    const attempts = [
      api.put(`/api/purchases/${p._id}`, { brandId: b, purchaseType: 'MULTI_BOX', boxesPurchased: 1, cigarettesPerBox: 20, pricePerBox: 1, purchaseDate: '2025-01-01T00:00:00Z' }),
      api.patch(`/api/purchases/${p._id}`, { notes: 'x' }),
      api.del(`/api/purchases/${p._id}`),
      api.put(`/api/smoking/${log._id}`, { quantity: 1 }),
      api.patch(`/api/smoking/${log._id}`, { quantity: 1 }),
      api.del(`/api/smoking/${log._id}`),
    ];
    for (const r of await Promise.all(attempts)) {
      expect(r.status).toBe(405);
      expect(r.body.error.code).toBe('IMMUTABLE');
    }
    expect((await stock(api)).available).toBe(15);
    expect((await api.get(`/api/purchases/${p._id}`)).body.data.totalAmount).toBe(16000);
    expect((await api.get(`/api/smoking/${log._id}`)).body.data.quantity).toBe(5);
  });
});

describe('concurrency', () => {
  it('parallel quick-logs never overdraw stock', async () => {
    const api = await newUser();
    const b = await brand(api);
    await buy(api, b, { boxes: 1, perBox: 10, priceRupees: 100, date: '2025-01-01T00:00:00Z' });
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => smoke(api, b, 1, new Date(Date.UTC(2025, 0, 2, 0, i)).toISOString())));
    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    expect(results.filter((r) => r.status === 409)).toHaveLength(15);
    const s = await stock(api);
    expect(s.available).toBe(0);
    expect(s.totalSmoked).toBe(10);
    const logs = (await api.get('/api/smoking?limit=100')).body.data.items;
    expect(logs.reduce((n: number, l: any) => n + l.batchAllocations.reduce((m: number, a: any) => m + a.quantity, 0), 0)).toBe(10);
  });
});

describe('expenses & analytics through the API', () => {
  async function seed(api: Api) {
    const b = await brand(api);
    await buy(api, b, { boxes: 2, priceRupees: 180, date: '2025-01-10T06:00:00Z' }); // Jan: Rs360
    await buy(api, b, { boxes: 1, priceRupees: 200, date: '2025-02-05T06:00:00Z' }); // Feb: Rs200
    await smoke(api, b, 2, '2025-02-06T04:00:00Z'); // 09:30 IST
    await smoke(api, b, 1, '2025-02-06T10:30:00Z'); // 16:00 IST
    await smoke(api, b, 4, '2025-02-07T16:00:00Z'); // 21:30 IST
    return b;
  }
  it('monthly expenses separate actual spend from consumption cost', async () => {
    const api = await newUser();
    await seed(api);
    const m = (await api.get('/api/expenses/monthly?months=60')).body.data.months;
    expect(m.find((x: any) => x.month === '2025-01').actualSpend).toBe(36000);
    expect(m.find((x: any) => x.month === '2025-02')).toMatchObject({ actualSpend: 20000, smoked: 7, consumptionCost: 7 * 900 });
    const s = (await api.get('/api/expenses/summary')).body.data;
    expect(s.actual.lifetime).toBe(56000);
    expect(s.consumption.lifetime).toBe(6300);
    expect(s.remainingStock).toBe(53);
  });
  it('daily analytics in user timezone: counts, first/last, cost', async () => {
    const api = await newUser('Asia/Kolkata');
    await seed(api);
    const d = (await api.get('/api/analytics/daily?from=2025-02-06&to=2025-02-07')).body.data;
    expect(d.days[0]).toMatchObject({ date: '2025-02-06', count: 3, sessions: 2, firstTime: '09:30', lastTime: '16:00', cost: 2700 });
    expect(d.days[1]).toMatchObject({ date: '2025-02-07', count: 4, firstTime: '21:30' });
    expect(d.summary.maxInOneDay).toEqual({ date: '2025-02-07', count: 4 });
  });
  it('changing timezone re-buckets display without moving stored events', async () => {
    const api = await newUser('Asia/Kolkata');
    const b = await brand(api);
    await buy(api, b, { priceRupees: 100, date: '2025-02-01T00:00:00Z' });
    const stored = (await smoke(api, b, 1, '2025-02-06T20:00:00Z')).body.data.log.smokingDateTime; // 01:30 IST on the 7th
    const counts = async () => (await api.get('/api/analytics/daily?from=2025-02-06&to=2025-02-07')).body.data.days.map((x: any) => x.count);
    expect(await counts()).toEqual([0, 1]);
    await api.put('/api/settings', { timezone: 'America/New_York' }); // 15:00 on the 6th
    expect(await counts()).toEqual([1, 0]);
    const id = (await api.get('/api/smoking')).body.data.items[0]._id;
    expect((await api.get(`/api/smoking/${id}`)).body.data.smokingDateTime).toBe(stored);
  });
  it('hourly + weekly + monthly + calendar + records respond with consistent totals', async () => {
    const api = await newUser();
    await seed(api);
    const h = (await api.get('/api/analytics/hourly?from=2025-02-01&to=2025-02-28')).body.data;
    expect(h.hourly.reduce((n: number, x: any) => n + x.count, 0)).toBe(7);
    expect(h.periods.find((p: any) => p.key === 'NIGHT').count).toBe(4);
    expect(h.mostActive.key).toBe('NIGHT');
    const cal = (await api.get('/api/analytics/calendar?month=2025-02')).body.data;
    expect(cal.days).toHaveLength(28);
    expect(cal.days.find((x: any) => x.date === '2025-02-07')).toMatchObject({ count: 4, level: 4 });
    expect(cal.totalCount).toBe(7);
    const w = (await api.get('/api/analytics/weekly?weeks=104')).body.data;
    expect(w.weeks.reduce((n: number, x: any) => n + x.total, 0)).toBe(7);
    const mo = (await api.get('/api/analytics/monthly?months=60')).body.data.months;
    expect(mo.reduce((n: number, x: any) => n + x.total, 0)).toBe(7);
    expect((await api.get('/api/analytics/records')).body.data.highestDay).toEqual({ date: '2025-02-07', count: 4 });
  });
  it('dashboard overview and projections come from real records', async () => {
    const api = await newUser();
    const b = await brand(api);
    await buy(api, b, { priceRupees: 200, date: new Date(Date.now() - 86400000).toISOString() });
    await smoke(api, b, 3, new Date().toISOString());
    const o = (await api.get('/api/dashboard/overview')).body.data;
    expect(o.consumption).toMatchObject({ today: 3, stock: 17, total: 3 });
    expect(o.financial.totalSpent).toBe(20000);
    const p = (await api.get('/api/expenses/projections')).body.data;
    expect(p.isEstimate).toBe(true);
    expect(p.projections.map((x: any) => x.days)).toEqual([7, 30, 90, 365]);
  });
});

describe('goals, brands, export', () => {
  it('goals report progress without touching records; validates input', async () => {
    const api = await newUser();
    const b = await brand(api);
    await buy(api, b, { priceRupees: 200, date: new Date(Date.now() - 86400000).toISOString() });
    expect((await api.post('/api/goals', { goalType: 'DAILY_LIMIT', targetValue: 0 })).status).toBe(400);
    expect((await api.post('/api/goals', { goalType: 'REDUCTION_PERCENT', targetValue: 150 })).status).toBe(400);
    expect((await api.post('/api/goals', { goalType: 'DAILY_LIMIT', targetValue: 2 })).status).toBe(201);
    const r = await smoke(api, b, 3, new Date().toISOString());
    expect(r.body.data.alerts.some((a: any) => a.type === 'GOAL')).toBe(true);
    const g = (await api.get('/api/goals')).body.data[0];
    expect(g.progress).toMatchObject({ current: 3, target: 2, status: 'EXCEEDED' });
    expect((await stock(api)).totalSmoked).toBe(3);
    await api.put('/api/settings', { goalNotifications: false });
    const r2 = await smoke(api, b, 1, new Date().toISOString());
    expect(r2.body.data.alerts.some((a: any) => a.type === 'GOAL')).toBe(false);
  });
  it('archives rather than deletes a brand that has history', async () => {
    const api = await newUser();
    const b = await brand(api);
    await buy(api, b, { priceRupees: 100, date: '2025-01-01T00:00:00Z' });
    expect((await api.del(`/api/brands/${b}`)).status).toBe(409);
    expect((await api.get(`/api/brands/${b}`)).body.data.isActive).toBe(false);
  });
  it('exports csv, json and xlsx', async () => {
    const api = await newUser();
    const b = await brand(api);
    await buy(api, b, { priceRupees: 180, date: '2025-01-01T00:00:00Z' });
    await smoke(api, b, 2, '2025-01-02T00:00:00Z');
    const csv = await api.get('/api/export/purchases?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('Classic');
    expect((await api.get('/api/export/all?format=json')).body.smoking).toHaveLength(1);
    const xlsx = await api.get('/api/export/smoking?format=xlsx').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(xlsx.status).toBe(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    expect((await api.get('/api/export/bogus?format=csv')).status).toBe(400);
  });
});
