import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Player } from './types.js';

export class ValidationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export function createId(): string {
  return randomBytes(16).toString('hex');
}

export function createToken(): string {
  return randomBytes(32).toString('base64url');
}

export function createRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('');
}

export function createPin(): string {
  return randomInt(1000, 10000).toString();
}

export function hashPin(pin: string, salt = randomBytes(16).toString('hex')): { salt: string; hash: string } {
  return { salt, hash: scryptSync(pin, salt, 32).toString('hex') };
}

export function verifyPin(pin: string, salt: string, expectedHash: string): boolean {
  const actual = scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function buildPlayer(name: string, photo: string | null, pin: string): Player {
  const { salt, hash } = hashPin(pin);
  return {
    id: createId(),
    name,
    photo,
    pinSalt: salt,
    pinHash: hash,
    roleId: null,
    originalRoleId: null,
    alive: true,
    lovers: [],
    potions: { heal: true, poison: true },
    hasShot: false,
    spyObservations: [],
    privateNotes: [],
    createdAt: new Date().toISOString(),
  };
}

export function validateName(value: unknown, label = 'Le nom'): string {
  if (typeof value !== 'string') throw new ValidationError(`${label} est requis.`);
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 24) throw new ValidationError(`${label} doit contenir entre 2 et 24 caractères.`);
  if (/[<>\u0000-\u001f]/.test(name)) throw new ValidationError(`${label} contient des caractères invalides.`);
  return name;
}

export function validatePin(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}$/.test(value)) {
    throw new ValidationError('Le code privé doit contenir exactement 4 chiffres.');
  }
  return value;
}

export function validatePhoto(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=\s]+$/i.test(value)) {
    throw new ValidationError('La photo doit être une image JPEG, PNG ou WebP encodée en base64.');
  }
  if (value.length > 500_000) throw new ValidationError('La photo est trop lourde (maximum environ 375 Ko).');
  return value;
}
