import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, brand, buy, clearDb, newUser, smoke, startDb, stopDb, type Api } from './helpers';

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const viewing = (api: Api, memberId: string) => ({
  get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${api.token}`).set('X-View-As', memberId),
  post: (url: string, body?: object) => request(app).post(url).set('Authorization', `Bearer ${api.token}`).set('X-View-As', memberId).send(body),
  del: (url: string) => request(app).delete(url).set('Authorization', `Bearer ${api.token}`).set('X-View-As', memberId),
});

async function setup() {
  const alice = await newUser();
  const bob = await newUser();
  const created = await alice.post('/api/family', { name: 'Home' });
  const code = created.body.data.inviteCode as string;
  const joined = await bob.post('/api/family/join', { inviteCode: code });
  const ids = joined.body.data.members.map((m: any) => m.id) as string[];
  const bobId = (await bob.get('/api/auth/me')).body.data.id as string;
  const aliceId = (await alice.get('/api/auth/me')).body.data.id as string;
  return { alice, bob, code, aliceId, bobId, ids };
}

describe('family', () => {
  it('creates a family, hides the invite code from non-owners, and lists members', async () => {
    const { alice, bob, code } = await setup();
    expect(code).toMatch(/^[A-Z2-9]{10}$/);
    const a = (await alice.get('/api/family')).body.data;
    expect(a.members).toHaveLength(2);
    expect(a.isOwner).toBe(true);
    expect(a.inviteCode).toBe(code);
    const b = (await bob.get('/api/family')).body.data;
    expect(b.isOwner).toBe(false);
    expect(b.inviteCode).toBeNull();
    expect(b.members).toHaveLength(2);
  });

  it('rejects bad codes, double joining and double creating', async () => {
    const { alice, bob } = await setup();
    const carol = await newUser();
    expect((await carol.post('/api/family/join', { inviteCode: 'WRONGCODE1' })).status).toBe(400);
    expect((await bob.post('/api/family', { name: 'Another' })).status).toBe(409);
    expect((await alice.post('/api/family/join', { inviteCode: 'WHATEVER12' })).status).toBe(409);
    expect((await carol.get('/api/family')).body.data).toBeNull();
  });

  it('members can read each other\'s data (both ways) but see only their own by default', async () => {
    const { alice, bob, aliceId, bobId } = await setup();
    const ba = await brand(alice, 'Classic');
    await buy(alice, ba, { priceRupees: 200, date: '2025-01-01T00:00:00Z' });
    await smoke(alice, ba, 3, '2025-01-02T00:00:00Z');
    const bb = await brand(bob, 'Gold');
    await buy(bob, bb, { priceRupees: 300, date: '2025-01-01T00:00:00Z' });

    expect((await bob.get('/api/inventory/summary')).body.data.available).toBe(20); // own data by default
    const bobSeesAlice = await viewing(bob, aliceId).get('/api/inventory/summary');
    expect(bobSeesAlice.body.data).toMatchObject({ available: 17, totalSmoked: 3 });
    expect((await viewing(bob, aliceId).get('/api/smoking')).body.data.total).toBe(1);
    expect((await viewing(bob, aliceId).get('/api/purchases')).body.data.items[0].brandNameSnapshot).toBe('Classic');
    const aliceSeesBob = await viewing(alice, bobId).get('/api/brands');
    expect(aliceSeesBob.body.data.map((b: any) => b.brandName)).toEqual(['Gold']);
    expect((await viewing(alice, bobId).get('/api/dashboard/overview')).status).toBe(200);
  });

  it('viewing is strictly read-only', async () => {
    const { alice, bob, aliceId } = await setup();
    const ba = await brand(alice);
    const p = (await buy(alice, ba, { priceRupees: 200, date: '2025-01-01T00:00:00Z' })).body.data;
    const w1 = await viewing(bob, aliceId).post('/api/smoking', { brandId: ba, quantity: 1 });
    expect(w1.status).toBe(403);
    expect(w1.body.error.code).toBe('READ_ONLY');
    expect((await viewing(bob, aliceId).del(`/api/purchases/${p._id}`)).status).toBe(403);
    expect((await alice.get(`/api/purchases/${p._id}`)).status).toBe(200);
  });

  it('non-members and ex-members cannot view', async () => {
    const { alice, bob, aliceId, bobId } = await setup();
    const carol = await newUser();
    expect((await viewing(carol, aliceId).get('/api/inventory/summary')).status).toBe(403);
    expect((await viewing(alice, 'not-an-id').get('/api/inventory/summary')).status).toBe(400);
    // owner removes bob -> access ends both ways
    expect((await alice.del(`/api/family/members/${bobId}`)).status).toBe(200);
    expect((await viewing(bob, aliceId).get('/api/inventory/summary')).status).toBe(403);
    expect((await viewing(alice, bobId).get('/api/inventory/summary')).status).toBe(403);
  });

  it('only the owner can remove members or rotate the code; leaving transfers ownership', async () => {
    const { alice, bob, aliceId, code } = await setup();
    expect((await bob.del(`/api/family/members/${aliceId}`)).status).toBe(403);
    expect((await bob.post('/api/family/invite/regenerate')).status).toBe(403);
    const rotated = (await alice.post('/api/family/invite/regenerate')).body.data.inviteCode;
    expect(rotated).not.toBe(code);
    const carol = await newUser();
    expect((await carol.post('/api/family/join', { inviteCode: code })).status).toBe(400); // old code dead
    expect((await carol.post('/api/family/join', { inviteCode: rotated.toLowerCase() })).status).toBe(200);

    expect((await alice.post('/api/family/leave')).status).toBe(200);
    const b = (await bob.get('/api/family')).body.data;
    expect(b.isOwner).toBe(true); // longest-standing remaining member
    expect(b.members).toHaveLength(2);
    expect((await alice.get('/api/family')).body.data).toBeNull();
  });

  it('the last member leaving dissolves the family', async () => {
    const alice = await newUser();
    const c = (await alice.post('/api/family', { name: 'Solo' })).body.data.inviteCode;
    await alice.post('/api/family/leave');
    const bob = await newUser();
    expect((await bob.post('/api/family/join', { inviteCode: c })).status).toBe(400);
  });

  it('signing up with an invite code joins the family; a wrong code creates no account', async () => {
    const { alice, code } = await setup();
    const bad = await request(app).post('/api/auth/register').send({ name: 'Eve', email: 'eve@test.dev', password: 'password123', inviteCode: 'WRONGCODE1' });
    expect(bad.status).toBe(400);
    expect((await request(app).post('/api/auth/login').send({ email: 'eve@test.dev', password: 'password123' })).status).toBe(401);
    const ok = await request(app).post('/api/auth/register').send({ name: 'Dan', email: 'dan@test.dev', password: 'password123', inviteCode: code.toLowerCase() });
    expect(ok.status).toBe(201);
    const dan = { Authorization: `Bearer ${ok.body.data.token}` };
    const fam = (await request(app).get('/api/family').set(dan)).body.data;
    expect(fam.members).toHaveLength(3);
    expect(fam.isOwner).toBe(false);
    expect((await alice.get('/api/family')).body.data.members).toHaveLength(3);
    const plain = await request(app).post('/api/auth/register').send({ name: 'Zed', email: 'zed@test.dev', password: 'password123', inviteCode: '' });
    expect(plain.status).toBe(201);
    expect((await request(app).get('/api/family').set({ Authorization: `Bearer ${plain.body.data.token}` })).body.data).toBeNull();
  });
});
