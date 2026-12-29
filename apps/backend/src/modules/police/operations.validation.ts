import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { objectIdString } from '../../utils/validation.js';

export const policeStatsQuerySchema = z
  .object({ stationId: objectIdString.optional().meta({ description: 'Narrow to one of your stations' }) })
  .strict();

export const listOfficerAssignmentsQuerySchema = paginationQuerySchema(['assignedAt'] as const, {
  sortBy: 'assignedAt',
  order: 'desc',
}).strict();
