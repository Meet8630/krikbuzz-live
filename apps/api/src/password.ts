import { hash } from '@node-rs/argon2';
import type { Options } from '@node-rs/argon2';

const passwordOptions = {
  // The native library declares Algorithm as a compile-time enum.
  algorithm: 2, // Argon2id
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} satisfies Options;

export function hashPassword(password: string) {
  return hash(password, passwordOptions);
}
