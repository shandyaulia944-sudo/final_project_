import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { closePool } from '../../src/db/pool.js';

const app = createApp();

afterAll(async () => {
  await closePool();
});

describe('GET /api/health', () => {
  it('mengembalikan 200 dan status database ok', async () => {
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: { status: 'ok', database: 'ok' },
    });
    expect(response.headers['x-request-id']).toBeTruthy();
  });

  it('mengembalikan 404 berformat JSON untuk route yang tidak ada', async () => {
    const response = await request(app).get('/api/tidak-ada');

    expect(response.status).toBe(404);
    expect(response.body.code).toBe('NOT_FOUND');
    expect(response.body.request_id).toBeTruthy();
  });
});
