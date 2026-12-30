import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, MapPin, PhoneCall, Radio, Share2, ShieldCheck, XCircle } from 'lucide-react';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { config } from '../config/environment';
import { backendApiService } from '../services/backendApiService';
import {
  cancelEmergencyRequest,
  createEmergencyLocationShare,
  EmergencyRequestView,
  emergencyStatusLabels,
  getEmergencyRequest,
  markEmergencyRequesterSafe,
  resolutionOutcomes,
  revokeEmergencyLocationShare,
  updateEmergencySharedLocation,
} from '../services/emergencyRequestApi';
import { ShelterStayDetails } from './ShelterStayDetails';

interface EmergencyRequestTrackerProps {
  requestId: string;
  onBack: () => void;
}

const cancelableStatuses = new Set(['submitted', 'acknowledged', 'assigned', 'accepted', 'en_route', 'rejected']);
const hasRealSession = () => {
  const token = backendApiService.getToken();
  return Boolean(token && token.split('.').length === 3);
};

const distanceMeters = (a: GeolocationPosition, b: GeolocationPosition) => {
  const radians = (value: number) => value * Math.PI / 180;
  const latitudeDiff = radians(b.coords.latitude - a.coords.latitude);
  const longitudeDiff = radians(b.coords.longitude - a.coords.longitude);
  const value = Math.sin(latitudeDiff / 2) ** 2
    + Math.cos(radians(a.coords.latitude)) * Math.cos(radians(b.coords.latitude))
    * Math.sin(longitudeDiff / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
};

export const EmergencyRequestTracker: React.FC<EmergencyRequestTrackerProps> = ({ requestId, onBack }) => {
  const [trackingToken, setTrackingToken] = useState('');
  const [request, setRequest] = useState<EmergencyRequestView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareToken, setShareToken] = useState('');
  const [shareExpiresAt, setShareExpiresAt] = useState('');
  const [shareError, setShareError] = useState('');
  const [shareNotice, setShareNotice] = useState('');
  const watchIdRef = useRef<number | null>(null);
  const lastSharedPositionRef = useRef<GeolocationPosition | null>(null);
  const lastSharedAtRef = useRef(0);
  const revision = useRef(0);
  const stayCampId = useRef<string | undefined>(undefined);
  const closed = request?.status === 'resolved' || request?.status === 'cancelled';

  useEffect(() => {
    const fragmentToken = decodeURIComponent(window.location.hash.slice(1));
    const token = fragmentToken || sessionStorage.getItem(`resq-emergency-${requestId}`) || '';
    setTrackingToken(token);
    if (fragmentToken) {
      try {
        sessionStorage.setItem(`resq-emergency-${requestId}`, fragmentToken);
      } catch {
        setError('Private tracking token could not be saved in this browser. Keep this page open or reopen the private tracking link.');
      }
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
    }
  }, [requestId]);

  const loadRequest = useCallback(async () => {
    if (!trackingToken && !hasRealSession()) {
      setLoading(false);
      setError('The private tracking token is missing. Reopen the private tracking link from the device where the request was submitted.');
      return;
    }
    const ticket = ++revision.current;
    try {
      const current = await getEmergencyRequest(requestId, trackingToken);
      if (ticket !== revision.current) return;
      stayCampId.current = current.shelterStay?.camp?.campId;
      setRequest(current);
      setError('');
    } catch (loadError) {
      if (ticket !== revision.current) return;
      setError(loadError instanceof Error ? loadError.message : 'Request status could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [requestId, trackingToken]);

  useEffect(() => {
    if (!trackingToken && !hasRealSession()) return undefined;
    void loadRequest();
    const polling = window.setInterval(() => void loadRequest(), 15000);

    let socket: WebSocket | null = null;
    let reconnect: number | undefined;
    let disposed = false;
    const connect = () => {
      if (disposed) return;
      const base = new URL(config.api.baseUrl, window.location.origin);
      const protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${protocol}//${base.host}/ws`);
      const subscribe = () => socket?.send(JSON.stringify({
        type: 'subscribe_tracking',
        requestType: 'emergency',
        requestId,
        trackingToken,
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
          if (message.type === 'tracking_subscribed') void loadRequest();
          if (message.data?.requestId === requestId && message.type === 'emergency_request_update') {
            void loadRequest();
          }
          if (message.type === 'camp_updated' && stayCampId.current && message.data?.campId === stayCampId.current) void loadRequest();
        } catch {
          setError('A live update could not be read. Status polling remains active.');
        }
      };
      socket.onclose = () => {
        if (!disposed) reconnect = window.setTimeout(connect, 3000);
      };
    };
    connect();

    return () => {
      disposed = true;
      revision.current++;
      window.clearInterval(polling);
      if (reconnect !== undefined) window.clearTimeout(reconnect);
      socket?.close();
    };
  }, [loadRequest, requestId, trackingToken]);

  useEffect(() => () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
  }, []);

  useEffect(() => {
    if (!closed || (!sharing && !shareToken)) return;
    if (watchIdRef.current !== null) navigator.geolocation?.clearWatch(watchIdRef.current);
    watchIdRef.current = null;
    setSharing(false);
    setShareToken('');
    setShareExpiresAt('');
    setShareError('');
    setShareNotice('Location sharing ended when the request closed.');
  }, [closed, sharing, shareToken]);

  const runRequesterAction = async (action: 'safe' | 'cancel') => {
    if (!trackingToken && !hasRealSession()) return;
    setActionLoading(true);
    setActionError('');
    try {
      if (action === 'safe') await markEmergencyRequesterSafe(requestId, trackingToken);
      else await cancelEmergencyRequest(requestId, trackingToken);
      await loadRequest();
    } catch (actionFailure) {
      setActionError(actionFailure instanceof Error ? actionFailure.message : 'The action was not confirmed.');
    } finally {
      setActionLoading(false);
    }
  };

  const startLocationSharing = () => {
    if (!navigator.geolocation || (!trackingToken && !hasRealSession())) {
      setShareError('GPS sharing is unavailable in this browser. Your request remains trackable.');
      return;
    }
    if (!window.confirm('Share your live location with the assigned ResQ-Reach responder and administrators for up to 2 hours? You can stop sharing at any time.')) {
      return;
    }
    setShareError('');
    setShareNotice('');
    navigator.geolocation.getCurrentPosition(async (position) => {
      try {
        const share = await createEmergencyLocationShare(requestId, trackingToken, 2);
        await updateEmergencySharedLocation(requestId, trackingToken, {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        setShareToken(share.shareToken);
        setShareExpiresAt(share.expiresAt);
        setSharing(true);
        lastSharedPositionRef.current = position;
        lastSharedAtRef.current = Date.now();
        const trackPosition = (next: GeolocationPosition) => {
          const previous = lastSharedPositionRef.current;
          if (previous && distanceMeters(previous, next) < 20 && Date.now() - lastSharedAtRef.current < 30000) return;
          lastSharedPositionRef.current = next;
          lastSharedAtRef.current = Date.now();
          void updateEmergencySharedLocation(requestId, trackingToken, {
            latitude: next.coords.latitude,
            longitude: next.coords.longitude,
          }).catch((updateError: unknown) => {
            setShareError(updateError instanceof Error ? updateError.message : 'A location update was not sent.');
          });
        };
        watchIdRef.current = navigator.geolocation.watchPosition(trackPosition, (gpsError) => {
          setShareError(gpsError.code === gpsError.PERMISSION_DENIED
            ? 'Location permission was denied. Stop sharing to revoke the existing link.'
            : 'Live location updates are unavailable. Stop sharing to revoke the link.');
        }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 });
      } catch (shareFailure) {
        setShareError(shareFailure instanceof Error ? shareFailure.message : 'Location sharing was not started.');
      }
    }, (gpsError) => {
      setShareError(gpsError.code === gpsError.PERMISSION_DENIED
        ? 'Location permission was denied. No location was shared.'
        : 'Your current location could not be read. No location was shared.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 });
  };

  const stopLocationSharing = async () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setSharing(false);
    try {
      await revokeEmergencyLocationShare(requestId, trackingToken);
      setShareToken('');
      setShareExpiresAt('');
      setShareError('');
      setShareNotice('Location sharing has been revoked.');
    } catch (revokeError) {
      setShareError(revokeError instanceof Error
        ? `${revokeError.message} The link may remain active until it expires.`
        : 'Revocation was not confirmed; the link may remain active until it expires.');
    }
  };

  const shareUrl = shareToken
    ? `${window.location.origin}/location-share/${encodeURIComponent(requestId)}#${shareToken}`
    : '';

  const copyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareNotice('Private expiring location link copied.');
    } catch {
      setShareNotice('Copy failed. Select and copy the private link shown below.');
    }
  };

  return (
    <main className="phase05-tracker-page">
      <div className="phase05-tracker-shell">
        <button type="button" className="phase04-secondary-button" onClick={onBack}>Back to ResQ-Reach</button>
        <Card>
          <CardHeader>
            <CardTitle className="phase05-tracker-title">
              <ShieldCheck aria-hidden="true" /> Request status
            </CardTitle>
            <p className="phase05-tracker-id">Request ID: {requestId}</p>
          </CardHeader>
          <CardContent>
            <p className="phase05-disclaimer">
              Platform tracking only. ResQ-Reach does not confirm dispatch by official emergency services.
              For immediate danger in India, call <a href="tel:112">112</a>.
            </p>
            {loading && <p role="status">Loading the latest confirmed status…</p>}
            {error && <p className="phase05-error" role="alert">{error}</p>}
            {request && (
              <>
                <div className="phase05-status-summary">
                  <strong>{emergencyStatusLabels[request.status]}</strong>
                  <span>{request.urgency.toUpperCase()} · {request.category} · {request.affectedPeople} people</span>
                  {(request.receivingCenter || request.assignedResponder) && <span>Assigned to {request.receivingCenter?.name || request.assignedResponder?.name}</span>}
                  {request.acceptedAt && <span>Verified {new Date(request.acceptedAt).toLocaleString()}</span>}
                  {request.status === 'accepted' && <span>The center is preparing to respond. Check here for the en route update.</span>}
                  {request.status === 'arrived' && <span>The responder has reported arriving at your location. Your case stays open while they assist you.</span>}
                  {request.resolutionOutcome && <span>Outcome · {resolutionOutcomes[request.resolutionOutcome]}</span>}
                  {request.resolvedAt && <span>Closed {new Date(request.resolvedAt).toLocaleString()}</span>}
                </div>
                {request.shelterStay && <ShelterStayDetails stay={request.shelterStay} />}
                <ol className="phase05-timeline" aria-label="Request status history">
                  {request.statusHistory.map((entry, index) => (
                    <li key={`${entry.status}-${entry.at}-${index}`}>
                      <span className="phase05-timeline-icon">
                        {entry.status === 'resolved' ? <CheckCircle2 aria-hidden="true" /> : <Clock3 aria-hidden="true" />}
                      </span>
                      <div>
                        <strong>{emergencyStatusLabels[entry.status]}</strong>
                        <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>
                        {entry.note && <p>{entry.note}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
                <p className="phase05-tracker-location">
                  <MapPin aria-hidden="true" /> Submitted location: {request.location.coordinates[1].toFixed(5)}, {request.location.coordinates[0].toFixed(5)}
                </p>
                {request.requesterMarkedSafeAt && (
                  <p className="phase05-safe-status"><ShieldCheck aria-hidden="true" /> You confirmed you are safe. The request remains {request.status} until an authorized responder resolves it.</p>
                )}
                {actionError && <p className="phase05-error" role="alert">{actionError}</p>}
                <div className="phase05-tracker-actions">
                  {!request.requesterMarkedSafeAt && !['resolved', 'cancelled'].includes(request.status) && (
                    <Button variant="outline" disabled={actionLoading} onClick={() => void runRequesterAction('safe')}>
                      <ShieldCheck aria-hidden="true" /> I'm safe
                    </Button>
                  )}
                  {cancelableStatuses.has(request.status) && (
                    <Button variant="outline" disabled={actionLoading} onClick={() => void runRequesterAction('cancel')}>
                      <XCircle aria-hidden="true" /> Cancel request
                    </Button>
                  )}
                  {!sharing && !shareToken && !['resolved', 'cancelled'].includes(request.status) && (
                    <Button variant="outline" onClick={startLocationSharing}>
                      <Share2 aria-hidden="true" /> Share live location
                    </Button>
                  )}
                  {(sharing || shareToken) && (
                    <Button variant="outline" onClick={() => void stopLocationSharing()}>
                      <Radio aria-hidden="true" /> Stop sharing location
                    </Button>
                  )}
                </div>
                {shareError && <p className="phase05-error" role="alert">{shareError}</p>}
                {shareNotice && <p className="phase05-safe-status" role="status">{shareNotice}</p>}
                {shareToken && (
                  <div className="phase05-share-link">
                    <p>Private link expires {new Date(shareExpiresAt).toLocaleString()}:</p>
                    <input aria-label="Private live location link" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} />
                    <Button variant="outline" onClick={() => void copyShareUrl()}>Copy private link</Button>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
};
