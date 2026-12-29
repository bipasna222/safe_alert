import type { Request, Response } from 'express';
import type { RouteSpec } from '../../openapi/registry.js';
import { okBody } from '../../openapi/schemas.js';
import { messageSchema } from '../auth/auth.dto.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/http.js';
import type { LocationService } from './location.service.js';
import { updateLocationBodySchema } from './location.validation.js';

export function locationRoutes(location: LocationService): RouteSpec[] {
  const update = async (req: Request, res: Response): Promise<void> => {
    await location.update(
      requireAuth(req).userId,
      getValidated<typeof updateLocationBodySchema>(req, 'body'),
    );
    sendSuccess(res, { message: 'Location updated' });
  };
  const withdraw = async (req: Request, res: Response): Promise<void> => {
    await location.withdraw(requireAuth(req).userId);
    sendSuccess(res, { message: 'Location erased' });
  };
  return [
    {
      method: 'put',
      path: '/me/location',
      operationId: 'updateMyLocation',
      summary: 'Share my current position (for danger-zone alerts)',
      description:
        'Optional and consent-based. The server keeps ONE position per user, replaced on every call, erased after 24 hours and never returned by any API. It is used only to decide whether you are inside an approved danger zone when an alert is issued. Call it when the app opens and when you move significantly; stop calling it (or use DELETE) to withdraw.',
      tags: ['Profile'],
      access: { type: 'permission', permission: 'location:update_own' },
      request: {
        body: updateLocationBodySchema,
        bodyExamples: {
          here: {
            summary: 'Current position',
            value: { longitude: 85.324, latitude: 27.7172, accuracyMeters: 25 },
          },
        },
      },
      responses: {
        200: {
          description: 'Stored',
          schema: messageSchema,
          example: okBody({ message: 'Location updated' }),
        },
      },
      handler: update,
    },
    {
      method: 'delete',
      path: '/me/location',
      operationId: 'withdrawMyLocation',
      summary: 'Stop sharing and erase my stored position',
      tags: ['Profile'],
      access: { type: 'permission', permission: 'location:update_own' },
      responses: {
        200: {
          description: 'Erased',
          schema: messageSchema,
          example: okBody({ message: 'Location erased' }),
        },
      },
      handler: withdraw,
    },
  ];
}
