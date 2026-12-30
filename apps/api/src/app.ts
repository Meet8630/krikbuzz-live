import { pipeline } from 'node:stream/promises';
import { activeView, tick } from './simulation.js';
import { historyJson, parseCursor } from './history.js';
import { playerStatistics } from './statistics.js';
import express from 'express';
import type { ErrorRequestHandler } from 'express';
import type { HealthResponse } from '@krikbuzz/shared';
import { createAuth } from './auth.js';
import type { PrismaClient } from './generated/prisma/client.js';

export function createApp(db: PrismaClient, jwtSecret: string) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' } satisfies HealthResponse);
  });

  const auth = createAuth(db, jwtSecret);
  app.use(
    '/api/auth',
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
    auth.router,
  );
  app.use('/api/matches', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const missingMatch = {
    error: { code: 'MATCH_NOT_FOUND', message: 'Match not found.' },
  };
  app.get('/api/matches', async (_req, res) => {
    const matches = await db.$transaction(
      async (tx) => {
        const rows = await tx.match.findMany({
          where: { enabled: true },
          orderBy: { id: 'asc' },
        });
        return Promise.all(
          rows.map(async ({ id, lastSeq }) => ({
            id,
            lastSeq: Number(lastSeq),
            active: await activeView(tx, id),
          })),
        );
      },
      { isolationLevel: 'RepeatableRead' },
    );
    res.json({ matches });
  });

  app.get('/api/matches/:id/balls', async (req, res) => {
    const since = parseCursor(req.query.since);
    if (since === null) {
      res.status(400).json({
        error: { code: 'INVALID_CURSOR', message: 'Invalid ball sequence.' },
      });
      return;
    }
    const { id } = req.params;
    const match = await db.match.findUnique({
      where: { id, enabled: true },
      select: { lastSeq: true },
    });
    if (!match) {
      res.status(404).json(missingMatch);
      return;
    }
    if (since > match.lastSeq) {
      res.status(409).json({
        error: {
          code: 'CURSOR_AHEAD',
          message: 'Sequence is ahead of this match.',
        },
      });
      return;
    }
    res.type('json');
    await pipeline(historyJson(db, id, since, match.lastSeq), res);
  });

  app.get('/api/matches/:id/scorecard', async (req, res) => {
    const matchId = req.params.id;
    const card = await db.$transaction(
      async (tx) => {
        const match = await tx.match.findUnique({
          where: { id: matchId, enabled: true },
          select: {
            lastSeq: true,
            games: { where: { state: 'ACTIVE' }, select: { id: true } },
          },
        });
        if (!match) return null;
        const gameId = match.games[0]!.id;
        const players = await tx.player.findMany({
          where: { gameId },
          orderBy: [{ side: 'asc' }, { position: 'asc' }],
          select: { side: true, position: true, displayName: true },
        });
        const balls = await tx.ball.findMany({
          where: { gameId },
          select: {
            side: true,
            strikerPosition: true,
            over: true,
            kind: true,
            batRuns: true,
            extras: true,
            wicket: true,
          },
        });
        return {
          gameId,
          asOfSeq: Number(match.lastSeq),
          players: playerStatistics(players, balls),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    if (!card) {
      res.status(404).json(missingMatch);
      return;
    }
    res.json(card);
  });

  app.post(
    '/api/matches/:id/simulate',
    auth.requireRole('admin'),
    async (req, res) => {
      if (
        req.headers['transfer-encoding'] ||
        Number(req.headers['content-length']) > 0
      ) {
        res.status(400).json({
          error: {
            code: 'INVALID_INPUT',
            message: 'Simulation accepts no body.',
          },
        });
        return;
      }
      try {
        const result = await tick(db, req.params.id as string);
        if (!result) {
          res.status(404).json(missingMatch);
          return;
        }
        res.json(result);
      } catch {
        res.status(503).json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Simulation is unavailable.',
          },
        });
      }
    },
  );

  app.use((_req, res) => {
    res
      .status(404)
      .json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });

  const handleError: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    next,
  ) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? error.status
        : undefined;
    if (status === 400 || status === 413 || status === 415) {
      const code = {
        400: 'INVALID_INPUT',
        413: 'BODY_TOO_LARGE',
        415: 'UNSUPPORTED_MEDIA_TYPE',
      }[status];
      res
        .status(status)
        .json({ error: { code, message: 'Request body was rejected.' } });
      return;
    }
    console.error('Unhandled API request error');
    res
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'Request failed.' } });
  };
  app.use(handleError);
  return app;
}
