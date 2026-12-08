import ExcelJS from 'exceljs';
import { Types } from 'mongoose';
import { Purchase } from '../models/Purchase';
import { SmokingLog } from '../models/SmokingLog';
import { inventoryBatches } from './inventoryService';
import { monthly as monthlyExpenses } from './expenseService';
import { toCsv } from '../utils/csv';
import { inTz } from '../utils/time';

export const DATASETS = ['purchases', 'smoking', 'inventory', 'expenses', 'all'] as const;
export type Dataset = (typeof DATASETS)[number];
type Row = Record<string, unknown>;
const rupees = (paise: number) => Math.round(paise) / 100;

async function build(userId: string, tz: string): Promise<Record<Exclude<Dataset, 'all'>, Row[]>> {
  const uid = new Types.ObjectId(userId);
  const [purchases, logs, batches, exp] = await Promise.all([
    Purchase.find({ userId: uid }).sort({ purchaseDate: 1 }).lean(),
    SmokingLog.find({ userId: uid }).sort({ smokingDateTime: 1 }).lean(),
    inventoryBatches(userId),
    monthlyExpenses(userId, tz, 60),
  ]);
  const local = (d: Date) => inTz(d, tz).format('YYYY-MM-DD HH:mm');
  return {
    purchases: purchases.map((p) => ({
      id: String(p._id), date: local(p.purchaseDate), kind: p.kind, brand: p.brandNameSnapshot, product: p.productNameSnapshot,
      type: p.purchaseType, boxes: p.boxesPurchased, cigarettesPerBox: p.cigarettesPerBox, totalCigarettes: p.totalCigarettes,
      pricePerBox: rupees(p.pricePerBox), totalAmount: rupees(p.totalAmount), costPerCigarette: Math.round(p.costPerCigarette) / 100,
      remaining: p.remainingQuantity, vendor: p.vendor, notes: p.notes,
    })),
    smoking: logs.map((l) => ({
      id: String(l._id), dateTime: local(l.smokingDateTime), brand: l.brandNameSnapshot, quantity: l.quantity,
      estimatedCost: rupees(l.totalCost), untracked: l.untrackedQuantity, occasion: l.occasion ?? '', mood: l.mood,
      location: l.location, notes: l.notes,
    })),
    inventory: batches.map((b) => ({
      purchaseDate: local(b.purchaseDate), brand: b.brandName, product: b.productName, kind: b.kind, totalCigarettes: b.totalCigarettes,
      consumed: b.consumed, remaining: b.remaining, costPerCigarette: Math.round(b.costPerCigarette) / 100,
      totalAmount: rupees(b.totalAmount), remainingValue: rupees(b.remainingValue),
    })),
    expenses: exp.months.map((m) => ({
      month: m.month, actualSpend: rupees(m.actualSpend), purchasedCigarettes: m.purchasedCigarettes,
      consumptionCost: rupees(m.consumptionCost), smoked: m.smoked,
    })),
  };
}

export async function exportData(userId: string, tz: string, dataset: Dataset, format: 'csv' | 'xlsx' | 'json') {
  const all = await build(userId, tz);
  const sets = dataset === 'all' ? all : { [dataset]: all[dataset] };
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `cigarette-tracker-${dataset}-${stamp}`;

  if (format === 'json') {
    return { filename: `${base}.json`, contentType: 'application/json', body: Buffer.from(JSON.stringify(dataset === 'all' ? sets : sets[dataset], null, 2)) };
  }
  if (format === 'csv') {
    const names = Object.keys(sets);
    const body = names.length === 1 ? toCsv((sets as any)[names[0]]) : names.map((n) => `# ${n}\n${toCsv((sets as any)[n])}`).join('\n\n');
    return { filename: `${base}.csv`, contentType: 'text/csv; charset=utf-8', body: Buffer.from('﻿' + body) };
  }
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sets) as [string, Row[]][]) {
    const ws = wb.addWorksheet(name);
    const cols = rows[0] ? Object.keys(rows[0]) : ['(no data)'];
    ws.columns = cols.map((c) => ({ header: c, key: c, width: Math.max(12, c.length + 2) }));
    ws.getRow(1).font = { bold: true };
    rows.forEach((r) => ws.addRow(r));
  }
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return { filename: `${base}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: buf };
}
