import React, { useEffect, useState } from 'react';
import { MapPin, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { readEmergencySharedLocation } from '../services/emergencyRequestApi';

interface EmergencyLocationShareViewerProps {
  requestId: string;
  onBack: () => void;
}

export const EmergencyLocationShareViewer: React.FC<EmergencyLocationShareViewerProps> = ({ requestId, onBack }) => {
  const [shareToken, setShareToken] = useState('');
  const [coordinates, setCoordinates] = useState<[number, number] | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const fragmentToken = decodeURIComponent(window.location.hash.slice(1));
    let token = fragmentToken;
    if (!token) token = sessionStorage.getItem(`resq-location-share-${requestId}`) || '';
    if (fragmentToken) {
      try {
        sessionStorage.setItem(`resq-location-share-${requestId}`, fragmentToken);
      } catch {
        // The token remains available in component state for this page view.
      }
    }
    setShareToken(token);
    if (fragmentToken) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
  }, [requestId]);

  useEffect(() => {
    if (!shareToken) {
      setError('This private location link is missing its access token.');
      return undefined;
    }
    let active = true;
    const refresh = async () => {
      try {
        const result = await readEmergencySharedLocation(requestId, shareToken);
        if (!active) return;
        setCoordinates(result.coordinates);
        setUpdatedAt(result.updatedAt);
        setExpiresAt(result.expiresAt);
        setError('');
      } catch (loadError) {
        if (active) {
          setCoordinates(null);
          setError(loadError instanceof Error ? loadError.message : 'Shared location is unavailable.');
        }
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), 15000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [requestId, shareToken]);

  const mapsUrl = coordinates
    ? `https://www.openstreetmap.org/?mlat=${coordinates[1]}&mlon=${coordinates[0]}#map=16/${coordinates[1]}/${coordinates[0]}`
    : '';

  return (
    <main className="phase05-tracker-page">
      <div className="phase05-tracker-shell">
        <button type="button" className="phase04-secondary-button" onClick={onBack}>Back to ResQ-Reach</button>
        <Card>
          <CardHeader>
            <CardTitle className="phase05-tracker-title"><ShieldCheck aria-hidden="true" /> Temporary location share</CardTitle>
            <p className="phase05-tracker-id">Request ID: {requestId}</p>
          </CardHeader>
          <CardContent>
            <p className="phase05-disclaimer">This link shows only the requester's location they explicitly chose to share. It expires automatically or can be revoked by the requester.</p>
            {error && <p className="phase05-error" role="alert">{error}</p>}
            {!error && !coordinates && <p role="status">Waiting for the first shared location update…</p>}
            {coordinates && (
              <div className="phase05-shared-location">
                <p><MapPin aria-hidden="true" /> {coordinates[1].toFixed(5)}, {coordinates[0].toFixed(5)}</p>
                <p>Last update: {updatedAt ? new Date(updatedAt).toLocaleString() : 'Not available'}</p>
                <p>Link expires: {expiresAt ? new Date(expiresAt).toLocaleString() : 'Not available'}</p>
                <a className="home-button-call" href={mapsUrl} target="_blank" rel="noopener noreferrer">Open location map</a>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
};
