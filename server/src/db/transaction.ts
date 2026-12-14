import type { PoolConnection } from 'mysql2/promise';
import { env } from '../config/env.js';
import { pool } from './pool.js';

export interface MysqlErrorLike {
  errno?: number;
  code?: string;
  sqlState?: string;
  sqlMessage?: string;
  message?: string;
}

export function asMysqlError(error: unknown): MysqlErrorLike | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }

  return error as MysqlErrorLike;
}

export function getMysqlErrno(error: unknown): number | undefined {
  return asMysqlError(error)?.errno;
}

export function isDeadlockError(error: unknown): boolean {
  return getMysqlErrno(error) === 1213;
}

export function isLockWaitTimeoutError(error: unknown): boolean {
  return getMysqlErrno(error) === 1205;
}

export function isDuplicateEntryError(error: unknown): boolean {
  return getMysqlErrno(error) === 1062;
}

export function isCheckConstraintError(error: unknown): boolean {
  return getMysqlErrno(error) === 3819;
}

/**
 * Menjalankan pekerjaan dalam satu transaksi pada satu koneksi pool.
 * Semua query wajib memakai `conn`, bukan `pool`.
 */
export async function withTransaction<T>(
  work: (conn: PoolConnection) => Promise<T>,
): Promise<T> {
  const conn = await pool.getConnection();

  try {
    await conn.query(
      `SET SESSION innodb_lock_wait_timeout = ${Math.trunc(env.INNODB_LOCK_WAIT_TIMEOUT)}`,
    );
    await conn.beginTransaction();

    const result = await work(conn);

    await conn.commit();
    return result;
  } catch (error) {
    try {
      await conn.rollback();
    } catch {
      // Rollback gagal berarti koneksi sudah tidak dapat dipakai; error asli tetap dilempar.
    }

    throw error;
  } finally {
    conn.release();
  }
}

export interface DeadlockRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function jitter(maxMs: number): number {
  return Math.floor(Math.random() * maxMs);
}

/**
 * Retry terbatas hanya untuk deadlock MySQL 1213.
 * Setiap percobaan mengulang seluruh transaksi dari awal.
 */
export async function withDeadlockRetry<T>(
  work: (conn: PoolConnection) => Promise<T>,
  options: DeadlockRetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 20;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await withTransaction(work);
    } catch (error) {
      lastError = error;

      if (!isDeadlockError(error) || attempt === maxAttempts) {
        throw error;
      }

      await delay(baseDelayMs * attempt + jitter(baseDelayMs));
    }
  }

  throw lastError;
}
