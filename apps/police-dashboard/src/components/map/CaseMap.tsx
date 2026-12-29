import L from 'leaflet';
import { useEffect } from 'react';
import { Circle, MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import type { GeoPoint } from '../../api/types';
import { NEPAL_CENTER } from '../../lib/geo';

const TILE_URL = (import.meta.env.VITE_MAP_TILE_URL as string | undefined) ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = (import.meta.env.VITE_MAP_ATTRIBUTION as string | undefined) ?? '© OpenStreetMap contributors';

const incidentIcon = L.divIcon({ className: '', html: '<div class="sa-incident" aria-label="Incident"></div>', iconSize: [22, 22], iconAnchor: [11, 11] });
const officerIcon = (label: string, stale: boolean) =>
  L.divIcon({ className: '', html: `<div class="sa-officer ${stale ? 'sa-officer-stale' : ''}">${label.replace(/[^A-Za-z0-9-]/g, '').slice(0, 4)}</div>`, iconSize: [34, 22], iconAnchor: [17, 11] });

export interface MapOfficer { id: string; label: string; name: string; position: [number, number]; stale: boolean; detail?: string }
export interface MapRoute { id: string; path: [number, number][]; source: 'road' | 'estimate' }

const ll = (p: GeoPoint): [number, number] => [p.coordinates[1], p.coordinates[0]];

/** Frames incident + officers once, and again only when the set of officers changes — never on each position update. */
function Frame({ incident, officers }: { incident: [number, number]; officers: MapOfficer[] }) {
  const map = useMap();
  const key = officers.map((o) => o.id).join(',');
  useEffect(() => {
    const pts = [incident, ...officers.map((o) => o.position)];
    if (pts.length === 1) map.setView(incident, 15);
    else map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reframe on a new officer set only
  }, [map, key, incident[0], incident[1]]);
  return null;
}

export function CaseMap({ incident, accuracyMeters, officers = [], routes = [], height = '22rem' }: { incident: GeoPoint; accuracyMeters?: number | undefined; officers?: MapOfficer[]; routes?: MapRoute[]; height?: string }) {
  const point = ll(incident);
  return (
    <div style={{ height }} className="overflow-hidden rounded-lg border border-slate-300" data-testid="case-map">
      <MapContainer center={NEPAL_CENTER} zoom={7} className="h-full w-full" scrollWheelZoom>
        <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
        <Frame incident={point} officers={officers} />
        {accuracyMeters !== undefined && accuracyMeters > 0 && <Circle center={point} radius={accuracyMeters} pathOptions={{ color: '#c8102e', weight: 1, fillOpacity: 0.08 }} />}
        {routes.map((r) => <Polyline key={r.id} positions={r.path} pathOptions={{ color: '#1b3a66', weight: 4, opacity: 0.75, dashArray: r.source === 'estimate' ? '8 8' : undefined }} />)}
        <Marker position={point} icon={incidentIcon}><Popup>Reported incident location{accuracyMeters ? ` (±${Math.round(accuracyMeters)} m)` : ''}</Popup></Marker>
        {officers.map((o) => (
          <Marker key={o.id} position={o.position} icon={officerIcon(o.label, o.stale)}>
            <Popup><strong>{o.name}</strong>{o.detail && <><br />{o.detail}</>}</Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
