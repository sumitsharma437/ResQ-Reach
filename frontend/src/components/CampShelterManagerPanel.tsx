import React, { useState } from 'react';
import { BedDouble, Clock3, PhoneCall, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from './ui/button';
import { listManagedShelterRequests, updateShelterRequest } from '../services/emergencyRequestApi';
import type { ShelterStayView } from '../services/emergencyRequestApi';
import { useLiveData } from '../services/useLiveData';
import { campEvents } from '../services/liveUpdates';
import { ShelterStayActions } from './ShelterStayActions';

interface ManagedShelterRequest {
  requestId: string;
  status: string;
  familySize: number;
  contactName: string;
  contactPhone: string;
  camp: ShelterStayView['camp'];
  reservationExpiresAt: string | null;
  checkedInAt: string | null;
  plannedDepartureAt: string | null;
  checkoutNotifiedAt?: string | null;
  createdAt: string;
}

const loadRequests = async () => await listManagedShelterRequests() as ManagedShelterRequest[];

export const CampShelterManagerPanel: React.FC = () => {
  const { data: requests, loading, error: loadError, refresh } = useLiveData(loadRequests, campEvents, []);
  const [error, setError] = useState('');
  const [busyRequestId, setBusyRequestId] = useState('');

  const runAction = async (request: ManagedShelterRequest, action: string) => {
    if (!window.confirm('Confirm ' + action.replaceAll('_', ' ') + ' for ' + request.requestId + '?')) return;
    setBusyRequestId(request.requestId);
    setError('');
    try {
      await updateShelterRequest(request.requestId, action);
      await refresh();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Shelter capacity update was not confirmed.');
    } finally {
      setBusyRequestId('');
    }
  };

  return (
    <section className="phase05-responder-panel" aria-labelledby="phase05-shelter-title">
      <div className="phase05-admin-toolbar">
        <div>
          <h2 id="phase05-shelter-title"><BedDouble aria-hidden="true" /> Shelter requests</h2>
          <p>Reservation capacity updates require MongoDB transactions. Requested beds are not reserved until approved.</p>
        </div>
        <Button variant="outline" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
        </Button>
      </div>
      {(loadError || error) && <p className="phase05-error" role="alert">{loadError || error}</p>}
      {requests.length === 0 && !loading && !error && !loadError && (
        <div className="phase05-admin-empty"><ShieldCheck aria-hidden="true" /> No shelter requests were found for managed camps.</div>
      )}
      <div className="phase05-admin-request-list">
        {requests.map((request) => {
          const capacity = request.camp?.capacity;
          const occupied = capacity ? capacity.total - capacity.available - (capacity.reserved || 0) : null;
          return (
            <article key={request.requestId} className="phase05-admin-request">
              <div className="phase05-admin-request-heading">
                <div>
                  <strong>{request.requestId}</strong>
                  <span>{request.camp?.name} · {request.familySize} requested bed{request.familySize === 1 ? '' : 's'}</span>
                </div>
                <span className="phase05-admin-status">{request.status.replace('_', ' ')}</span>
              </div>
              {capacity && (
                <p className="phase05-admin-contact">
                  Capacity reported: {capacity.available} available · {capacity.reserved || 0} reserved · {occupied} occupied · {capacity.total} total
                </p>
              )}
              {request.contactName && <p className="phase05-admin-contact">Contact: {request.contactName}</p>}
              {request.contactPhone && (
                <a className="phase05-responder-call" href={`tel:${encodeURIComponent(request.contactPhone)}`}>
                  <PhoneCall aria-hidden="true" /> Call requester
                </a>
              )}
              {request.reservationExpiresAt && (
                <p className="phase05-admin-contact"><Clock3 aria-hidden="true" /> Reservation expires {new Date(request.reservationExpiresAt).toLocaleString()}</p>
              )}
              {['requested', 'waitlisted'].includes(request.status) && (
                <div className="phase05-assign-actions">
                  <Button disabled={busyRequestId === request.requestId} onClick={() => void runAction(request, 'approve')}>Approve & reserve</Button>
                  <Button variant="outline" disabled={busyRequestId === request.requestId} onClick={() => void runAction(request, 'waitlist')}>Waitlist</Button>
                  <Button variant="outline" disabled={busyRequestId === request.requestId} onClick={() => void runAction(request, 'reject')}>Reject</Button>
                </div>
              )}
              <ShelterStayActions key={`${request.requestId}-${request.status}-${request.plannedDepartureAt || ''}`} requestId={request.requestId} status={request.status}
                camp={request.camp} checkedInAt={request.checkedInAt} plannedDepartureAt={request.plannedDepartureAt}
                checkoutNotifiedAt={request.checkoutNotifiedAt}
                reservationExpiresAt={request.reservationExpiresAt} onUpdated={refresh} />
            </article>
          );
        })}
      </div>
    </section>
  );
};
