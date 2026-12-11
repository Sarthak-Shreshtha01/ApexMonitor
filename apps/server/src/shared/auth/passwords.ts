import argon2 from 'argon2';
import { config } from '@config';

/** argon2id with the server pepper: the one place passwords are hashed and checked. */
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password + config.ARGON2_PEPPER, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 });
}

export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password + config.ARGON2_PEPPER);
}
