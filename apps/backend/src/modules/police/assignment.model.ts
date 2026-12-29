import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { jsonTransformPlugin, stateMachinePlugin } from '../common/plugins.js';
import type { TransitionMap } from '../../utils/stateMachine.js';

/**
 * Assignment of an officer to a case.
 *
 * Kept as its own collection (not an array on the case) so the *history* of who was assigned,
 * who declined and who was replaced survives reassignment, and so "my active assignments" is
 * a single indexed query for an officer.
 *
 * Two partial unique indexes enforce the business rules in the database itself, which is the
 * only place that is safe against two dispatchers acting at the same moment:
 *   1. at most ONE active primary officer per case;
 *   2. an officer cannot be actively assigned to the same case twice.
 */

export const ASSIGNMENT_ROLES = ['primary', 'support'] as const;
export const ASSIGNMENT_STATUSES = [
  'assigned',
  'acknowledged',
  'declined',
  'completed',
  'reassigned',
  'cancelled',
] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const ACTIVE_ASSIGNMENT_STATUSES: readonly AssignmentStatus[] = ['assigned', 'acknowledged'];

export const ASSIGNMENT_TRANSITIONS: TransitionMap<AssignmentStatus> = {
  assigned: ['acknowledged', 'declined', 'reassigned', 'cancelled'],
  acknowledged: ['completed', 'reassigned', 'cancelled'],
  declined: [],
  completed: [],
  reassigned: [],
  cancelled: [],
};

export interface IAssignment {
  case: Types.ObjectId;
  /** The officer's User id (what JWTs carry), not the profile id. */
  officer: Types.ObjectId;
  station: Types.ObjectId;
  role: (typeof ASSIGNMENT_ROLES)[number];
  status: AssignmentStatus;
  /** Derived from `status`; exists so the partial unique indexes can target active rows. */
  isActive: boolean;
  assignedBy: Types.ObjectId;
  assignedAt: Date;
  acknowledgedAt?: Date;
  declinedReason?: string;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type AssignmentDocument = HydratedDocument<IAssignment>;

const assignmentSchema = new Schema<IAssignment>(
  {
    case: { type: Schema.Types.ObjectId, ref: 'PoliceCase', required: true },
    officer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    station: { type: Schema.Types.ObjectId, ref: 'PoliceStation', required: true },
    role: { type: String, enum: ASSIGNMENT_ROLES, default: 'primary' },
    status: { type: String, enum: ASSIGNMENT_STATUSES, default: 'assigned' },
    isActive: { type: Boolean, default: true },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    assignedAt: { type: Date, default: Date.now },
    acknowledgedAt: Date,
    declinedReason: {
      type: String,
      trim: true,
      maxlength: 300,
      required: [
        function (this: IAssignment) {
          return this.status === 'declined';
        },
        'a reason is required when declining an assignment',
      ],
    },
    completedAt: Date,
  },
  { timestamps: true },
);

// Registered first so an illegal status jump is reported as INVALID_TRANSITION before any
// field-level requirement of the target status.
stateMachinePlugin(assignmentSchema, {
  path: 'status',
  transitions: ASSIGNMENT_TRANSITIONS,
  entity: 'Assignment',
});

assignmentSchema.index(
  { case: 1, role: 1 },
  { unique: true, partialFilterExpression: { role: 'primary', isActive: true } },
);
assignmentSchema.index(
  { case: 1, officer: 1 },
  { unique: true, partialFilterExpression: { isActive: true } },
);
assignmentSchema.index({ officer: 1, isActive: 1, assignedAt: -1 }); // "my active assignments"
assignmentSchema.index({ case: 1, assignedAt: -1 }); // assignment history of a case

assignmentSchema.pre('validate', function () {
  this.isActive = ACTIVE_ASSIGNMENT_STATUSES.includes(this.status);
  if (this.status === 'acknowledged' && !this.acknowledgedAt) this.acknowledgedAt = new Date();
  if (this.status === 'completed' && !this.completedAt) this.completedAt = new Date();
});

jsonTransformPlugin(assignmentSchema);

export const AssignmentModel = model<IAssignment>('Assignment', assignmentSchema);
