import React, { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import L, { CircleMarker, Map as LeafletMap } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AlertTriangle, Clock3, MapPin, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import { Button } from './ui/button';
import {
  EmergencyRequestView,
  EmergencyStatus,
  type Responder,
  acknowledgeEmergencyRequest,
  assignEmergencyResponder,
  emergencyStatusLabels,
  getAdminEmergencyRequests,
  getVerifiedResponders,
  rejectEmergencyRequest,
  resolutionOutcomes,
} from '../services/emergencyRequestApi';
import { useLiveData } from '../services/useLiveData';

const assignableStatuses = new Set<EmergencyStatus>(['submitted', 'acknowledged', 'assigned', 'rejected']);
const rejectableStatuses = new Set<EmergencyStatus>(['submitted', 'acknowledged', 'assigned', 'accepted']);
const events = ['emergency_request_new', 'emergency_request_update'];

const markerColor = (request: EmergencyRequestView) => {
  if (request.status === 'resolved') return '#15803d';
  if (request.urgency === 'critical') return '#b42318';
  if (request.urgency === 'high') return '#c2410c';
  return '#1d4ed8';
};

export const EmergencyRequestsAdminPanel: React.FC = () => {
  const [filterError, setFilterError] = useState('');
  const [filters, setFilters] = useState(new URLSearchParams());
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [urgency, setUrgency] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [radiusKm, setRadiusKm] = useState('10');
  const [responderOptions, setResponderOptions] = useState<Record<string, Responder[]>>({});
  const [selectedResponders, setSelectedResponders] = useState<Record<string, string>>({});
  const [busyRequestId, setBusyRequestId] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markersRef = useRef<CircleMarker[]>([]);

  const load = useCallback(async () => {
    const query = new URLSearchParams(filters);
    query.set('page', String(page));
    return { ...await getAdminEmergencyRequests(query), lastUpdated: new Date().toISOString() };
  }, [filters, page]);
  const { data: { data: requests, pagination, lastUpdated }, loading, error, refresh: refreshRequests } = useLiveData(load, events, {
    data: [], pagination: undefined, lastUpdated: '',
  });

  useEffect(() => {
    if (!mapElementRef.current || mapRef.current) return undefined;
    const map = L.map(mapElementRef.current).setView([20, 0], 2);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = [];
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    requestAnimationFrame(() => map.invalidateSize());
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = requests.map((request) => {
      const [lng, lat] = request.location.coordinates;
      const marker = L.circleMarker([lat, lng], {
        radius: request.urgency === 'critical' ? 9 : 7,
        color: '#fff',
        weight: 2,
        fillColor: markerColor(request),
        fillOpacity: 0.9,
      }).bindPopup(`${request.requestId} · ${request.category} · ${request.status}`).addTo(map);
      return marker;
    });
    if (markersRef.current.length === 1) map.setView(markersRef.current[0].getLatLng(), 12);
    else if (markersRef.current.length > 1) {
      map.fitBounds(L.featureGroup(markersRef.current).getBounds().pad(0.15), { maxZoom: 13 });
    }
  }, [requests]);

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (Boolean(latitude) !== Boolean(longitude)) {
      setFilterError('Enter both latitude and longitude to filter by distance.');
      return;
    }
    if (latitude || longitude) {
      const lat = Number(latitude);
      const lng = Number(longitude);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        setFilterError('Enter valid coordinates before applying the distance filter.');
        return;
      }
    }
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (category) query.set('category', category);
    if (urgency) query.set('urgency', urgency);
    if (latitude && longitude) {
      query.set('latitude', latitude);
      query.set('longitude', longitude);
      query.set('radiusKm', radiusKm);
    }
    setFilterError('');
    setActionMessage('');
    setPage(1);
    setFilters(query);
  };

  const prepareAssignment = async (request: EmergencyRequestView) => {
    setActionError('');
    setActionMessage('');
    try {
      const options = await getVerifiedResponders(request.category);
      if (options.length) setResponderOptions((current) => ({ ...current, [request.requestId]: options }));
      if (options.length === 0) setActionError(`No verified responder with the required qualification is available for ${request.category}.`);
    } catch (loadError) {
      setActionError(loadError instanceof Error ? loadError.message : 'Verified responders could not be loaded.');
    }
  };

  const runAction = async (requestId: string, action: 'acknowledge' | 'reject' | 'assign') => {
    setBusyRequestId(requestId);
    setActionError('');
    setActionMessage('');
    try {
      if (action === 'acknowledge') {
        await acknowledgeEmergencyRequest(requestId);
        setActionMessage(`Request ${requestId} acknowledged.`);
      } else if (action === 'reject') {
        await rejectEmergencyRequest(requestId);
        setActionMessage(`Request ${requestId} rejected.`);
      } else {
        const responderId = selectedResponders[requestId];
        if (!responderId) throw new Error('Choose a verified responder before assigning.');
        await assignEmergencyResponder(requestId, responderId);
        setActionMessage(`Request ${requestId} assigned.`);
      }
      await refreshRequests();
    } catch (actionFailure) {
      setActionError(actionFailure instanceof Error ? actionFailure.message : 'The requested action was not confirmed.');
    } finally {
      setBusyRequestId('');
    }
  };

  return (
    <section className="phase05-admin-panel" aria-label="Emergency assistance requests">
      <div className="phase05-admin-toolbar">
        <div>
          <h2><AlertTriangle aria-hidden="true" /> Assistance requests</h2>
          <p>All citizen assistance requests appear here. Assign requests waiting for a center and monitor verification and progress.</p>
        </div>
        <Button variant="outline" onClick={() => void refreshRequests()} disabled={loading}>
          <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
        </Button>
      </div>

      <form className="phase05-admin-filters" onSubmit={applyFilters}>
        <label>Status
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            {['submitted', 'acknowledged', 'assigned', 'accepted', 'en_route', 'arrived', 'resolved', 'cancelled', 'rejected'].map((value) =>
              <option key={value} value={value}>{emergencyStatusLabels[value as EmergencyStatus]}</option>)}
          </select>
        </label>
        <label>Category
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {['medical', 'trapped', 'flood', 'food', 'shelter', 'other'].map((value) =>
              <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label>Urgency
          <select value={urgency} onChange={(event) => setUrgency(event.target.value)}>
            <option value="">All urgency</option>
            {['critical', 'high', 'normal'].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label>Latitude
          <input inputMode="decimal" value={latitude} onChange={(event) => setLatitude(event.target.value)} placeholder="Optional" />
        </label>
        <label>Longitude
          <input inputMode="decimal" value={longitude} onChange={(event) => setLongitude(event.target.value)} placeholder="Optional" />
        </label>
        <label>Radius
          <select value={radiusKm} onChange={(event) => setRadiusKm(event.target.value)}>
            {[1, 5, 10, 25, 50, 100].map((value) => <option key={value} value={value}>{value} km</option>)}
          </select>
        </label>
        <Button type="submit" disabled={loading}>Apply filters</Button>
      </form>

      {error && <p className="phase05-error" role="alert">{error}</p>}
      {filterError && <p className="phase05-error" role="alert">{filterError}</p>}
      {actionError && <p className="phase05-error" role="alert">{actionError}</p>}
      {actionMessage && <p className="phase05-action-status" role="status">{actionMessage}</p>}
      <div className="phase05-admin-map" ref={mapElementRef} aria-label="Map of authorized emergency requests" />
      <p className="phase05-admin-map-note">Map markers show locations from requests visible to this administrator. Map tiles © OpenStreetMap contributors.</p>
      <p className="phase05-admin-updated">
        {loading ? 'Refreshing request records…' : lastUpdated ? `Last refreshed ${new Date(lastUpdated).toLocaleTimeString()}` : 'Waiting for server response'}
      </p>

      {requests.length === 0 && !loading && !error ? (
        <div className="phase05-admin-empty"><ShieldCheck aria-hidden="true" /> No server-recorded requests match these filters.</div>
      ) : (
        <div className="phase05-admin-request-list">
          {requests.map((request) => (
            <article key={request.requestId} className={`phase05-admin-request phase05-urgency-${request.urgency}`}>
              <div className="phase05-admin-request-heading">
                <div>
                  <strong>{request.requestId}</strong>
                  <span>{request.urgency.toUpperCase()} · {request.category} · {request.affectedPeople} people</span>
                </div>
                <span className="phase05-admin-status">{emergencyStatusLabels[request.status]}</span>
              </div>
              {request.description && <p>{request.description}</p>}
              {request.contactName && <p className="phase05-admin-contact">Requester: {request.contactName}</p>}
              {request.contactPhone && (
                <a className="phase05-responder-call" href={`tel:${encodeURIComponent(request.contactPhone)}`}>
                  Requester phone: {request.contactPhone}
                </a>
              )}
              <p className="phase05-admin-contact">
                <MapPin aria-hidden="true" />
                {request.location.coordinates[1].toFixed(5)}, {request.location.coordinates[0].toFixed(5)}
                <a href={`https://www.openstreetmap.org/?mlat=${request.location.coordinates[1]}&mlon=${request.location.coordinates[0]}#map=16/${request.location.coordinates[1]}/${request.location.coordinates[0]}`}
                  target="_blank" rel="noopener noreferrer">Open map</a>
              </p>
              <p className="phase05-admin-contact"><Clock3 aria-hidden="true" /> Submitted {new Date(request.createdAt).toLocaleString()}</p>
              {(request.receivingCenter || request.assignedResponder?.name) && (
                <p className="phase05-admin-contact"><UserRound aria-hidden="true" /> Assigned to {request.receivingCenter?.name || request.assignedResponder?.name}</p>
              )}
              {request.acceptedAt && <p className="phase05-admin-contact">Verified {new Date(request.acceptedAt).toLocaleString()}</p>}
              {request.arrivedAt && <p className="phase05-admin-contact">Responder arrived {new Date(request.arrivedAt).toLocaleString()}</p>}
              {request.resolutionOutcome && <p>Outcome · {resolutionOutcomes[request.resolutionOutcome]}</p>}
              {request.resolutionNote && <p>Staff note · {request.resolutionNote}</p>}
              {request.status === 'acknowledged' && <p>{request.statusHistory.at(-1)?.note}</p>}
              {request.status === 'submitted' && (
                <Button variant="outline" disabled={Boolean(busyRequestId)}
                  onClick={() => void runAction(request.requestId, 'acknowledge')}>Acknowledge receipt</Button>
              )}
              {(assignableStatuses.has(request.status) || rejectableStatuses.has(request.status)) && (
                <div className="phase05-assign-actions">
                  {assignableStatuses.has(request.status) && (!responderOptions[request.requestId] ? (
                    <Button variant="outline" disabled={Boolean(busyRequestId)} onClick={() => void prepareAssignment(request)}>
                      {request.assignedResponder?.id ? 'Reassign responder' : 'Find verified responder'}
                    </Button>
                  ) : (
                    <>
                      <select aria-label={`Verified responder for ${request.requestId}`}
                        value={selectedResponders[request.requestId] || ''}
                        onChange={(event) => setSelectedResponders((current) => ({ ...current, [request.requestId]: event.target.value }))}>
                        <option value="">Choose verified responder</option>
                        {responderOptions[request.requestId].map((responder) => (
                          <option key={responder.id} value={responder.id}>
                            {responder.name} · {responder.qualifications.join(', ')}
                          </option>
                        ))}
                      </select>
                      <Button disabled={Boolean(busyRequestId) || !selectedResponders[request.requestId]}
                        onClick={() => void runAction(request.requestId, 'assign')}>Assign</Button>
                    </>
                  ))}
                  {rejectableStatuses.has(request.status) && (
                    <Button variant="destructive" disabled={Boolean(busyRequestId)}
                      onClick={() => void runAction(request.requestId, 'reject')}>Reject request</Button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      {pagination && (page > 1 || pagination.total > pagination.limit) && (
        <div className="phase05-assign-actions" aria-label="Assistance request pages">
          <Button variant="outline" disabled={loading || page === 1} onClick={() => setPage(page - 1)}>Previous page</Button>
          <span>Page {page}</span>
          <Button variant="outline" disabled={loading || page * pagination.limit >= pagination.total} onClick={() => setPage(page + 1)}>Next page</Button>
        </div>
      )}
    </section>
  );
};
