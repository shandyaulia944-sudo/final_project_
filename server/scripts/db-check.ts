import mysql from 'mysql2/promise';
import { env } from '../src/config/env.js';

const conn = await mysql.createConnection({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
});

try {
  const [versionRows] = await conn.query<mysql.RowDataPacket[]>(
    'SELECT VERSION() AS version, @@innodb_lock_wait_timeout AS lock_wait_timeout',
  );
  const info = versionRows[0];

  console.log(`MySQL ${String(info?.version ?? '?')} (lock_wait_timeout global: ${String(info?.lock_wait_timeout ?? '?')})`);

  for (const name of [env.DB_NAME, env.DB_TEST_NAME]) {
    const [tableRows] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS total
         FROM information_schema.tables
        WHERE table_schema = ?`,
      [name],
    );
    const total = Number(tableRows[0]?.total ?? 0);
    console.log(`- ${name}: ${total} tabel`);
  }

  const expectedTables = [
    'users',
    'dosens',
    'pengajuans',
    'pembimbings',
    'api_tokens',
  ];

  const [existingRows] = await conn.query<mysql.RowDataPacket[]>(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = ?
        AND table_name IN (?)`,
    [env.DB_NAME, expectedTables],
  );

  const existing = new Set(
    existingRows.map((row) => String(row.TABLE_NAME ?? row.table_name)),
  );
  const missing = expectedTables.filter((table) => !existing.has(table));

  if (missing.length > 0) {
    console.log(`- tabel GradPath belum ada: ${missing.join(', ')} (dibuat pada Tahap 4.1)`);
  } else {
    console.log('- semua tabel GradPath sudah ada');
  }

  console.log(`- database aktif untuk NODE_ENV=${env.NODE_ENV}: ${env.databaseName}`);
} finally {
  await conn.end();
}
