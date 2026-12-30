import React from 'react';
import { Clock3 } from 'lucide-react';
import { Button } from './ui/button';
import { emergencyStatusLabels, getMyEmergencyRequests } from '../services/emergencyRequestApi';
import { useLiveData } from '../services/useLiveData';

const events = ['emergency_request_update'];

export const UserEmergencyRequestsPanel: React.FC = () => {
  const { data: requests, loading, error, refresh } = useLiveData(getMyEmergencyRequests, events, []);

  return (
    <section className="phase05-user-requests" aria-label="Assistance requests">
      <div className="phase05-admin-toolbar">
        <p>Follow your assistance requests, confirm your safety or manage private location sharing.</p>
        {error && <Button variant="outline" onClick={() => void refresh()} disabled={loading}>Try again</Button>}
      </div>
      {error && <p className="phase05-error" role="alert">{error}</p>}
      {!requests.length && loading && <p role="status">Loading assistance requests…</p>}
      {!requests.length && !loading && !error && <p className="phase05-admin-empty">You have no assistance requests yet.</p>}
      <div className="phase05-user-request-list">
        {requests.map((request) => (
          <article key={request.requestId} className="phase05-user-request">
            <div>
              <strong>{request.requestId}</strong>
              <span>{request.category} · {emergencyStatusLabels[request.status]}</span>
            </div>
            {request.receivingCenter && <p>Assigned to {request.receivingCenter.name}</p>}
            {request.shelterCheckedOutAt ? <p>Shelter departure recorded {new Date(request.shelterCheckedOutAt).toLocaleString()}</p>
              : request.shelterCheckedInAt && <p>Shelter stay in progress</p>}
            <p><Clock3 aria-hidden="true" /> Updated {new Date(request.updatedAt).toLocaleString()}</p>
            <a href={`/requests/${encodeURIComponent(request.requestId)}`}>View request</a>
          </article>
        ))}
      </div>
    </section>
  );
};
