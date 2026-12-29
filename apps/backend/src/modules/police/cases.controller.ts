import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';
import { getValidated } from '../../middleware/validate.js';
import { clientMeta, noStore, sendSuccess, type idParamsSchema } from '../../utils/http.js';
import type { CasesService } from './cases.service.js';
import type {
  assignBodySchema,
  caseNoteBodySchema,
  closeBodySchema,
  declineBodySchema,
  dutyBodySchema,
  fieldStatusBodySchema,
  listCasesQuerySchema,
  listMyAssignmentsQuerySchema,
  listOfficersQuerySchema,
  reassignBodySchema,
  rejectCaseBodySchema,
  resolveBodySchema,
  revealCaseBodySchema,
  triageBodySchema,
} from './cases.validation.js';
import { officersService } from './officers.service.js';
import type { RealtimeHub } from '../realtime/realtime.hub.js';
import { broadcastOfficerDuty, broadcastOfficerLocation } from './officerBroadcast.js';

export function createCasesController(cases: CasesService, realtime?: RealtimeHub) {
  const idOf = (req: Request) => getValidated<typeof idParamsSchema>(req, 'params').id;
  return {
    list: async (req: Request, res: Response): Promise<void> => {
      const page = await cases.list(
        requireAuth(req),
        getValidated<typeof listCasesQuerySchema>(req, 'query'),
      );
      sendSuccess(res, page.items, { meta: page.meta });
    },
    get: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await cases.get(requireAuth(req), idOf(req)));
    },
    startVerification: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await cases.startVerification(requireAuth(req), idOf(req), clientMeta(req)));
    },
    triage: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.triage(
          requireAuth(req),
          idOf(req),
          getValidated<typeof triageBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    assign: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.assign(
          requireAuth(req),
          idOf(req),
          getValidated<typeof assignBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    reassign: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.reassign(
          requireAuth(req),
          idOf(req),
          getValidated<typeof reassignBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    reject: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.reject(
          requireAuth(req),
          idOf(req),
          getValidated<typeof rejectCaseBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    acknowledge: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(res, await cases.acknowledge(requireAuth(req), idOf(req), clientMeta(req)));
    },
    decline: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.decline(
          requireAuth(req),
          idOf(req),
          getValidated<typeof declineBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    fieldStatus: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.fieldStatus(
          requireAuth(req),
          idOf(req),
          getValidated<typeof fieldStatusBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    resolve: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.resolve(
          requireAuth(req),
          idOf(req),
          getValidated<typeof resolveBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    close: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.close(
          requireAuth(req),
          idOf(req),
          getValidated<typeof closeBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    addNote: async (req: Request, res: Response): Promise<void> => {
      sendSuccess(
        res,
        await cases.addNote(
          requireAuth(req),
          idOf(req),
          getValidated<typeof caseNoteBodySchema>(req, 'body'),
        ),
        { status: 201 },
      );
    },
    revealReporter: async (req: Request, res: Response): Promise<void> => {
      noStore(res);
      sendSuccess(
        res,
        await cases.revealReporter(
          requireAuth(req),
          idOf(req),
          getValidated<typeof revealCaseBodySchema>(req, 'body'),
          clientMeta(req),
        ),
      );
    },
    myAssignments: async (req: Request, res: Response): Promise<void> => {
      const page = await cases.myAssignments(
        requireAuth(req),
        getValidated<typeof listMyAssignmentsQuerySchema>(req, 'query'),
      );
      sendSuccess(res, page.items, { meta: page.meta });
    },
    listOfficers: async (req: Request, res: Response): Promise<void> => {
      const page = await officersService.list(
        requireAuth(req),
        getValidated<typeof listOfficersQuerySchema>(req, 'query'),
      );
      sendSuccess(res, page.items, { meta: page.meta });
    },
    getDuty: async (req: Request, res: Response): Promise<void> => {
      noStore(res);
      sendSuccess(res, await officersService.getOwnDuty(requireAuth(req)));
    },
    updateDuty: async (req: Request, res: Response): Promise<void> => {
      const auth = requireAuth(req);
      const body = getValidated<typeof dutyBodySchema>(req, 'body');
      const officer = await officersService.updateOwnDuty(auth, body);
      // Live dashboards: only officers' positions are shared, as in the REST officer list.
      if (realtime && auth.role === 'police_officer') {
        broadcastOfficerDuty(realtime, officer.stationIds, {
          officerId: String(auth.userId),
          dutyStatus: officer.dutyStatus,
        });
        if (body.location && body.dutyStatus === 'on_duty') {
          broadcastOfficerLocation(realtime, officer.stationIds, {
            officerId: String(auth.userId),
            location: {
              type: 'Point',
              coordinates: [body.location.longitude, body.location.latitude],
            },
            ...(body.location.accuracyMeters !== undefined
              ? { accuracyMeters: body.location.accuracyMeters }
              : {}),
            locationAt: new Date().toISOString(),
          });
        }
      }
      sendSuccess(res, officer);
    },
  };
}
