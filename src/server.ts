import app from './app';
import { closeDb } from './config/db';
import { getEnv } from './config/env';
import { logger } from './shared/logging/logger';

const env = getEnv();
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'fukuro_server_started');
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'fukuro_server_shutting_down');
  server.close(async () => {
    await closeDb();
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
