import bcrypt from 'bcryptjs';
import { User } from '../models/User';
import { signToken } from '../middleware/auth';
import { AppError, unauthorized } from '../utils/errors';
import { DEFAULT_TZ } from '../utils/time';

const publicUser = (u: any) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  timezone: u.timezone,
  currency: u.currency,
  settings: u.settings,
});

export async function register(input: { name: string; email: string; password: string; timezone?: string }) {
  if (await User.exists({ email: input.email })) throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
  const passwordHash = await bcrypt.hash(input.password, 10);
  const user = await User.create({ name: input.name, email: input.email, passwordHash, timezone: input.timezone ?? DEFAULT_TZ });
  return { token: signToken(String(user._id)), user: publicUser(user) };
}

export async function login(input: { email: string; password: string }) {
  const user = await User.findOne({ email: input.email }).select('+passwordHash');
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) throw unauthorized('Incorrect email or password');
  return { token: signToken(String(user._id)), user: publicUser(user) };
}

export async function me(userId: string) {
  const user = await User.findById(userId);
  if (!user) throw unauthorized();
  return publicUser(user);
}

export { publicUser };
