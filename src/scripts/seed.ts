/**
 * Seeds a demo account with ~90 days of realistic data.
 *   npm run seed            (creates demo@example.com / password123, replaces its data)
 *   SEED_EMAIL=you@x.com SEED_NAME=You SEED_PASSWORD=secret npm run seed
 * Purchases and logs are inserted directly, then FIFO is run once per brand.
 */
import bcrypt from 'bcryptjs';
import { connectDb, disconnectDb } from '../config/db';
import { User } from '../models/User';
import { Brand } from '../models/Brand';
import { Purchase } from '../models/Purchase';
import { SmokingLog, OCCASIONS } from '../models/SmokingLog';
import { Goal } from '../models/Goal';
import { InventoryTransaction } from '../models/InventoryTransaction';
import { reallocateBrand } from '../services/inventoryService';
import { computeTotals } from '../services/purchaseService';
import { dayjs } from '../utils/time';

const TZ = 'Asia/Kolkata';
const EMAIL = (process.env.SEED_EMAIL ?? 'demo@example.com').trim().toLowerCase();
const NAME = process.env.SEED_NAME ?? 'Demo User';
const PASSWORD = process.env.SEED_PASSWORD ?? 'password123';

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];

export async function seedDemo() {
  await User.findOneAndDelete({ email: EMAIL }).then(async (old) => {
    if (!old) return;
    await Promise.all([Brand, Purchase, SmokingLog, Goal, InventoryTransaction].map((m) => (m as any).deleteMany({ userId: old._id })));
  });
  const user = await User.create({
    name: NAME, email: EMAIL, passwordHash: await bcrypt.hash(PASSWORD, 10), timezone: TZ,
    settings: { dailyTarget: 8, defaultCigarettesPerBox: 20 },
  });
  const userId = user._id;
  const classic = await Brand.create({ userId, brandName: 'Classic', productName: 'Regular', cigarettesPerBox: 20, defaultBoxPrice: 18000 });
  const gold = await Brand.create({ userId, brandName: 'Gold Flake', productName: 'Kings', cigarettesPerBox: 10, defaultBoxPrice: 16000 });
  user.set('settings.defaultBrandId', classic._id);
  await user.save();

  const brands = [
    { b: classic, perBox: 20, priceFor: (day: number) => 17000 + (day > 45 ? 1000 : 0) + (day > 75 ? 1000 : 0) },
    { b: gold, perBox: 10, priceFor: () => 15500 },
  ];
  const stock = new Map<string, number>();
  const purchases: any[] = [];
  const logs: any[] = [];
  const hours = [7, 9, 11, 13, 15, 17, 19, 21, 23];
  const days = 90;

  for (let i = days; i >= 0; i--) {
    const day = dayjs.tz(dayjs().tz(TZ).subtract(i, 'day').format('YYYY-MM-DD'), TZ);
    const isWeekend = [0, 6].includes(day.day());
    // gentle downward trend over 90 days, weekends slightly higher
    const base = 9 - (days - i) / 30 + (isWeekend ? 1.5 : 0);
    const count = Math.max(2, Math.round(base + rnd() * 4 - 2));
    const slots = [...hours].sort(() => rnd() - 0.5).slice(0, Math.min(count, hours.length)).sort((a, c) => a - c);
    let remainingToLog = count;
    slots.forEach((h, idx) => {
      const qty = idx === slots.length - 1 ? remainingToLog : Math.min(remainingToLog, rnd() < 0.2 ? 2 : 1);
      remainingToLog -= qty;
      if (qty <= 0) return;
      const choice = rnd() < 0.82 ? brands[0] : brands[1];
      const key = String(choice.b._id);
      const at = day.hour(h).minute(Math.floor(rnd() * 55)).toDate();
      if ((stock.get(key) ?? 0) < qty) {
        const boxes = pick([1, 2, 2, 3]);
        const t = computeTotals({ purchaseType: boxes === 1 ? 'BOX' : 'MULTI_BOX', boxesPurchased: boxes, cigarettesPerBox: choice.perBox, pricePerBox: choice.priceFor(days - i) });
        const when = dayjs(at).subtract(1, 'hour').toDate();
        purchases.push({
          userId, kind: 'PURCHASE', brandId: choice.b._id, brandNameSnapshot: choice.b.brandName, productNameSnapshot: choice.b.productName,
          ...t, purchaseDate: when, vendor: pick(['Corner shop', 'Station kiosk', 'Supermarket']), remainingQuantity: t.totalCigarettes,
        });
        stock.set(key, (stock.get(key) ?? 0) + t.totalCigarettes);
      }
      stock.set(key, stock.get(key)! - qty);
      logs.push({
        userId, brandId: choice.b._id, brandNameSnapshot: choice.b.brandName, quantity: qty, smokingDateTime: at,
        occasion: h < 9 ? 'AFTER_WAKING_UP' : h === 9 ? 'AFTER_BREAKFAST' : h === 13 ? 'AFTER_LUNCH' : h >= 21 ? 'AFTER_DINNER' : pick([...OCCASIONS]),
        mood: pick(['', '', 'calm', 'stressed', 'bored']), location: pick(['', 'home', 'office']), notes: '',
      });
    });
  }

  const insertedPurchases = await Purchase.insertMany(purchases);
  await InventoryTransaction.insertMany(
    insertedPurchases.map((p) => ({ userId, brandId: p.brandId, transactionType: 'PURCHASE', purchaseId: p._id, quantity: p.totalCigarettes, transactionDate: p.purchaseDate })),
  );
  await SmokingLog.insertMany(logs);
  await reallocateBrand(userId, classic._id);
  await reallocateBrand(userId, gold._id);
  await Goal.create([
    { userId, goalType: 'DAILY_LIMIT', targetValue: 8, startDate: dayjs().subtract(30, 'day').toDate() },
    { userId, goalType: 'WEEKLY_LIMIT', targetValue: 50, startDate: dayjs().subtract(30, 'day').toDate() },
    { userId, goalType: 'MONTHLY_SPEND_LIMIT', targetValue: 250000, startDate: dayjs().subtract(30, 'day').toDate() },
    { userId, goalType: 'REDUCTION_PERCENT', targetValue: 20, startDate: dayjs().subtract(30, 'day').toDate() },
  ]);

  console.log(`Seeded ${purchases.length} purchases and ${logs.length} smoking entries.`);
  console.log(`Login with  ${EMAIL} / ${PASSWORD === 'password123' ? 'password123' : '(SEED_PASSWORD)'}`);
}

if (require.main === module) {
  connectDb()
    .then(seedDemo)
    .then(() => disconnectDb())
    .catch(async (e) => {
      console.error(e);
      await disconnectDb().catch(() => undefined);
      process.exit(1);
    });
}
