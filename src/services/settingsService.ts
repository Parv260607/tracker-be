import { User } from '../models/User';
import { Brand } from '../models/Brand';
import { notFound, badRequest } from '../utils/errors';
import { publicUser } from './authService';

export async function updateSettings(userId: string, input: Record<string, any>) {
  const set: Record<string, unknown> = {};
  for (const k of ['name', 'currency', 'timezone']) if (input[k] !== undefined) set[k] = input[k];
  for (const k of ['defaultCigarettesPerBox', 'dailyTarget', 'goalNotifications', 'stockWarnings', 'allowUntrackedConsumption', 'theme'])
    if (input[k] !== undefined) set[`settings.${k}`] = input[k];
  if (input.defaultBrandId !== undefined) {
    if (input.defaultBrandId && !(await Brand.exists({ _id: input.defaultBrandId, userId }))) throw badRequest('Default brand does not exist');
    set['settings.defaultBrandId'] = input.defaultBrandId ?? null;
  }
  // Timezone is only a display/bucketing preference; stored events are UTC instants and are never rewritten.
  const user = await User.findByIdAndUpdate(userId, { $set: set }, { new: true, runValidators: true });
  if (!user) throw notFound('User');
  return publicUser(user);
}
