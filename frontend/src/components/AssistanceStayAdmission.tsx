import { useState } from 'react';
import { Button } from './ui/button';
import { admitAssistanceGuest, type AdmissionCamp, type AssistanceGuestRecord } from '../services/emergencyRequestApi';

export function AssistanceStayAdmission({ request, camps, onUpdated }: {
  request: AssistanceGuestRecord;
  camps: AdmissionCamp[];
  onUpdated: () => void | Promise<void>;
}) {
  const [selectedCamp, setSelectedCamp] = useState('');
  const [people, setPeople] = useState(String(request.affectedPeople));
  const [stayDays, setStayDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (request.status === 'cancelled' || request.status === 'rejected' || request.shelterStay) return null;

  const campId = selectedCamp || (camps.length === 1 ? camps[0].id : '');
  const checkIn = async () => {
    setBusy(true);
    setError('');
    try {
      await admitAssistanceGuest(request.requestId, { campId, people: Number(people), stayDays: stayDays ? Number(stayDays) : undefined });
      await onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The stay could not be started.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <details>
      <summary>Start shelter stay</summary>
      {camps.length === 0 ? <p className="phase05-admin-empty">A verified, open camp managed by your account is needed to check guests in.</p> : (
        <form className="guest-intake-actions" onSubmit={(event) => { event.preventDefault(); if (!busy) void checkIn(); }}>
          <p>Use this when the guests are physically present and need a bed. For an existing shelter booking, use that booking’s check-in.</p>
          <label>Camp
            <select required value={campId} disabled={busy} onChange={(event) => setSelectedCamp(event.target.value)}>
              <option value="">Choose a camp</option>
              {camps.map((camp) => <option key={camp.id} value={camp.id}>{camp.name} · {camp.available} free beds</option>)}
            </select>
          </label>
          <label>People checking in
            <input type="number" min={1} max={request.affectedPeople} step={1} required value={people} disabled={busy}
              onChange={(event) => setPeople(event.target.value)} />
          </label>
          <label>Planned stay in days (optional)
            <input type="number" min={1} max={365} step={1} value={stayDays} disabled={busy}
              onChange={(event) => setStayDays(event.target.value)} />
          </label>
          <Button type="submit" disabled={busy || !campId}>{busy ? 'Checking in…' : 'Check guests into a shelter stay'}</Button>
          {error && <p className="phase05-error" role="alert">{error}</p>}
        </form>
      )}
    </details>
  );
}
