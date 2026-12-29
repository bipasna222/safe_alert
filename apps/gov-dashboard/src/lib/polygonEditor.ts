import type { LngLat } from './geo';

/**
 * State machine for drawing/editing hazard-zone polygons. Pure, so every interaction is unit
 * tested without a browser. A person adds points one by one; nothing here can create a shape
 * from anything but those deliberate actions.
 *
 *   idle ──startPolygon──▶ drawing(active polygon) ──finish──▶ idle
 */
export interface EditorState {
  polygons: LngLat[][];
  /** Index of the polygon currently being drawn, or null. */
  drawing: number | null;
  history: LngLat[][][];
}

export type EditorAction =
  | { type: 'load'; polygons: LngLat[][] }
  | { type: 'startPolygon' }
  | { type: 'addVertex'; point: LngLat }
  | { type: 'finish' }
  | { type: 'moveVertex'; polygon: number; index: number; point: LngLat }
  | { type: 'removeVertex'; polygon: number; index: number }
  | { type: 'removePolygon'; polygon: number }
  | { type: 'undo' }
  | { type: 'clear' };

export const initialEditorState = (polygons: LngLat[][] = []): EditorState => ({ polygons, drawing: null, history: [] });
const MIN = 3;

const snapshot = (state: EditorState, next: Partial<EditorState>): EditorState => ({ ...state, ...next, history: [...state.history.slice(-49), state.polygons] });

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'load':
      return initialEditorState(action.polygons);
    case 'startPolygon':
      // An unfinished polygon with fewer than 3 points is discarded rather than left dangling.
      return snapshot(state, { polygons: [...state.polygons.filter((p, i) => i !== state.drawing || p.length >= MIN), []], drawing: state.polygons.filter((p, i) => i !== state.drawing || p.length >= MIN).length });
    case 'addVertex': {
      if (state.drawing === null) return state;
      const polygons = state.polygons.map((ring, i) => (i === state.drawing ? [...ring, action.point] : ring));
      return snapshot(state, { polygons });
    }
    case 'finish': {
      if (state.drawing === null) return state;
      const ring = state.polygons[state.drawing] ?? [];
      if (ring.length < MIN) return state; // cannot finish a polygon with fewer than 3 points
      return { ...state, drawing: null };
    }
    case 'moveVertex': {
      const ring = state.polygons[action.polygon];
      if (!ring || action.index < 0 || action.index >= ring.length) return state;
      return snapshot(state, { polygons: state.polygons.map((r, i) => (i === action.polygon ? r.map((v, j) => (j === action.index ? action.point : v)) : r)) });
    }
    case 'removeVertex': {
      const ring = state.polygons[action.polygon];
      if (!ring || action.index < 0 || action.index >= ring.length) return state;
      const isDrawing = state.drawing === action.polygon;
      if (ring.length <= MIN && !isDrawing) return state; // a finished polygon keeps at least 3 points
      return snapshot(state, { polygons: state.polygons.map((r, i) => (i === action.polygon ? r.filter((_, j) => j !== action.index) : r)) });
    }
    case 'removePolygon': {
      if (action.polygon < 0 || action.polygon >= state.polygons.length) return state;
      const drawing = state.drawing === null ? null : state.drawing === action.polygon ? null : state.drawing > action.polygon ? state.drawing - 1 : state.drawing;
      return snapshot(state, { polygons: state.polygons.filter((_, i) => i !== action.polygon), drawing });
    }
    case 'undo': {
      const previous = state.history[state.history.length - 1];
      if (!previous) return state;
      const drawing = state.drawing !== null && state.drawing < previous.length ? state.drawing : null;
      return { polygons: previous, drawing, history: state.history.slice(0, -1) };
    }
    case 'clear':
      return state.polygons.length === 0 ? state : snapshot(state, { polygons: [], drawing: null });
  }
}
