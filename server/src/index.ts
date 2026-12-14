import { createApp } from './app.js';
import { env } from './config/env.js';
import { closePool, pingDatabase } from './db/pool.js';
import { logger, serializeError } from './lib/logger.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info('server mulai', {
    port: env.PORT,
    env: env.NODE_ENV,
    database: env.databaseName,
  });
});

async function shutdown(signal: string): Promise<void> {
  logger.info('server berhenti', { signal });

  server.close(() => {
    void closePool().finally(() => {
      process.exit(0);
    });
  });

  setTimeout(() => {
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

void pingDatabase()
  .then(() => {
    logger.info('database terhubung', { database: env.databaseName });
  })
  .catch((error: unknown) => {
    logger.warn('database belum dapat dihubungi saat start', {
      database: env.databaseName,
      error: serializeError(error),
    });
  });
