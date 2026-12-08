import { NextFunction, Request, Response } from 'express';
import { Types } from 'mongoose';
import { resolveViewTarget } from '../services/familyService';
import { AppError } from '../utils/errors';

/**
 * Family sharing: a member may send `X-View-As: <memberId>` to read a family member's data.
 * Reads only - any write while viewing someone else is refused. From here on `req.user` is the
 * *subject* whose data is served; `req.viewer` is the signed-in user.
 */
export async function viewAs(req: Request, _res: Response, next: NextFunction) {
  try {
    const target = req.headers['x-view-as'];
    if (!target || typeof target !== 'string' || target === req.user!.id) return next();
    if (!Types.ObjectId.isValid(target)) throw new AppError(400, 'BAD_REQUEST', 'Invalid X-View-As');
    const member = await resolveViewTarget(req.user!.id, target);
    if (!member) throw new AppError(403, 'FORBIDDEN', 'That person is not in your family.');
    if (!['GET', 'HEAD'].includes(req.method)) throw new AppError(403, 'READ_ONLY', `You are viewing ${member.name}'s data, which is read-only.`);
    req.viewer = req.user;
    req.user = { id: String(member._id), timezone: member.timezone, currency: member.currency, settings: member.settings, name: member.name, email: member.email };
    next();
  } catch (e) {
    next(e);
  }
}
