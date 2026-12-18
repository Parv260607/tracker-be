import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { validated } from '../middleware/validate';
import * as auth from '../services/authService';
import * as brands from '../services/brandService';
import * as purchases from '../services/purchaseService';
import * as smoking from '../services/smokingService';
import * as inventory from '../services/inventoryService';
import * as dashboard from '../services/dashboardService';
import * as analytics from '../services/analyticsService';
import * as expenses from '../services/expenseService';
import * as goals from '../services/goalService';
import * as settings from '../services/settingsService';
import * as exporter from '../services/exportService';
import * as family from '../services/familyService';
import { computeTotals } from '../services/purchaseService';

const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });
const uid = (req: Request) => req.user!.id;
const tz = (req: Request) => req.user!.timezone;
const q = <T>(req: Request) => validated<T>(req, 'query');
const idOf = (req: Request) => req.params.id;

export const authController = {
  register: asyncHandler(async (req, res) => ok(res, await auth.register(req.body, req.ip ?? 'unknown'), 201)),
  login: asyncHandler(async (req, res) => ok(res, await auth.login(req.body))),
  me: asyncHandler(async (req, res) => ok(res, await auth.me(uid(req)))),
};

export const settingsController = {
  get: asyncHandler(async (req, res) => ok(res, await auth.me(uid(req)))),
  update: asyncHandler(async (req, res) => ok(res, await settings.updateSettings(uid(req), req.body))),
};

export const brandController = {
  list: asyncHandler(async (req, res) => ok(res, await brands.listBrands(uid(req)))),
  get: asyncHandler(async (req, res) => ok(res, await brands.getBrand(uid(req), idOf(req)))),
  create: asyncHandler(async (req, res) => ok(res, await brands.createBrand(uid(req), req.body), 201)),
  update: asyncHandler(async (req, res) => ok(res, await brands.updateBrand(uid(req), idOf(req), req.body))),
  remove: asyncHandler(async (req, res) => {
    await brands.deleteBrand(uid(req), idOf(req));
    ok(res, { deleted: true });
  }),
};

export const purchaseController = {
  list: asyncHandler(async (req, res) => ok(res, await purchases.listPurchases(uid(req), tz(req), q(req)))),
  get: asyncHandler(async (req, res) => ok(res, await purchases.getPurchase(uid(req), idOf(req)))),
  create: asyncHandler(async (req, res) => ok(res, await purchases.createPurchase(uid(req), req.body), 201)),
  preview: asyncHandler(async (req, res) => ok(res, computeTotals(req.body))),
};

export const smokingController = {
  list: asyncHandler(async (req, res) => ok(res, await smoking.listSmokingLogs(uid(req), tz(req), q(req)))),
  get: asyncHandler(async (req, res) => ok(res, await smoking.getSmokingLog(uid(req), idOf(req)))),
  create: asyncHandler(async (req, res) => {
    const allowUntracked = Boolean(req.user!.settings?.allowUntrackedConsumption);
    const together = req.body.together ? await smoking.createTogetherLog(uid(req), req.body, allowUntracked) : null;
    const log = together ? together.log : await smoking.createSmokingLog(uid(req), req.body, allowUntracked);
    const alerts = await goals.evaluateAlerts(uid(req), tz(req), req.user!.settings ?? {});
    if (log && log.untrackedQuantity > 0)
      alerts.push({ type: 'UNTRACKED', level: 'info', message: `${log.untrackedQuantity} cigarette(s) logged as untracked (no purchase batch covers them).` });
    ok(res, { log, alerts, ...(together ? { partnerName: together.partnerName } : {}) }, 201);
  }),
};

export const inventoryController = {
  summary: asyncHandler(async (req, res) => ok(res, await inventory.inventorySummary(uid(req)))),
  byBrand: asyncHandler(async (req, res) => ok(res, await inventory.inventoryByBrand(uid(req)))),
  batches: asyncHandler(async (req, res) => {
    const { onlyAvailable, brandId } = req.query as Record<string, string | undefined>;
    ok(res, await inventory.inventoryBatches(uid(req), { onlyAvailable: onlyAvailable === 'true', brandId }));
  }),
  adjustment: asyncHandler(async (req, res) => ok(res, await purchases.createAdjustment(uid(req), req.body), 201)),
};

