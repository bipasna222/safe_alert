import { z } from 'zod';
import { checkPointCoordinates } from '../../utils/geo.js';

export const updateLocationBodySchema = z
  .object({
    longitude: z.number().meta({ example: 85.324 }),
    latitude: z.number().meta({ example: 27.7172 }),
    accuracyMeters: z.number().min(0).max(100_000).optional().meta({ example: 25 }),
  })
  .strict()
  .superRefine((value, ctx) => {
    const problem = checkPointCoordinates([value.longitude, value.latitude]);
    if (problem) ctx.addIssue({ code: 'custom', path: ['longitude'], message: problem });
  });
