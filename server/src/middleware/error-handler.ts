import type { ErrorRequestHandler } from 'express';
import {
  isCheckConstraintError,
  isDeadlockError,
  isDuplicateEntryError,
  isLockWaitTimeoutError,
  asMysqlError,
} from '../db/transaction.js';
import { AppError } from '../errors/app-error.js';
import { logger, serializeError } from '../lib/logger.js';

function mapDuplicateEntry(error: unknown): AppError | undefined {
  if (!isDuplicateEntryError(error)) {
    return undefined;
  }

  const message = asMysqlError(error)?.sqlMessage ?? '';

  if (message.includes('pembimbings_pengajuan_id_unique')) {
    return AppError.conflict(
      'SUDAH_DIPUTUSKAN',
      'Pengajuan ini sudah memiliki data pembimbing.',
    );
  }

  if (message.includes('pembimbings_mahasiswa_aktif_unique')) {
    return AppError.conflict(
      'KONFLIK_PEMBIMBING',
      'Mahasiswa sudah memiliki pembimbing aktif.',
    );
  }

  if (message.includes('pengajuans_mahasiswa_aktif_unique')) {
    return AppError.conflict(
      'PENGAJUAN_AKTIF_SUDAH_ADA',
      'Mahasiswa sudah memiliki pengajuan aktif.',
    );
  }

  return undefined;
}

function isMalformedJson(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  return (error as { type?: string }).type === 'entity.parse.failed';
}

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (isMalformedJson(error)) {
    return AppError.validation('Body JSON tidak valid.');
  }

  if (isDeadlockError(error) || isLockWaitTimeoutError(error)) {
    return AppError.conflict(
      'KONFLIK_SEMENTARA',
      'Permintaan bentrok dengan proses lain. Muat ulang data lalu coba lagi.',
    );
  }

  if (isCheckConstraintError(error)) {
    return AppError.conflict('KUOTA_PENUH', 'Kuota dosen sudah penuh.');
  }

  const duplicate = mapDuplicateEntry(error);
  if (duplicate) {
    return duplicate;
  }

  return AppError.internal();
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const requestId = res.locals.requestId;
  const appError = toAppError(error);

  const context = {
    request_id: requestId,
    method: req.method,
    path: req.originalUrl,
    code: appError.code,
    status: appError.status,
  };

  if (appError.status >= 500) {
    logger.error('request gagal', {
      ...context,
      error: serializeError(error),
    });
  } else {
    logger.warn('request ditolak', context);
  }

  res.status(appError.status).json({
    message: appError.message,
    code: appError.code,
    ...(appError.errors ? { errors: appError.errors } : {}),
    request_id: requestId,
  });
};
