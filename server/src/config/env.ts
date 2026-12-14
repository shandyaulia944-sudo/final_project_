import 'dotenv/config';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  DB_HOST: z.string().min(1).default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1).default('root'),
  DB_PASSWORD: z.string().default(''),
  DB_NAME: z.string().min(1).default('gradpath'),
  DB_TEST_NAME: z.string().min(1).default('gradpath_test'),
  DB_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(50).default(10),

  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  TOKEN_TTL_HOURS: z.coerce.number().int().positive().max(720).default(12),

  INNODB_LOCK_WAIT_TIMEOUT: z.coerce.number().int().min(1).max(120).default(5),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  const detail = parsed.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`Konfigurasi environment tidak valid: ${detail}`);
}

const raw = parsed.data;

export const env = Object.freeze({
  ...raw,
  databaseName: raw.NODE_ENV === 'test' ? raw.DB_TEST_NAME : raw.DB_NAME,
  corsOrigins: raw.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0),
});

export type Env = typeof env;
