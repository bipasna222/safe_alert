import L from 'leaflet';
import { useEffect, useMemo } from 'react';
import { MapContainer, Marker, Polygon, Popup, TileLayer, useMap } from 'react-leaflet';
import { Link } from 'react-router-dom';
import type { GovReport, PolygonGeometry, Zone } from '../../api/types';
import { NEPAL_CENTER } from '../../lib/geo';
import { formatDateTime, titleCase } from '../../lib/format';
import { Badge, statusTone } from '../ui';

const TILE_URL = (import.meta.env.VITE_MAP_TILE_URL as string | undefined) ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = (import.meta.env.VITE_MAP_ATTRIBUTION as string | undefined) ?? '© OpenStreetMap contributors';

export const STATUS_COLOR: Record<string, string> = { submitted: '#2563eb', under_review: '#d97706', needs_info: '#d97706', verified: '#059669', resolved: '#64748b', rejected: '#94a3b8', duplicate: '#94a3b8', cancelled: '#94a3b8', forwarded: '#94a3b8' };
export const ZONE_COLOR: Record<string, string> = { draft: '#64748b', pending_approval: '#d97706', approved: '#c8102e', expired: '#94a3b8', lifted: '#94a3b8', superseded: '#94a3b8' };

const pin = (color: string) => L.divIcon({ className: '', html: `<div class="sa-pin" style="background:${color}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });

/** GeoJSON [lng,lat] rings → Leaflet [lat,lng] rings. */
export function toLeafletPolygons(geometry: PolygonGeometry): [number, number][][][] {
  const polys = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) as [number, number][][][];
  return polys.map((rings) => rings.map((ring) => ring.map(([lng, lat]) => [lat, lng] as [number, number])));
}

function FitBounds({ points, fitKey }: { points: [number, number][]; fitKey: string }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 14 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the data set changes, not on every render
  }, [fitKey, map]);
  return null;
}

export interface MapViewProps {
  reports?: GovReport[];
  zones?: Zone[];
  height?: string;
  /** Highlight one report (the detail page). */
  focusReportId?: string;
}

/** Read-only map: report points (where citizens SAID an incident is) and official zone polygons. */
export function MapView({ reports = [], zones = [], height = '28rem', focusReportId }: MapViewProps) {
  const points = useMemo(() => {
    const pts: [number, number][] = reports.map((r) => [r.incidentLocation.coordinates[1], r.incidentLocation.coordinates[0]]);
    for (const z of zones) if (z.geometry) for (const poly of toLeafletPolygons(z.geometry)) for (const ring of poly) pts.push(...ring);
    return pts;
  }, [reports, zones]);
  return (
    <div style={{ height }} className="overflow-hidden rounded-lg border border-slate-300" data-testid="map">
      <MapContainer center={NEPAL_CENTER} zoom={7} className="h-full w-full" scrollWheelZoom>
        <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
        <FitBounds points={points} fitKey={`${reports.length}:${zones.map((z) => z.id).join(',')}:${focusReportId ?? ''}`} />
        {zones.map((zone) =>
          zone.geometry
            ? toLeafletPolygons(zone.geometry).map((positions, i) => (
                <Polygon key={`${zone.id}-${i}`} positions={positions} pathOptions={{ color: ZONE_COLOR[zone.effectiveStatus] ?? '#64748b', weight: 2, fillOpacity: zone.effectiveStatus === 'approved' ? 0.25 : 0.12, dashArray: zone.effectiveStatus === 'approved' ? undefined : '6 4' }}>
                  <Popup>
                    <div className="space-y-1 text-sm">
                      <p className="font-semibold">{zone.title}</p>
                      <Badge tone={statusTone(zone.effectiveStatus)}>{titleCase(zone.effectiveStatus)}</Badge>
                      <p><Link className="text-navy-700 underline" to={`/zones/${zone.id}`}>Open zone</Link></p>
                    </div>
                  </Popup>
                </Polygon>
              ))
            : null,
        )}
        {reports.map((report) => (
          <Marker key={report.id} position={[report.incidentLocation.coordinates[1], report.incidentLocation.coordinates[0]]} icon={pin(STATUS_COLOR[report.status] ?? '#64748b')} opacity={focusReportId && focusReportId !== report.id ? 0.55 : 1}>
            <Popup>
              <div className="space-y-1 text-sm">
                <p className="font-semibold">{titleCase(report.category)}</p>
                <Badge tone={statusTone(report.status)}>{titleCase(report.status)}</Badge>
                <p className="text-slate-600">{formatDateTime(report.createdAt)}</p>
                <p className="line-clamp-3">{report.description}</p>
                <p className="text-xs text-slate-500">Reported point only — not an affected area.</p>
                <p><Link className="text-navy-700 underline" to={`/reports/${report.id}`}>Open report</Link></p>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
