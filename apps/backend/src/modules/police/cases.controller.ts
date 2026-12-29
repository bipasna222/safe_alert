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

export function createCasesController(cases: CasesService) {
  const idOf = (req: Request) => getValidated<typeof idParamsSchema>(req, 'params').id;
  return {
    async list(req: Request, res: Response): Promise<void> {
      const page = await cases.list(requireAuth(req), getValidated<typeof listCasesQuerySchema>(req, 'query'));
      sendSuccess(res, page.items, { meta: page.meta });
    },
    async get(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.get(requireAuth(req), idOf(req)));
    },
    async triage(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.triage(requireAuth(req), idOf(req), getValidated<typeof triageBodySchema>(req, 'body'), clientMeta(req)));
    },
    async assign(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.assign(requireAuth(req), idOf(req), getValidated<typeof assignBodySchema>(req, 'body'), clientMeta(req)));
    },
    async reassign(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.reassign(requireAuth(req), idOf(req), getValidated<typeof reassignBodySchema>(req, 'body'), clientMeta(req)));
    },
    async reject(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.reject(requireAuth(req), idOf(req), getValidated<typeof rejectCaseBodySchema>(req, 'body'), clientMeta(req)));
    },
    async acknowledge(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.acknowledge(requireAuth(req), idOf(req)));
    },
    async decline(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.decline(requireAuth(req), idOf(req), getValidated<typeof declineBodySchema>(req, 'body'), clientMeta(req)));
    },
    async fieldStatus(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.fieldStatus(requireAuth(req), idOf(req), getValidated<typeof fieldStatusBodySchema>(req, 'body')));
    },
    async resolve(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.resolve(requireAuth(req), idOf(req), getValidated<typeof resolveBodySchema>(req, 'body')));
    },
    async close(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.close(requireAuth(req), idOf(req), getValidated<typeof closeBodySchema>(req, 'body'), clientMeta(req)));
    },
    async addNote(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await cases.addNote(requireAuth(req), idOf(req), getValidated<typeof caseNoteBodySchema>(req, 'body')), { status: 201 });
    },
    async revealReporter(req: Request, res: Response): Promise<void> {
      noStore(res);
      sendSuccess(res, await cases.revealReporter(requireAuth(req), idOf(req), getValidated<typeof revealCaseBodySchema>(req, 'body'), clientMeta(req)));
    },
    async myAssignments(req: Request, res: Response): Promise<void> {
      const page = await cases.myAssignments(requireAuth(req), getValidated<typeof listMyAssignmentsQuerySchema>(req, 'query'));
      sendSuccess(res, page.items, { meta: page.meta });
    },
    async listOfficers(req: Request, res: Response): Promise<void> {
      const page = await officersService.list(requireAuth(req), getValidated<typeof listOfficersQuerySchema>(req, 'query'));
      sendSuccess(res, page.items, { meta: page.meta });
    },
    async updateDuty(req: Request, res: Response): Promise<void> {
      sendSuccess(res, await officersService.updateOwnDuty(requireAuth(req), getValidated<typeof dutyBodySchema>(req, 'body')));
    },
  };
}
