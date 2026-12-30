import React, { useCallback, useState } from 'react';
import { AlertTriangle, MapPin, PhoneCall, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from './ui/button';
import {
  setTeamLocation,
  emergencyStatusLabels,
  getAssignedEmergencyRequests,
  resolutionOutcomes,
  respondToEmergencyAssignment,
} from '../services/emergencyRequestApi';
import { useLiveData } from '../services/useLiveData';
import { EmergencyProgressActions } from './EmergencyProgressActions';

const events = ['emergency_request_update', 'emergency_location_update'];

export const ResponderAssignmentsPanel: React.FC<{ onOpenGuestInfo: () => void }> = ({ onOpenGuestInfo }) => {
  const [history, setHistory] = useState(false);
  const [actionError, setActionError] = useState('');
  const [busyRequestId, setBusyRequestId] = useState('');
  const load = useCallback(() => getAssignedEmergencyRequests(history), [history]);
  const { data, loading, error, refresh } = useLiveData(load, events, []);
  const requests = data.filter(({ status }) => ['resolved', 'cancelled'].includes(status) === history);

  const runAction = async (requestId: string, action: 'accept' | 'decline') => {
    if (!window.confirm(action === 'accept' ? 'Accept responsibility for this incident?' : 'Return this incident for reassignment?')) return;
    setBusyRequestId(requestId);
    setActionError('');
    try {
      await respondToEmergencyAssignment(requestId, action);
      await refresh();
    } catch (actionError) {
      setActionError(actionError instanceof Error ? actionError.message : 'The responder update was not confirmed.');
    } finally {
      setBusyRequestId('');
    }
  };

  return (
    <section className="phase05-responder-panel" aria-labelledby="phase05-responder-title">
      <div className="phase05-admin-toolbar">
        <div>
          <h2 id="phase05-responder-title"><ShieldCheck aria-hidden="true" /> Assistance inbox</h2>
          <p>Verify and accept a request to take responsibility for helping the citizen and add it to Guest Information.</p>
        </div>
        <Button variant="outline" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
        </Button>
      </div>
      <div className="phase05-assign-actions">
        <Button variant={history ? 'outline' : 'default'} onClick={() => setHistory(false)}>Active requests</Button>
        <Button variant={history ? 'default' : 'outline'} onClick={() => setHistory(true)}>Request history</Button>
        <Button variant="outline" onClick={onOpenGuestInfo}>Guest information</Button>
      </div>
      {error && <p className="phase05-error" role="alert">{error}</p>}
      {actionError && <p className="phase05-error" role="alert">{actionError}</p>}
      {requests.length === 0 && !loading && !error && (
        <div className="phase05-admin-empty"><AlertTriangle aria-hidden="true" /> {history ? 'No closed requests.' : 'No active requests are assigned to your account.'}</div>
      )}
      <div className="phase05-admin-request-list">
        {requests.map((request) => {
          const location = request.liveCoordinates || request.location?.coordinates;
          return (
            <article key={request.requestId} className={`phase05-admin-request phase05-urgency-${request.urgency}`}>
              <div className="phase05-admin-request-heading">
                <div>
                  <strong>{request.requestId}</strong>
                  <span>{request.urgency.toUpperCase()} · {request.category} · {request.affectedPeople} people</span>
                </div>
                <span className="phase05-admin-status">{request.status === 'assigned' ? 'Needs verification' : emergencyStatusLabels[request.status]}</span>
              </div>
              {request.receivingCenter && <p>{request.receivingCenter.name}</p>}
              {request.acceptedAt && <p>Verified {new Date(request.acceptedAt).toLocaleString()}</p>}
              {request.arrivedAt && <p>Responder arrived {new Date(request.arrivedAt).toLocaleString()}</p>}
              {request.resolutionOutcome && <p>Outcome · {resolutionOutcomes[request.resolutionOutcome]}</p>}
              {request.resolutionNote && <p>{request.resolutionNote}</p>}
              {request.requesterMarkedSafeAt && <p>The requester marked themselves safe.</p>}
              {request.description && <p>{request.description}</p>}
              {location && <p className="phase05-admin-contact"><MapPin aria-hidden="true" /> {location[1].toFixed(5)}, {location[0].toFixed(5)}</p>}
              {request.contactName && <p className="phase05-admin-contact">Contact: {request.contactName}</p>}
              {request.contactPhone && (
                <a className="phase05-responder-call" href={`tel:${encodeURIComponent(request.contactPhone)}`}>
                  <PhoneCall aria-hidden="true" /> Call requester
                </a>
              )}
              {location && <a className="phase05-responder-directions"
                href={`https://www.google.com/maps/dir/?api=1&destination=${location[1]},${location[0]}`}
                target="_blank" rel="noopener noreferrer">Open directions</a>}
              {request.status === 'assigned' && (
                <div className="phase05-assign-actions">
                  <Button disabled={busyRequestId === request.requestId}
                    onClick={() => void runAction(request.requestId, 'accept')}>Verify and accept</Button>
                  <Button variant="outline" disabled={busyRequestId === request.requestId}
                    onClick={() => void runAction(request.requestId, 'decline')}>Return to government</Button>
                </div>
              )}
              {!history && request.status !== 'assigned' && <TeamLocation id={request.requestId} />}
              <EmergencyProgressActions key={`${request.requestId}-${request.status}`}
                requestId={request.requestId} status={request.status} onUpdated={refresh} />
            </article>
          );
        })}
      </div>
    </section>
  );
};

function TeamLocation({ id }: { id: string }) {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const share = async (remove: boolean) => {
    if (!remove && !window.confirm('Share one GPS position with authorized government officers for up to 15 minutes during this assignment?')) return;
    setBusy(true);
    try {
      if (remove) await setTeamLocation(id);
      else {
        const { coords } = await new Promise<GeolocationPosition>((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { maximumAge: 0, timeout: 10000, enableHighAccuracy: true }));
        await setTeamLocation(id, { latitude: coords.latitude, longitude: coords.longitude, accuracyMeters: coords.accuracy });
      }
      setNotice(remove ? 'Position removed.' : 'Position shared for up to 15 minutes.');
    } catch { setNotice(remove ? 'Removal could not be confirmed. Retry.' : 'GPS or connection unavailable. Sharing was not confirmed.'); }
    finally { setBusy(false); }
  };
  return <div className="phase05-assign-actions">
    <Button variant="outline" disabled={busy} onClick={() => void share(false)}>Share one GPS position</Button>
    <Button variant="outline" disabled={busy} onClick={() => void share(true)}>Remove position</Button>
    {notice && <p role="status">{notice}</p>}
  </div>;
}
