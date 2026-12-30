import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BedDouble, CheckCircle2, Clock3, XCircle } from 'lucide-react';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { config } from '../config/environment';
import { backendApiService } from '../services/backendApiService';
import { ShelterRequestView, trackShelterRequest, updateShelterRequest } from '../services/emergencyRequestApi';
import { ShelterStayDetails } from './ShelterStayDetails';

interface ShelterRequestTrackerProps {
  requestId: string;
  onBack: () => void;
}

const labels: Record<string, string> = {
  requested: 'Requested — no beds are reserved',
  approved: 'Approved — reservation held',
  waitlisted: 'Waitlisted by camp manager',
  rejected: 'Rejected by camp manager',
  cancelled: 'Cancelled',
  checked_in: 'Physical arrival confirmed',
  checked_out: 'Checked out — capacity released',
  expired: 'Reservation expired — capacity released',
};
const hasRealSession = () => {
  const token = backendApiService.getToken();
  return Boolean(token && token.split('.').length === 3);
};

export const ShelterRequestTracker: React.FC<ShelterRequestTrackerProps> = ({ requestId, onBack }) => {
  const [token, setToken] = useState('');
  const [request, setRequest] = useState<ShelterRequestView | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const campId = useRef<string | undefined>(undefined);

  useEffect(() => {
    const fragment = decodeURIComponent(window.location.hash.slice(1));
    const trackingToken = fragment || sessionStorage.getItem(`resq-shelter-${requestId}`) || '';
    setToken(trackingToken);
    if (fragment) {
      try {
        sessionStorage.setItem(`resq-shelter-${requestId}`, fragment);
      } catch {
        setError('Browser storage is unavailable. Keep this page open or reopen the private tracking link.');
      }
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
    }
  }, [requestId]);

  const revision = useRef(0);
  const refresh = useCallback(async () => {
    if (!token && !hasRealSession()) {
      setLoading(false);
      setError('The private shelter tracking token is missing. Reopen the private tracking link.');
      return;
    }
    const ticket = ++revision.current;
    try {
      const current = await trackShelterRequest(requestId, token);
      if (ticket !== revision.current) return;
      campId.current = current.camp?.campId;
      setRequest(current);
      setError('');
    } catch (loadError) {
      if (ticket !== revision.current) return;
      setError(loadError instanceof Error ? loadError.message : 'Shelter request status could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [requestId, token]);

  useEffect(() => {
    if (!token && !hasRealSession()) return undefined;
    void refresh();
    const poll = window.setInterval(() => void refresh(), 15000);
    let active = true;
    let socket: WebSocket | null = null;
    let reconnect: number | undefined;
    const connect = () => {
      if (!active) return;
      const base = new URL(config.api.baseUrl, window.location.origin);
      const protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${protocol}//${base.host}/ws`);
      const subscribe = () => socket?.send(JSON.stringify({
        type: 'subscribe_tracking',
        requestType: 'shelter',
        requestId,
        trackingToken: token,
      }));
      const authToken = backendApiService.getToken();
      socket.onopen = () => {
        if (authToken && authToken.split('.').length === 3) {
          socket?.send(JSON.stringify({ type: 'auth', token: authToken }));
        } else {
          subscribe();
        }
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'auth_success') subscribe();
          if (message.type === 'tracking_subscribed') void refresh();
          if (message.type === 'shelter_request_update' && message.data?.requestId === requestId) void refresh();
          if (message.type === 'camp_updated' && campId.current && message.data?.campId === campId.current) void refresh();
        } catch {
          setError('A live update could not be read. Automatic refresh remains active.');
        }
      };
      socket.onclose = () => {
        if (active) reconnect = window.setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      active = false;
      revision.current++;
      window.clearInterval(poll);
      if (reconnect !== undefined) window.clearTimeout(reconnect);
      socket?.close();
    };
  }, [refresh, requestId, token]);

  const cancel = async () => {
    setCancelling(true);
    setError('');
    try {
      await updateShelterRequest(requestId, 'cancel', token);
      await refresh();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : 'The cancellation was not confirmed.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <main className="phase05-tracker-page">
      <div className="phase05-tracker-shell">
        <button type="button" className="phase04-secondary-button" onClick={onBack}>Back to ResQ-Reach</button>
        <Card>
          <CardHeader>
            <CardTitle className="phase05-tracker-title"><BedDouble aria-hidden="true" /> Shelter request status</CardTitle>
            <p className="phase05-tracker-id">Request ID: {requestId}</p>
          </CardHeader>
          <CardContent>
            <p className="phase05-disclaimer">A request is not a reservation. Beds are held only after verified camp approval.</p>
            {loading && <p role="status">Loading the latest confirmed status…</p>}
            {error && <p className="phase05-error" role="alert">{error}</p>}
            {request && (
              <>
                <div className="phase05-status-summary">
                  <strong>{labels[request.status] || request.status}</strong>
                  <span>{request.camp?.name || 'Camp unavailable'} · {request.familySize} people</span>
                  {request.camp?.address && <span>{request.camp.address}</span>}
                  {request.reservationExpiresAt && <span>Reservation expires {new Date(request.reservationExpiresAt).toLocaleString()}</span>}
                  {request.status === 'approved' && <span>Bring your request ID to the camp before the reservation expires. Staff will confirm your check-in when you arrive.</span>}
                  {request.status === 'checked_in' && <span>Camp staff have confirmed your check-in.</span>}
                  {request.status === 'checked_out' && <span>Camp staff have recorded your departure and released your beds.</span>}
                </div>
                <ShelterStayDetails stay={request} />
                <p className="phase05-admin-contact">
                  Capacity reported: {request.camp?.capacity.available ?? 'unknown'} available · {request.camp?.capacity.reserved ?? 'unknown'} reserved · {request.camp?.capacity.total ?? 'unknown'} total
                </p>
                <ol className="phase05-timeline" aria-label="Shelter request status history">
                  {request.statusHistory.map((entry, index) => (
                    <li key={`${entry.status}-${entry.at}-${index}`}>
                      <span className="phase05-timeline-icon">
                        {['approved', 'checked_in'].includes(entry.status) ? <CheckCircle2 aria-hidden="true" /> : <Clock3 aria-hidden="true" />}
                      </span>
                      <div>
                        <strong>{labels[entry.status] || entry.status}</strong>
                        <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>
                        {entry.note && <p>{entry.note}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
                {['requested', 'waitlisted', 'approved'].includes(request.status) && (
                  <Button variant="outline" disabled={cancelling} onClick={() => void cancel()}>
                    <XCircle aria-hidden="true" /> {cancelling ? 'Cancelling…' : 'Cancel shelter request'}
                  </Button>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
};
