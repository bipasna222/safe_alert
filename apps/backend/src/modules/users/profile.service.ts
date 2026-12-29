import { trusted, type Types } from 'mongoose';
import type { AppContext } from '../../context.js';
import { NotFoundError } from '../../errors/AppError.js';
import { DeviceTokenModel } from '../notifications/deviceToken.model.js';
import { toDeviceDto } from './profile.dto.js';
import { toOwnProfile } from './user.dto.js';
import { UserModel } from './user.model.js';
import type { z } from 'zod';
import type { registerDeviceBodySchema, updateProfileBodySchema } from './profile.validation.js';

const MAX_ACTIVE_DEVICES = 10;

export function createProfileService(ctx: AppContext) {
  return {
    async getOwn(userId: Types.ObjectId) {
      const user = await UserModel.findById(userId);
      if (!user) throw new NotFoundError('Account not found', 'USER_NOT_FOUND');
      return toOwnProfile(user);
    },

    async updateOwn(userId: Types.ObjectId, input: z.output<typeof updateProfileBodySchema>) {
      const user = await UserModel.findById(userId);
      if (!user) throw new NotFoundError('Account not found', 'USER_NOT_FOUND');
      if (input.displayName !== undefined) user.displayName = input.displayName;
      if (input.language !== undefined) user.language = input.language;
      if (input.homeArea !== undefined) user.homeArea = input.homeArea;
      await user.save();
      return toOwnProfile(user);
    },

    /**
     * Registers (or refreshes) this installation's FCM token.
     *
     * A token identifies one physical app install. If another account previously used the
     * same token (shared phone, sign-out/sign-in), that registration is removed first, so
     * the device can only ever receive the CURRENT user's notifications.
     */
    async registerDevice(userId: Types.ObjectId, input: z.output<typeof registerDeviceBodySchema>) {
      await DeviceTokenModel.deleteMany({
        fcmToken: input.fcmToken,
        $or: [
          { user: trusted({ $ne: userId }) },
          { installationId: trusted({ $ne: input.installationId }) },
        ],
      });

      const set: Record<string, unknown> = {
        platform: input.platform,
        fcmToken: input.fcmToken,
        isActive: true,
        lastSeenAt: ctx.now(),
        ...(input.appVersion ? { appVersion: input.appVersion } : {}),
        ...(input.osVersion ? { osVersion: input.osVersion } : {}),
        ...(input.locale ? { locale: input.locale } : {}),
      };
      for (const [key, value] of Object.entries(input.permissions ?? {})) {
        if (value !== undefined) set[`permissions.${key}`] = value;
      }

      const device = await DeviceTokenModel.findOneAndUpdate(
        { user: userId, installationId: input.installationId },
        { $set: set, $unset: { invalidatedAt: 1 } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true },
      );

      // Keep the number of live devices per account bounded (oldest are retired first).
      const live = await DeviceTokenModel.find({ user: userId, isActive: true })
        .sort({ lastSeenAt: -1 })
        .select('_id')
        .lean();
      if (live.length > MAX_ACTIVE_DEVICES) {
        await DeviceTokenModel.updateMany(
          { _id: trusted({ $in: live.slice(MAX_ACTIVE_DEVICES).map((d) => d._id) }) },
          { $set: { isActive: false } },
        );
      }
      return toDeviceDto(device);
    },

    async removeDevice(userId: Types.ObjectId, installationId: string): Promise<void> {
      const result = await DeviceTokenModel.deleteOne({ user: userId, installationId });
      if (result.deletedCount === 0)
        throw new NotFoundError('Device not found', 'DEVICE_NOT_FOUND');
    },

    async listDevices(userId: Types.ObjectId) {
      const devices = await DeviceTokenModel.find({ user: userId }).sort({ lastSeenAt: -1 }).lean();
      return devices.map(toDeviceDto);
    },
  };
}

export type ProfileService = ReturnType<typeof createProfileService>;
