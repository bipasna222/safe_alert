import type { Schema } from 'mongoose';
import { assertTransition, type TransitionMap } from '../../utils/stateMachine.js';

/**
 * Cross-cutting Mongoose plugins.
 */

/**
 * Consistent JSON output: `_id` becomes `id`, `__v` is dropped. Fields marked `select: false`
 * (password hashes, MFA secrets) are never loaded, so they cannot leak through here either.
 */
export function jsonTransformPlugin(schema: Schema): void {
  schema.set('toJSON', {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      delete ret._id;
      return ret;
    },
  });
}

interface StateMachineOptions<S extends string> {
  path: string;
  transitions: TransitionMap<S>;
  entity: string;
}

/**
 * Rejects illegal status changes at the data layer, regardless of which service or script
 * performs the save. The previous status is captured when a document is loaded.
 *
 * Note: this protects `doc.save()`. Bulk updates (`updateOne`, `findOneAndUpdate`) bypass
 * document middleware, so services must change status through documents (or through a
 * conditional update that includes the expected current status).
 */
export function stateMachinePlugin<S extends string>(schema: Schema, options: StateMachineOptions<S>): void {
  schema.post('init', function () {
    this.$locals.previousStatus = this.get(options.path) as S;
  });

  schema.pre('validate', function () {
    if (this.isNew || !this.isModified(options.path)) return;
    const previous = this.$locals.previousStatus as S | undefined;
    if (previous === undefined) return;
    assertTransition(options.transitions, previous, this.get(options.path) as S, options.entity);
  });

  schema.post('save', function () {
    this.$locals.previousStatus = this.get(options.path) as S;
  });
}

const BLOCKED_QUERY_OPERATIONS = [
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'deleteOne',
  'deleteMany',
] as const;

/**
 * Makes a collection append-only at the application layer (audit log, case timeline).
 * Inserts are allowed; updates and deletes through Mongoose are refused.
 *
 * This is a safety net, not the control: the real guarantee is a database user that only has
 * `insert` and `find` privileges on these collections (see docs, deployment chunk).
 */
export function appendOnlyPlugin(schema: Schema, entity: string): void {
  const refuse = () => {
    throw new Error(`${entity} records are append-only and cannot be modified or deleted`);
  };

  for (const operation of BLOCKED_QUERY_OPERATIONS) {
    schema.pre(operation, { document: false, query: true }, refuse);
  }
  schema.pre(['deleteOne', 'updateOne'], { document: true, query: false }, refuse);
  schema.pre('save', function () {
    if (!this.isNew) refuse();
  });
}
