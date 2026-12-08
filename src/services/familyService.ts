import crypto from 'crypto';
import { Family } from '../models/Family';
import { User } from '../models/User';
import { AppError, badRequest, conflict, notFound } from '../utils/errors';

const MAX_MEMBERS = 10;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alike characters

const newCode = () => Array.from(crypto.randomBytes(10), (b) => ALPHABET[b % ALPHABET.length]).join('');

// crude brute-force guard for invite codes: 10 failed attempts / hour / user (in-memory, single process)
const failures = new Map<string, number[]>();
function checkAttempts(userId: string) {
  const now = Date.now();
  const recent = (failures.get(userId) ?? []).filter((t) => now - t < 3600_000);
  failures.set(userId, recent);
  if (recent.length >= 10) throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong invite codes. Try again in an hour.');
}

const memberView = (u: any, ownerId: string) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  timezone: u.timezone,
  currency: u.currency,
  isOwner: String(u._id) === ownerId,
});

export async function getFamily(userId: string) {
  const me = await User.findById(userId).lean();
  if (!me?.familyId) return null;
  const family = await Family.findById(me.familyId).lean();
  if (!family) {
    await User.updateOne({ _id: userId }, { familyId: null });
    return null;
  }
  const users = await User.find({ familyId: family._id }).sort({ createdAt: 1 }).lean();
  const ownerId = String(family.ownerId);
  return {
    id: String(family._id),
    name: family.name,
    ownerId,
    isOwner: ownerId === userId,
    inviteCode: ownerId === userId ? family.inviteCode : null,
    members: users.map((u) => memberView(u, ownerId)),
  };
}

export async function createFamily(userId: string, name: string) {
  const me = await User.findById(userId);
  if (!me) throw notFound('User');
  if (me.familyId) throw conflict('ALREADY_IN_FAMILY', 'You are already in a family. Leave it first.');
  const family = await Family.create({ name, ownerId: me._id, inviteCode: newCode() });
  me.familyId = family._id;
  await me.save();
  return getFamily(userId);
}

/** Finds the family an invite code belongs to (rate-limited per `key`), or throws if it is wrong or the family is full. */
export async function resolveInvite(code: string, key: string) {
  checkAttempts(key);
  const family = await Family.findOne({ inviteCode: code.trim().toUpperCase() });
  if (!family) {
    failures.set(key, [...(failures.get(key) ?? []), Date.now()]);
    throw badRequest('That invite code is not valid.');
  }
  if ((await User.countDocuments({ familyId: family._id })) >= MAX_MEMBERS) throw conflict('FAMILY_FULL', `A family can have at most ${MAX_MEMBERS} members.`);
  return family;
}

export async function joinFamily(userId: string, code: string) {
  const me = await User.findById(userId);
  if (!me) throw notFound('User');
  if (me.familyId) throw conflict('ALREADY_IN_FAMILY', 'You are already in a family. Leave it first.');
  const family = await resolveInvite(code, userId);
  me.familyId = family._id;
  await me.save();
  return getFamily(userId);
}

export async function leaveFamily(userId: string) {
  const me = await User.findById(userId);
  if (!me?.familyId) throw badRequest('You are not in a family.');
  const family = await Family.findById(me.familyId);
  me.familyId = null;
  await me.save();
  if (!family) return;
  const rest = await User.find({ familyId: family._id }).sort({ createdAt: 1 });
  if (!rest.length) await Family.deleteOne({ _id: family._id });
  else if (String(family.ownerId) === userId) {
    family.ownerId = rest[0]._id; // hand ownership to the longest-standing member
    await family.save();
  }
}

async function ownedFamily(userId: string) {
  const me = await User.findById(userId).lean();
  const family = me?.familyId ? await Family.findById(me.familyId) : null;
  if (!family) throw badRequest('You are not in a family.');
  if (String(family.ownerId) !== userId) throw new AppError(403, 'FORBIDDEN', 'Only the family owner can do that.');
  return family;
}

export async function removeMember(ownerId: string, memberId: string) {
  const family = await ownedFamily(ownerId);
  if (memberId === ownerId) throw badRequest('Use "leave family" to remove yourself.');
  const r = await User.updateOne({ _id: memberId, familyId: family._id }, { familyId: null });
  if (!r.matchedCount) throw notFound('Member');
}

export async function regenerateCode(ownerId: string) {
  const family = await ownedFamily(ownerId);
  family.inviteCode = newCode();
  await family.save();
  return getFamily(ownerId);
}

export async function renameFamily(ownerId: string, name: string) {
  const family = await ownedFamily(ownerId);
  family.name = name;
  await family.save();
  return getFamily(ownerId);
}

/** Resolve whose data a request should read: only members of the same family, never yourself-via-header abuse. */
export async function resolveViewTarget(viewerId: string, targetId: string) {
  const [viewer, target] = await Promise.all([User.findById(viewerId).lean(), User.findById(targetId).lean()]);
  if (!viewer?.familyId || !target?.familyId || String(viewer.familyId) !== String(target.familyId)) return null;
  return target;
}
