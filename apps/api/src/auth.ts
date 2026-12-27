import { hash, verify } from '@node-rs/argon2';
import type { Options } from '@node-rs/argon2';
import { loginSchema, signupSchema } from '@krikbuzz/shared';
import type { AuthResponse } from '@krikbuzz/shared';
import { Router, json } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { errors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';

const passwordOptions = {
  // The native library declares Algorithm as a compile-time enum.
  algorithm: 2, // Argon2id
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} satisfies Options;
const jwtClaims = { issuer: 'krikbuzz-live', audience: 'krikbuzz-api' };
const publicFields = {
  id: true,
  emailNormalized: true,
  name: true,
  role: true,
} as const;

export function createAuth(db: PrismaClient, secret: string) {
  const key = Buffer.from(secret, 'hex');
  const router = Router();
  const admission = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: { code: 'RATE_LIMITED', message: 'Try again in a minute.' },
    },
  });

  function issueToken(id: string) {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(jwtClaims.issuer)
      .setAudience(jwtClaims.audience)
      .setSubject(id)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(key);
  }

  async function authResponse(
    user: Prisma.UserGetPayload<{ select: typeof publicFields }>,
  ): Promise<AuthResponse> {
    return {
      token: await issueToken(user.id),
      user: {
        id: user.id,
        email: user.emailNormalized,
        name: user.name,
        role: user.role,
      },
    };
  }

  const requireJson: RequestHandler = (req, res, next) => {
    if (!req.is('application/json')) {
      res.status(415).json({
        error: {
          code: 'UNSUPPORTED_MEDIA_TYPE',
          message: 'Send an application/json body.',
        },
      });
      return;
    }
    next();
  };

  const parseBody = [admission, requireJson, json({ limit: '16kb' })];

  router.post('/signup', parseBody, async (req: Request, res: Response) => {
    const result = signupSchema.safeParse(req.body);
    if (!result.success) {
      res.status(400).json({
        error: { code: 'INVALID_INPUT', message: 'Invalid signup details.' },
      });
      return;
    }
    const { email, name, password } = result.data;
    const passwordHash = await hash(password, passwordOptions);
    try {
      const user = await db.user.create({
        data: { emailNormalized: email, name, passwordHash, role: 'fan' },
        select: publicFields,
      });
      res.status(201).json(await authResponse(user));
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        res.status(409).json({
          error: {
            code: 'EMAIL_TAKEN',
            message: 'Email is already registered.',
          },
        });
        return;
      }
      throw error;
    }
  });

  router.post('/login', parseBody, async (req: Request, res: Response) => {
    const result = loginSchema.safeParse(req.body);
    if (!result.success) {
      res.status(400).json({
        error: { code: 'INVALID_INPUT', message: 'Invalid login details.' },
      });
      return;
    }
    const { email, password } = result.data;
    const user = await db.user.findUnique({
      where: { emailNormalized: email },
      select: { ...publicFields, passwordHash: true, enabled: true },
    });
    // Spend comparable password hashing time when the account is absent.
    if (!user) await hash(password, passwordOptions);
    const valid = user && (await verify(user.passwordHash, password));
    if (!user || !valid) {
      res.status(401).json({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Email or password is incorrect.',
        },
      });
      return;
    }
    if (!user.enabled) {
      res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'Account is disabled.' },
      });
      return;
    }
    res.json(await authResponse(user));
  });

  function requireRole(role: 'fan' | 'admin'): RequestHandler {
    return async (req, res, next) => {
      const token = /^Bearer ([^\s]+)$/i.exec(
        req.get('authorization') ?? '',
      )?.[1];
      let subject: string | undefined;
      if (token) {
        try {
          const { payload } = await jwtVerify(token, key, {
            ...jwtClaims,
            algorithms: ['HS256'],
            requiredClaims: ['sub', 'exp'],
          });
          subject = payload.sub;
        } catch (error) {
          if (!(error instanceof errors.JOSEError)) throw error;
        }
      }
      const id = z.uuid().safeParse(subject);
      if (!id.success) {
        res.status(401).json({
          error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' },
        });
        return;
      }
      const user = await db.user.findUnique({
        where: { id: id.data },
        select: { role: true, enabled: true },
      });
      if (!user || !user.enabled || user.role !== role) {
        res
          .status(403)
          .json({ error: { code: 'FORBIDDEN', message: 'Access denied.' } });
        return;
      }
      next();
    };
  }

  return { router, requireRole };
}
