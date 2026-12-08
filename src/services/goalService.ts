import { Types } from 'mongoose';
import { Goal } from '../models/Goal';
import { inventorySummary } from './inventoryService';
import { loadLogs } from './queries';
import { notFound } from '../utils/errors';
import { dayjs, inTz, periodStarts } from '../utils/time';

const sum = (xs: { quantity: number }[]) => xs.reduce((s, l) => s + l.quantity, 0);

export interface GoalProgress {
  goalType: string;
  target: number;
  current: number;
  percent: number;
  status: 'ON_TRACK' | 'NEAR_LIMIT' | 'LIMIT_REACHED' | 'EXCEEDED';
  message: string;
  unit: 'cigarettes' | 'paise' | 'per day';
  extra?: Record<string, unknown>;
}

function statusFor(current: number, target: number): GoalProgress['status'] {
  if (target <= 0) return current > 0 ? 'EXCEEDED' : 'ON_TRACK';
  if (current > target) return 'EXCEEDED';
  if (current === target) return 'LIMIT_REACHED';
  return current / target >= 0.8 ? 'NEAR_LIMIT' : 'ON_TRACK';
}

/** Non-judgmental wording. Progress is computed from real records only - nothing is ever adjusted. */
async function progressFor(g: { goalType: string; targetValue: number; startDate: Date }, userId: string, tz: string): Promise<GoalProgress> {
  const { todayStart, weekStart, monthStart } = periodStarts(tz);
  const now = new Date();
  if (g.goalType === 'DAILY_LIMIT') {
    const logs = await loadLogs(userId, todayStart, now);
    const current = sum(logs);
    const status = statusFor(current, g.targetValue);
    return {
      goalType: g.goalType, target: g.targetValue, current, unit: 'cigarettes', status,
      percent: Math.round((current / g.targetValue) * 100),
      message:
        status === 'EXCEEDED' ? `You're ${current - g.targetValue} over today's limit of ${g.targetValue}. Tomorrow is a fresh start.`
        : status === 'LIMIT_REACHED' ? `You've reached today's limit of ${g.targetValue}.`
        : `${g.targetValue - current} left of today's limit of ${g.targetValue}.`,
    };
  }
  if (g.goalType === 'WEEKLY_LIMIT') {
    const logs = await loadLogs(userId, weekStart, now);
    const current = sum(logs);
    const status = statusFor(current, g.targetValue);
    return {
      goalType: g.goalType, target: g.targetValue, current, unit: 'cigarettes', status,
      percent: Math.round((current / g.targetValue) * 100),
      message:
        status === 'EXCEEDED' ? `This week is ${current - g.targetValue} above your limit of ${g.targetValue}.`
        : status === 'LIMIT_REACHED' ? `You've reached this week's limit of ${g.targetValue}.`
        : `${g.targetValue - current} left of this week's limit of ${g.targetValue}.`,
    };
  }
  if (g.goalType === 'MONTHLY_SPEND_LIMIT') {
    const logs = await loadLogs(userId, monthStart, now);
    const current = logs.reduce((s, l) => s + l.totalCost, 0);
    const status = statusFor(current, g.targetValue);
    return {
      goalType: g.goalType, target: g.targetValue, current, unit: 'paise', status,
      percent: Math.round((current / g.targetValue) * 100),
      message:
        status === 'EXCEEDED' ? 'Estimated consumption cost has passed your monthly spending limit.'
        : status === 'LIMIT_REACHED' ? 'You have reached your monthly spending limit.'
        : 'Within your monthly spending limit so far.',
    };
  }
  // REDUCTION_PERCENT: baseline = avg per day in the 14 days before the goal started; current = avg of last 7 days.
  const startKey = inTz(g.startDate, tz).format('YYYY-MM-DD');
  const baseFrom = dayjs.tz(startKey, tz).subtract(14, 'day').toDate();
  const baseLogs = await loadLogs(userId, baseFrom, dayjs.tz(startKey, tz).toDate());
  const baseline = sum(baseLogs) / 14;
  const recentFrom = dayjs(now).subtract(7, 'day').toDate();
  const current = sum(await loadLogs(userId, recentFrom, now)) / 7;
  const targetPerDay = baseline * (1 - g.targetValue / 100);
  const achieved = baseline > 0 ? Math.round(((baseline - current) / baseline) * 1000) / 10 : 0;
  const status: GoalProgress['status'] = baseline === 0 ? 'ON_TRACK' : current <= targetPerDay ? 'LIMIT_REACHED' : current <= baseline ? 'NEAR_LIMIT' : 'EXCEEDED';
  return {
    goalType: g.goalType, target: g.targetValue, current: Math.round(current * 100) / 100, unit: 'per day', status,
    percent: baseline > 0 ? Math.max(0, Math.round((achieved / g.targetValue) * 100)) : 0,
    message:
      baseline === 0 ? 'Not enough earlier data to compute a baseline yet.'
      : `Baseline ${baseline.toFixed(1)}/day → last 7 days ${current.toFixed(1)}/day (${achieved}% change; target ${g.targetValue}% lower).`,
    extra: { baselinePerDay: Math.round(baseline * 100) / 100, targetPerDay: Math.round(targetPerDay * 100) / 100, achievedPercent: achieved },
  };
}

