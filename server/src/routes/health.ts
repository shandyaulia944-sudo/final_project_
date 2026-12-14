import { Router } from 'express';
import { pool } from '../db/pool.js';
import { AppError } from '../errors/app-error.js';
import { asyncHandler } from '../middleware/async-handler.js';

export const healthRouter = Router();

healthRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    try {
      await pool.query('SELECT 1');
    } catch {
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Database tidak tersedia.');
    }

    res.status(200).json({
      data: {
        status: 'ok',
        database: 'ok',
      },
    });
  }),
);
