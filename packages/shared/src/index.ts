import { z } from 'zod';

const credentials = {
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(8).max(128),
};

export const loginSchema = z.strictObject(credentials);
export const signupSchema = z.strictObject({
  ...credentials,
  name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .refine((name) => !name.includes('\0')),
});

export const authResponseSchema = z.object({
  token: z.string(),
  user: z.object({
    id: z.uuid(),
    email: z.email(),
    name: z.string(),
    role: z.enum(['fan', 'admin']),
  }),
});

export type AuthResponse = z.infer<typeof authResponseSchema>;
export type HealthResponse = { status: 'ok' };
