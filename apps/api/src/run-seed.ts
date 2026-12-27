import { createDatabase } from './db.js';
import { seed, SeedError } from './seed.js';

async function main() {
  if (!process.env.DATABASE_URL)
    throw new SeedError('Set DATABASE_URL before seeding.');
  const db = createDatabase(process.env.DATABASE_URL);
  try {
    await seed(db, process.env);
    console.log('Demo seed complete.');
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof SeedError ? error.message : 'Database seeding failed.',
  );
  process.exitCode = 1;
});
