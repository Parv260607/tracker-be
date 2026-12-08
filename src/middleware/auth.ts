import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { User } from '../models/User';
import { unauthorized } from '../utils/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** the signed-in user when `user` has been swapped to a family member being viewed */
      viewer?: { id: string; timezone: string; currency: string; settings: any; name: string; email: string };
      user?: { id: string; timezone: string; currency: string; settings: any; name: string; email: string };
    }
  }
}

export const signToken = (userId: string): string =>
  jwt.sign({ sub: userId }, env.jwtSecret, { expiresIn: env.jwtExpiresIn } as jwt.SignOptions);

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : (req.query.token as string | undefined);
    if (!token) throw unauthorized();
    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(token, env.jwtSecret) as jwt.JwtPayload;
    } catch {
      throw unauthorized('Invalid or expired token');
    }
    const user = await User.findById(payload.sub).lean();
    if (!user) throw unauthorized('User no longer exists');
    req.user = {
      id: String(user._id),
      timezone: user.timezone,
      currency: user.currency,
      settings: user.settings,
      name: user.name,
      email: user.email,
    };
    next();
  } catch (e) {
    next(e);
  }
}
