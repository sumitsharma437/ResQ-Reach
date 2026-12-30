import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { MarkerClusterGroup } from 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import { Crosshair, Scan } from 'lucide-react';
import type { CommandMapData } from '../../services/governmentApi';

export const layers = {
  pending: ['Unassigned SOS', '!'], assigned: ['Assigned SOS', 'A'], working: ['Active rescue', 'R'],
  available: ['Available team', 'T'], busy: ['Busy team', 'T'], camps: ['Verified camp', '+'],
  shortages: ['Shortage', '+'], area: ['Verified hazard', '△'],
} as const;
export type Layer = keyof typeof layers;
export type Point = { id: string; title: string; layer: Layer; xy: [number, number]; radius?: number; critical?: boolean; stale?: boolean };
export type ViewTarget = { xy: [number, number] };
const latLng = ({ xy: [x, y] }: ViewTarget) => L.latLng(y, x);
const isIncident = (point: Point) => ['pending', 'assigned', 'working'].includes(point.layer);
const icon = (point: Point) => L.divIcon({
  className: `gov-map-marker gov-marker-${point.layer}${point.critical ? ' is-critical' : ''}${point.stale ? ' is-stale' : ''}`,
  html: '<span>' + layers[point.layer][1] + '</span>', iconSize: [26, 26], iconAnchor: [13, 13],
});

export function OperationCanvas({ points, selected, select, region, target, preview, searchArea }: {
  points: Point[]; selected: string; select: (id: string) => void; region: CommandMapData['region'];
  target?: ViewTarget; preview: boolean; searchArea: (bounds: URLSearchParams) => void;
}) {
  const node = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>();
  const cluster = useRef<MarkerClusterGroup>();
  const markers = useRef(new Map<string, { marker: L.Marker; circle?: L.Circle; signature: string }>());
  const handler = useRef(select);
  handler.current = select;
  const [failed, setFailed] = useState(false);
  const fitted = useRef<'region' | 'records' | 'incidents'>();
  const focus = useRef('');
  const fit = (incidents: boolean) => {
    const visible = incidents ? points.filter(isIncident) : points;
    if (visible.length) map.current?.fitBounds(L.latLngBounds(visible.map(latLng)), { padding: [44, 44], maxZoom: 13, animate: false });
    else if (region) map.current?.fitBounds([[region.south, region.west], [region.north, region.east]], { animate: false });
    else map.current?.setView([22, 80], 4, { animate: false });
  };
  useEffect(() => {
    const view = L.map(node.current!, { scrollWheelZoom: !preview, maxZoom: 19, minZoom: 2, zoomControl: false })
      .setView([22, 80], 4);
    L.control.zoom({ position: 'bottomright' }).addTo(view);
    map.current = view;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>', maxZoom: 19,
    }).on('tileerror', () => setFailed(true)).on('tileload', () => setFailed(false)).addTo(view);
    cluster.current = new MarkerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 38, animate: false,
      iconCreateFunction: group => L.divIcon({ className: 'gov-cluster', html: String(group.getChildCount()), iconSize: [36, 36] }),
    }).addTo(view);
    const resize = new ResizeObserver(() => view.invalidateSize({ pan: true, animate: false }));
    resize.observe(node.current!);
    return () => {
      resize.disconnect(); view.remove(); markers.current.clear(); map.current = undefined;
      cluster.current = undefined; fitted.current = undefined; focus.current = '';
    };
  }, [preview]);

  useEffect(() => {
    const view = map.current!;
    const group = cluster.current!;
    const current = markers.current;
    const keys = new Set(points.map(p => p.id));
    for (const [id, old] of current) {
      if (keys.has(id)) continue;
      group.removeLayer(old.marker); old.circle?.remove(); current.delete(id);
    }
    for (const p of points) {
      const signature = JSON.stringify(p);
      const old = current.get(p.id);
      if (old?.signature === signature) continue;
      if (old) { group.removeLayer(old.marker); old.circle?.remove(); }
      const label = document.createElement('span');
      label.textContent = p.title;
      const click = () => handler.current(p.id);
      const marker = L.marker(latLng(p), { icon: icon(p), title: p.title, alt: p.title }).bindTooltip(label).on('click', click);
      group.addLayer(marker);
      const circle = p.radius ? L.circle(latLng(p), { radius: p.radius * 1000, color: '#855619', fillOpacity: 0.12, weight: 2 })
        .on('click', click).addTo(view) : undefined;
      current.set(p.id, { marker, circle, signature });
    }
    const hasIncidents = points.some(isIncident);
    if (hasIncidents && fitted.current !== 'incidents') { fit(true); fitted.current = 'incidents'; }
    else if (!fitted.current && (points.length || region)) { fit(false); fitted.current = points.length ? 'records' : 'region'; }
    const point = points.find(p => p.id === selected);
    if (!point) { focus.current = ''; return; }
    const position = latLng(point);
    if (focus.current !== point.id) {
      focus.current = point.id;
      view.setView(position, Math.max(view.getZoom(), 14), { animate: false });
    }
    // A separate ring stays visible even when several records share a base.
    const ring = L.circleMarker(position, { interactive: false, radius: 23, color: '#134ea8', weight: 3, fillOpacity: 0.12 }).addTo(view);
    return () => { ring.remove(); };
  }, [points, selected, region]);
  useEffect(() => { if (target) map.current?.setView(latLng(target), 13); }, [target]);

  const bounds = () => {
    const box = map.current!.getBounds();
    searchArea(new URLSearchParams({ west: String(Math.max(-180, box.getWest())), east: String(Math.min(180, box.getEast())),
      south: String(Math.max(-90, box.getSouth())), north: String(Math.min(90, box.getNorth())) }));
  };
  return <div className="gov-canvas">
    <div className="gov-map" ref={node} aria-label="Operational records map" />
    <div className="gov-map-tools">
      <button className="gov-button" title="Recenter on visible records" aria-label="Recenter on visible records" onClick={() => fit(false)}><Crosshair /></button>
      <button className="gov-button" title="Fit active incidents" aria-label="Fit active incidents" disabled={!points.some(isIncident)} onClick={() => fit(true)}><Scan /></button>
      {!preview && <button className="gov-button" onClick={bounds}>Search this view</button>}
    </div>
    {failed && <small className="gov-tile-warning">Basemap unavailable · Check coordinates in the queue</small>}
  </div>;
}
