import { Router, type RequestHandler } from 'express';
import { requireAuth } from '../middleware/auth';
import { viewAs } from '../middleware/viewAs';
import { validate } from '../middleware/validate';
import * as c from '../controllers';
import { idParam } from '../validators/common';
import {
  brandSchema, brandUpdateSchema, calendarQuery, exportQuery, goalSchema, goalUpdateSchema, loginSchema, monthsQuery,
  familyCreateSchema, familyJoinSchema, rangeQuery, registerSchema, settingsSchema, weeksQuery,
} from '../validators/misc';
import { adjustmentSchema, purchaseBodySchema, purchasePreviewSchema, purchaseQuerySchema } from '../validators/purchase';
import { smokingBodySchema, smokingQuerySchema } from '../validators/smoking';

const router = Router();

// Public
const authRouter = Router();
authRouter.post('/register', validate(registerSchema), c.authController.register);
authRouter.post('/login', validate(loginSchema), c.authController.login);
authRouter.get('/me', requireAuth, c.authController.me);
router.use('/auth', authRouter);
router.get('/health', (_req, res) => res.json({ success: true, data: { status: 'ok' } }));

// Everything below requires a valid JWT
router.use(requireAuth);

router.get('/settings', c.settingsController.get);
router.put('/settings', validate(settingsSchema), c.settingsController.update);

// Family management always acts on the signed-in user (never a viewed member)
const familyRouter = Router();
familyRouter.get('/', c.familyController.get);
familyRouter.post('/', validate(familyCreateSchema), c.familyController.create);
familyRouter.put('/', validate(familyCreateSchema), c.familyController.rename);
familyRouter.post('/join', validate(familyJoinSchema), c.familyController.join);
familyRouter.post('/leave', c.familyController.leave);
familyRouter.post('/invite/regenerate', c.familyController.regenerate);
familyRouter.delete('/members/:id', validate(idParam, 'params'), c.familyController.removeMember);
router.use('/family', familyRouter);

// Everything below serves the *viewed* member's data (read-only) when X-View-As is sent
router.use(viewAs);

const dashboard = Router();
dashboard.get('/overview', c.dashboardController.overview);
dashboard.get('/consumption', validate(rangeQuery, 'query'), c.dashboardController.consumption);
dashboard.get('/expenses', validate(monthsQuery, 'query'), c.dashboardController.expenses);
dashboard.get('/time-distribution', validate(rangeQuery, 'query'), c.dashboardController.timeDistribution);
dashboard.get('/trends', validate(rangeQuery, 'query'), c.dashboardController.trends);
router.use('/dashboard', dashboard);

/** Purchases and smoking entries are an append-only ledger: once recorded they can never be edited or deleted. */
const immutable: RequestHandler = (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  res.status(405).set('Allow', 'GET').json({ success: false, error: { code: 'IMMUTABLE', message: 'Entries are permanent: purchases and smoking logs cannot be edited or deleted.' } });
};

const brands = Router();
brands.post('/', validate(brandSchema), c.brandController.create);
brands.get('/', c.brandController.list);
brands.get('/:id', validate(idParam, 'params'), c.brandController.get);
brands.put('/:id', validate(idParam, 'params'), validate(brandUpdateSchema), c.brandController.update);
brands.delete('/:id', validate(idParam, 'params'), c.brandController.remove);
router.use('/brands', brands);

const purchases = Router();
purchases.post('/preview', validate(purchasePreviewSchema), c.purchaseController.preview);
purchases.post('/', validate(purchaseBodySchema), c.purchaseController.create);
purchases.get('/', validate(purchaseQuerySchema, 'query'), c.purchaseController.list);
purchases.get('/:id', validate(idParam, 'params'), c.purchaseController.get);
purchases.all('/:id', immutable);
router.use('/purchases', purchases);

const smoking = Router();
smoking.post('/', validate(smokingBodySchema), c.smokingController.create);
smoking.get('/', validate(smokingQuerySchema, 'query'), c.smokingController.list);
smoking.get('/:id', validate(idParam, 'params'), c.smokingController.get);
smoking.all('/:id', immutable);
router.use('/smoking', smoking);

const inventory = Router();
inventory.get('/summary', c.inventoryController.summary);
inventory.get('/by-brand', c.inventoryController.byBrand);
inventory.get('/batches', c.inventoryController.batches);
inventory.post('/adjustment', validate(adjustmentSchema), c.inventoryController.adjustment);
router.use('/inventory', inventory);

const analytics = Router();
analytics.get('/daily', validate(rangeQuery, 'query'), c.analyticsController.daily);
analytics.get('/weekly', validate(weeksQuery, 'query'), c.analyticsController.weekly);
analytics.get('/monthly', validate(monthsQuery, 'query'), c.analyticsController.monthly);
analytics.get('/hourly', validate(rangeQuery, 'query'), c.analyticsController.hourly);
analytics.get('/calendar', validate(calendarQuery, 'query'), c.analyticsController.calendar);
analytics.get('/records', c.analyticsController.records);
router.use('/analytics', analytics);

const expenses = Router();
expenses.get('/summary', c.expenseController.summary);
expenses.get('/monthly', validate(monthsQuery, 'query'), c.expenseController.monthly);
expenses.get('/projections', c.expenseController.projections);
router.use('/expenses', expenses);

const goals = Router();
goals.post('/', validate(goalSchema), c.goalController.create);
goals.get('/', c.goalController.list);
goals.put('/:id', validate(idParam, 'params'), validate(goalUpdateSchema), c.goalController.update);
goals.delete('/:id', validate(idParam, 'params'), c.goalController.remove);
router.use('/goals', goals);

router.get('/export/:dataset', validate(exportQuery, 'query'), c.exportController.download);

export default router;
