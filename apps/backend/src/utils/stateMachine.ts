import { ConflictError } from '../errors/AppError.js';

/**
 * Minimal finite-state-machine helpers. Each entity declares a `Record<State, State[]>` of
 * allowed transitions (taken from the workflow diagrams in ARCHITECTURE.md §6).
 */

export type TransitionMap<S extends string> = Record<S, readonly S[]>;

export function canTransition<S extends string>(map: TransitionMap<S>, from: S, to: S): boolean {
  return from === to || (map[from] ?? []).includes(to);
}

export function assertTransition<S extends string>(
  map: TransitionMap<S>,
  from: S,
  to: S,
  entity: string,
): void {
  if (!canTransition(map, from, to)) {
    throw new ConflictError(
      `${entity} cannot move from "${from}" to "${to}"`,
      'INVALID_TRANSITION',
      {
        from,
        to,
        allowed: [...(map[from] ?? [])],
      },
    );
  }
}

/**
 * Actions that change a status must actually change it. Assigning the value a document
 * already has is a silent no-op in Mongoose (no state-machine check runs), so without this
 * guard a repeated or racing action would succeed a second time: overwrite who did it,
 * write a second audit entry and notify the citizen again.
 */
export function assertStatusChanges<S extends string>(current: S, target: S, entity: string): void {
  if (current === target) {
    throw new ConflictError(`${entity} is already ${target}`, 'ALREADY_IN_STATE', {
      status: current,
    });
  }
}
