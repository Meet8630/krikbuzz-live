import { signupSchema } from '@krikbuzz/shared';
import { z } from 'zod';
import { startGame } from './game.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { hashPassword } from './password.js';

const adminSchema = signupSchema.extend({
  password: z
    .string()
    .min(16)
    .max(128)
    .refine((value) => value.trim().length >= 16),
});

export class SeedError extends Error {}

export function readAdmin(env: NodeJS.ProcessEnv) {
  const {
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    ADMIN_NAME: name,
  } = env;
  if (email === undefined && password === undefined && name === undefined)
    return;
  const config = adminSchema.safeParse({
    email,
    password,
    name: name ?? 'Administrator',
  });
  if (!config.success) {
    throw new SeedError(
      'Invalid admin configuration. Set ADMIN_EMAIL and a 16–128 character ADMIN_PASSWORD together, with an optional ADMIN_NAME.',
    );
  }
  return config.data;
}

export async function seed(db: PrismaClient, env: NodeJS.ProcessEnv) {
  const seedValue = z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.int().min(0).max(2147483647))
    .optional()
    .safeParse(env.SIMULATOR_SEED);
  if (!seedValue.success)
    throw new SeedError(
      'SIMULATOR_SEED must be an integer from 0 to 2147483647.',
    );
  const admin = readAdmin(env);
  const account = admin && {
    emailNormalized: admin.email,
    name: admin.name,
    passwordHash: await hashPassword(admin.password),
    role: 'admin' as const,
  };

  await db.$transaction(async (tx) => {
    // The unique insert serializes simultaneous first runs. Never reset a live channel.
    const created = await tx.match.createMany({
      data: [{ id: 'demo', simulationSeed: seedValue.data }],
      skipDuplicates: true,
    });
    if (created.count) await startGame(tx, 'demo', 1);

    if (account) {
      const inserted = await tx.user.createMany({
        data: [account],
        skipDuplicates: true,
      });
      if (!inserted.count) {
        const existing = await tx.user.findUniqueOrThrow({
          where: { emailNormalized: account.emailNormalized },
          select: { role: true, enabled: true },
        });
        if (existing.role !== 'admin' || !existing.enabled) {
          throw new SeedError(
            'Admin email belongs to a fan or disabled account. No changes made.',
          );
        }
      }
    }
  });
}