export const dashboardController = {
  overview: asyncHandler(async (req, res) => ok(res, await dashboard.overview(uid(req), tz(req)))),
  consumption: asyncHandler(async (req, res) => ok(res, await dashboard.consumption(uid(req), tz(req), q(req)))),
  expenses: asyncHandler(async (req, res) => ok(res, await dashboard.expenses(uid(req), tz(req), q<{ months: number }>(req).months))),
  timeDistribution: asyncHandler(async (req, res) => ok(res, await dashboard.timeDistribution(uid(req), tz(req), q(req)))),
  trends: asyncHandler(async (req, res) => ok(res, await dashboard.trends(uid(req), tz(req), q(req)))),
};

export const analyticsController = {
  daily: asyncHandler(async (req, res) => ok(res, await analytics.daily(uid(req), tz(req), q(req)))),
  weekly: asyncHandler(async (req, res) => ok(res, await analytics.weekly(uid(req), tz(req), q<{ weeks: number }>(req).weeks))),
  monthly: asyncHandler(async (req, res) => ok(res, await analytics.monthly(uid(req), tz(req), q<{ months: number }>(req).months))),
  hourly: asyncHandler(async (req, res) => ok(res, await analytics.hourly(uid(req), tz(req), q(req)))),
  calendar: asyncHandler(async (req, res) => ok(res, await analytics.calendar(uid(req), tz(req), q<{ month: string }>(req).month))),
  records: asyncHandler(async (req, res) => ok(res, await analytics.records(uid(req), tz(req), req.user!.settings?.dailyTarget ?? null))),
};

export const expenseController = {
  summary: asyncHandler(async (req, res) => ok(res, await expenses.summary(uid(req), tz(req)))),
  monthly: asyncHandler(async (req, res) => ok(res, await expenses.monthly(uid(req), tz(req), q<{ months: number }>(req).months))),
  projections: asyncHandler(async (req, res) => ok(res, await expenses.projections(uid(req), tz(req)))),
};

export const goalController = {
  list: asyncHandler(async (req, res) => ok(res, await goals.listGoals(uid(req), tz(req)))),
  create: asyncHandler(async (req, res) => ok(res, await goals.createGoal(uid(req), req.body), 201)),
  update: asyncHandler(async (req, res) => ok(res, await goals.updateGoal(uid(req), idOf(req), req.body))),
  remove: asyncHandler(async (req, res) => {
    await goals.deleteGoal(uid(req), idOf(req));
    ok(res, { deleted: true });
  }),
};

export const exportController = {
  download: asyncHandler(async (req, res) => {
    const dataset = req.params.dataset as exporter.Dataset;
    if (!exporter.DATASETS.includes(dataset)) return res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Unknown dataset' } });
    const { format } = q<{ format: 'csv' | 'xlsx' | 'json' }>(req);
    const f = await exporter.exportData(uid(req), tz(req), dataset, format);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(f.body);
  }),
};

export const familyController = {
  get: asyncHandler(async (req, res) => ok(res, await family.getFamily(uid(req)))),
  create: asyncHandler(async (req, res) => ok(res, await family.createFamily(uid(req), req.body.name), 201)),
  join: asyncHandler(async (req, res) => ok(res, await family.joinFamily(uid(req), req.body.inviteCode))),
  leave: asyncHandler(async (req, res) => {
    await family.leaveFamily(uid(req));
    ok(res, { left: true });
  }),
  rename: asyncHandler(async (req, res) => ok(res, await family.renameFamily(uid(req), req.body.name))),
  regenerate: asyncHandler(async (req, res) => ok(res, await family.regenerateCode(uid(req)))),
  removeMember: asyncHandler(async (req, res) => {
    await family.removeMember(uid(req), req.params.id);
    ok(res, { removed: true });
  }),
};
