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
