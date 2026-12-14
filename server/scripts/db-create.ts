import mysql from 'mysql2/promise';
import { env } from '../src/config/env.js';

const ALLOWED_DATABASES = new Set(['gradpath', 'gradpath_test']);
const targets = [...new Set([env.DB_NAME, env.DB_TEST_NAME])];

for (const name of targets) {
  if (!ALLOWED_DATABASES.has(name)) {
    throw new Error(
      `Nama database "${name}" tidak diizinkan. Hanya gradpath dan gradpath_test yang boleh dibuat.`,
    );
  }
}

const conn = await mysql.createConnection({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
});

try {
  for (const name of targets) {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${name}\`
       CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    console.log(`ok: database ${name} siap`);
  }
} finally {
  await conn.end();
}
