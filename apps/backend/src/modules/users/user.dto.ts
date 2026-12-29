import { z } from 'zod';
import { isoDate, objectId } from '../../openapi/schemas.js';
import { PERMISSIONS, ROLE_PERMISSIONS } from '../auth/permissions.js';
import { LANGUAGES, USER_ROLES } from './user.constants.js';
import type { IUser } from './user.model.js';
import type { Types } from 'mongoose';

/** What a user may see about THEMSELVES. Never used for other people's accounts. */
export const ownProfileSchema = z
  .object({
    id: objectId,
    role: z.enum(USER_ROLES),
    displayName: z.string().meta({ example: 'Sita Gurung' }),
    phone: z.string().optional().meta({ example: '+9779841234567' }),
    email: z.string().optional().meta({ example: 'sita@example.np' }),
    phoneVerified: z.boolean(),
    pseudonym: z.string().optional().meta({
      description: 'The anonymous handle staff see instead of your identity',
      example: 'Citizen-9F3A1C0B27',
    }),
    language: z.enum(LANGUAGES),
    homeArea: z
      .object({ districtCode: z.string().optional(), municipalityCode: z.string().optional() })
      .optional(),
    mustChangePassword: z.boolean(),
    permissions: z
      .array(z.enum(PERMISSIONS))
      .meta({
        description:
          'What this role may do; use it to show or hide UI. The server enforces it regardless.',
      }),
    createdAt: isoDate,
  })
  .meta({ id: 'OwnProfile' });

type ProfileSource = Pick<
  IUser,
  | 'role'
  | 'displayName'
  | 'phone'
  | 'email'
  | 'pseudonym'
  | 'language'
  | 'homeArea'
  | 'mustChangePassword'
  | 'createdAt'
  | 'phoneVerifiedAt'
> & { _id: Types.ObjectId };

export function toOwnProfile(user: ProfileSource): z.output<typeof ownProfileSchema> {
  const homeArea =
    user.homeArea?.districtCode || user.homeArea?.municipalityCode ? user.homeArea : undefined;
  return {
    id: String(user._id),
    role: user.role,
    displayName: user.displayName,
    ...(user.phone ? { phone: user.phone } : {}),
    ...(user.email ? { email: user.email } : {}),
    phoneVerified: Boolean(user.phoneVerifiedAt),
    ...(user.pseudonym ? { pseudonym: user.pseudonym } : {}),
    language: user.language,
    ...(homeArea
      ? {
          homeArea: {
            ...(homeArea.districtCode ? { districtCode: homeArea.districtCode } : {}),
            ...(homeArea.municipalityCode ? { municipalityCode: homeArea.municipalityCode } : {}),
          },
        }
      : {}),
    mustChangePassword: user.mustChangePassword,
    permissions: [...ROLE_PERMISSIONS[user.role]],
    createdAt: user.createdAt.toISOString(),
  };
}
