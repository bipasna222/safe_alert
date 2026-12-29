import { z } from 'zod';
import { ownProfileSchema } from '../users/user.dto.js';

export const tokenPairSchema = z
  .object({
    accessToken: z.string().meta({ description: 'JWT, 15 minutes' }),
    refreshToken: z
      .string()
      .optional()
      .meta({
        description:
          'Opaque, single-use; store the newest one. Absent when the HttpOnly-cookie transport is used.',
      }),
    tokenType: z.literal('Bearer'),
    expiresIn: z
      .number()
      .int()
      .meta({ description: 'Seconds until the access token expires', example: 900 }),
  })
  .meta({ id: 'TokenPair' });

export const authResultSchema = z
  .object({ user: ownProfileSchema, tokens: tokenPairSchema })
  .meta({ id: 'AuthResult' });

export const messageSchema = z.object({ message: z.string() }).meta({ id: 'Message' });
