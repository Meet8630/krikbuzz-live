import { createApp } from './app.js';
import { createDatabase } from './db.js';
import { readEnv } from './env.js';

function start() {
  let env;
  try {
    env = readEnv(process.env);
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : 'Invalid environment configuration.',
    );
    process.exitCode = 1;
    return;
  }

  const db = createDatabase(env.DATABASE_URL);
  const server = createApp(db, env.JWT_SECRET).listen(
    env.PORT,
    env.HOST,
    () => {
      console.log(`API listening on ${env.HOST}:${env.PORT}`);
    },
  );
  server.once('error', () => {
    console.error('API failed to start.');
    process.exitCode = 1;
  });
  const shutdown = () => {
    server.close(() => {
      void db.$disconnect().catch(() => {
        console.error('API database disconnect failed.');
        process.exitCode = 1;
      });
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

start();
