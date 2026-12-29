import L from 'leaflet';
import { Eraser, Flag, MousePointer2, Plus, Undo2 } from 'lucide-react';
import { useEffect, useRef, type Dispatch } from 'react';
import { MapContainer, Marker, Polygon, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { GovReport, Zone } from '../../api/types';
import { NEPAL_CENTER, type LngLat } from '../../lib/geo';
import type { EditorAction, EditorState } from '../../lib/polygonEditor';
import { Button } from '../ui';
import { STATUS_COLOR, ZONE_COLOR, toLeafletPolygons } from './MapView';

const TILE_URL = (import.meta.env.VITE_MAP_TILE_URL as string | undefined) ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = (import.meta.env.VITE_MAP_ATTRIBUTION as string | undefined) ?? '© OpenStreetMap contributors';

const ll = ([lng, lat]: LngLat): [number, number] => [lat, lng];
const vertexIcon = (first: boolean) => L.divIcon({ className: '', html: `<div class="sa-vertex ${first ? 'sa-vertex-first' : ''}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] });
const refIcon = (color: string) => L.divIcon({ className: '', html: `<div class="sa-pin" style="background:${color};width:12px;height:12px;opacity:.8"></div>`, iconSize: [12, 12], iconAnchor: [6, 6] });

function Interactions({ state, dispatch, readOnly }: { state: EditorState; dispatch: Dispatch<EditorAction>; readOnly: boolean }) {
  const map = useMap();
  useEffect(() => {
    map.getContainer().style.cursor = !readOnly && state.drawing !== null ? 'crosshair' : '';
  }, [map, readOnly, state.drawing]);
  useMapEvents({
    click(e) {
      if (!readOnly && state.drawing !== null) dispatch({ type: 'addVertex', point: [e.latlng.lng, e.latlng.lat] });
    },
  });
  return null;
}

/** Frames the loaded shape (or the focus point) once. Never moves the view while someone is drawing. */
function FitToPolygons({ polygons, focus }: { polygons: LngLat[][]; focus?: LngLat | undefined }) {
  const map = useMap();
  const framed = useRef(false);
  const focusKey = focus?.join(',') ?? '';
  useEffect(() => {
    if (framed.current) return;
    const pts = polygons.flat().map(ll);
    if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 });
      framed.current = true;
    } else if (focus && polygons.length === 0) map.setView(ll(focus), 13);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- frame on load / when the focus point arrives, not on every edit
  }, [map, focusKey, polygons.length === 0]);
  return null;
}

export interface ZoneEditorMapProps {
  state: EditorState;
  dispatch: Dispatch<EditorAction>;
  readOnly?: boolean;
  /** Reference only: where citizens reported incidents. Never converted into the polygon. */
  reports?: GovReport[];
  /** Other zones, shown faintly for context. */
  otherZones?: Zone[];
  height?: string;
  /** Where to look when there is no polygon yet (e.g. the report the zone was started from). Only moves the view. */
  focus?: LngLat | undefined;
}

export function ZoneEditorMap({ state, dispatch, readOnly = false, reports = [], otherZones = [], height = '32rem', focus }: ZoneEditorMapProps) {
  return (
    <div style={{ height }} className="overflow-hidden rounded-lg border border-slate-300" data-testid="zone-editor-map">
      <MapContainer center={NEPAL_CENTER} zoom={7} className="h-full w-full" doubleClickZoom={false}>
        <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
        <Interactions state={state} dispatch={dispatch} readOnly={readOnly} />
        <FitToPolygons polygons={state.polygons} focus={focus} />
        {otherZones.map((z) => (z.geometry ? toLeafletPolygons(z.geometry).map((p, i) => <Polygon key={`${z.id}-${i}`} positions={p} interactive={false} pathOptions={{ color: ZONE_COLOR[z.effectiveStatus] ?? '#64748b', weight: 1, fillOpacity: 0.05, dashArray: '4 4' }} />) : null))}
        {reports.map((r) => <Marker key={r.id} position={[r.incidentLocation.coordinates[1], r.incidentLocation.coordinates[0]]} icon={refIcon(STATUS_COLOR[r.status] ?? '#64748b')} interactive={false} />)}
        {state.polygons.map((ring, p) =>
          ring.length >= 3 && state.drawing !== p ? (
            <Polygon key={`poly-${p}`} positions={ring.map(ll)} pathOptions={{ color: '#c8102e', weight: 2, fillOpacity: 0.22 }} interactive={false} />
          ) : ring.length >= 2 ? (
            <Polyline key={`line-${p}`} positions={ring.map(ll)} pathOptions={{ color: '#c8102e', weight: 2, dashArray: '6 4' }} interactive={false} />
          ) : null,
        )}
        {!readOnly &&
          state.polygons.flatMap((ring, p) =>
            ring.map((point, index) => (
              <Marker
                key={`v-${p}-${index}`}
                position={ll(point)}
                icon={vertexIcon(index === 0)}
                draggable
                eventHandlers={{
                  dragend: (e) => {
                    const { lat, lng } = (e.target as L.Marker).getLatLng();
                    dispatch({ type: 'moveVertex', polygon: p, index, point: [lng, lat] });
                  },
                  click: () => {
                    // Clicking the first point of the polygon being drawn closes it.
                    if (state.drawing === p && index === 0 && ring.length >= 3) dispatch({ type: 'finish' });
                  },
                  contextmenu: () => dispatch({ type: 'removeVertex', polygon: p, index }),
                }}
              />
            )),
          )}
      </MapContainer>
    </div>
  );
}

export function ZoneEditorToolbar({ state, dispatch }: { state: EditorState; dispatch: Dispatch<EditorAction> }) {
  const drawing = state.drawing !== null;
  const drawingRing = drawing ? (state.polygons[state.drawing as number] ?? []) : [];
  return (
    <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Zone drawing tools">
      {drawing ? (
        <Button variant="primary" size="sm" disabled={drawingRing.length < 3} onClick={() => dispatch({ type: 'finish' })}><Flag className="size-4" /> Finish polygon ({drawingRing.length} points)</Button>
      ) : (
        <Button variant="primary" size="sm" onClick={() => dispatch({ type: 'startPolygon' })}><Plus className="size-4" /> {state.polygons.length === 0 ? 'Draw area' : 'Add another polygon'}</Button>
      )}
      <Button size="sm" disabled={state.history.length === 0} onClick={() => dispatch({ type: 'undo' })}><Undo2 className="size-4" /> Undo</Button>
      <Button size="sm" disabled={state.polygons.length === 0} onClick={() => dispatch({ type: 'clear' })}><Eraser className="size-4" /> Clear</Button>
      <p className="flex items-center gap-1 text-xs text-slate-600">
        <MousePointer2 className="size-3.5" aria-hidden />
        {drawing ? 'Click the map to add points; click the first (filled) point to close the shape.' : 'Drag points to reshape · right-click a point to remove it.'}
      </p>
    </div>
  );
}
