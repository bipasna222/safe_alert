import type { Types } from 'mongoose';
import type { z } from 'zod';
import type { AppContext } from '../../context.js';
import { UserLocationModel } from './userLocation.model.js';
import type { updateLocationBodySchema } from './location.validation.js';

export function createLocationService(ctx: AppContext) {
  return {
    /** Upsert the caller's single position record. */
    async update(userId: Types.ObjectId, input: z.output<typeof updateLocationBodySchema>) {
      await UserLocationModel.findOneAndUpdate(
        { user: userId },
        {
          $set: {
            location: { type: 'Point', coordinates: [input.longitude, input.latitude] },
            capturedAt: ctx.now(),
            ...(input.accuracyMeters === undefined ? {} : { accuracyMeters: input.accuracyMeters }),
          },
          ...(input.accuracyMeters === undefined ? { $unset: { accuracyMeters: 1 } } : {}),
        },
        { upsert: true, runValidators: true },
      );
    },

    /** Stop sharing: the stored position is erased immediately. */
    async withdraw(userId: Types.ObjectId): Promise<void> {
      await UserLocationModel.deleteOne({ user: userId });
    },
  };
}

export type LocationService = ReturnType<typeof createLocationService>;