export async function listGoals(userId: string, tz: string) {
  const goals = await Goal.find({ userId }).sort({ createdAt: -1 }).lean();
  return Promise.all(
    goals.map(async (g) => ({
      ...g,
      progress: g.isActive && (!g.endDate || g.endDate >= new Date()) ? await progressFor(g, userId, tz) : null,
    })),
  );
}

export async function createGoal(userId: string, input: { goalType: string; targetValue: number; startDate?: Date; endDate?: Date | null }) {
  return Goal.create({ ...input, userId, startDate: input.startDate ?? new Date() });
}

export async function updateGoal(userId: string, id: string, input: Record<string, unknown>) {
  const g = await Goal.findOneAndUpdate({ _id: id, userId }, { $set: input }, { new: true });
  if (!g) throw notFound('Goal');
  return g;
}

export async function deleteGoal(userId: string, id: string) {
  const r = await Goal.deleteOne({ _id: id, userId });
  if (!r.deletedCount) throw notFound('Goal');
}

export interface Alert {
  type: 'GOAL' | 'LOW_STOCK' | 'UNTRACKED';
  level: 'info' | 'warning';
  message: string;
}

/** Alerts returned after logging; never alters any record. */
export async function evaluateAlerts(userId: string, tz: string, settings: { goalNotifications?: boolean; stockWarnings?: boolean; dailyTarget?: number | null }) {
  const alerts: Alert[] = [];
  if (settings.goalNotifications !== false) {
    const goals = await Goal.find({ userId: new Types.ObjectId(userId), isActive: true, goalType: { $ne: 'REDUCTION_PERCENT' } }).lean();
    for (const g of goals) {
      if (g.endDate && g.endDate < new Date()) continue;
      const p = await progressFor(g, userId, tz);
      if (p.status === 'LIMIT_REACHED' || p.status === 'EXCEEDED') alerts.push({ type: 'GOAL', level: 'warning', message: p.message });
      else if (p.status === 'NEAR_LIMIT') alerts.push({ type: 'GOAL', level: 'info', message: p.message });
    }
    if (settings.dailyTarget != null && !goals.some((g) => g.goalType === 'DAILY_LIMIT')) {
      const today = sum(await loadLogs(userId, periodStarts(tz).todayStart, new Date()));
      if (today >= settings.dailyTarget && settings.dailyTarget > 0)
        alerts.push({ type: 'GOAL', level: 'warning', message: `You've reached your daily target of ${settings.dailyTarget}.` });
    }
  }
  if (settings.stockWarnings !== false) {
    const inv = await inventorySummary(userId);
    if (inv.available <= 5) alerts.push({ type: 'LOW_STOCK', level: 'info', message: `Only ${inv.available} cigarette(s) left in stock.` });
  }
  return alerts;
}

