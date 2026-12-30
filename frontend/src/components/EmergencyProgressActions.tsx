import { useState } from 'react';
import { toast } from 'sonner@2.0.3';
import { Button } from './ui/button';
import { resolutionOutcomes, updateEmergencyProgress, type EmergencyStatus, type ResolutionOutcome } from '../services/emergencyRequestApi';

export function EmergencyProgressActions({ requestId, status, onUpdated }: {
  requestId: string;
  status: EmergencyStatus;
  onUpdated: () => void | Promise<void>;
}) {
  const [outcome, setOutcome] = useState<ResolutionOutcome | ''>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (update: Parameters<typeof updateEmergencyProgress>[1]) => {
    setBusy(true);
    setError('');
    try {
      await updateEmergencyProgress(requestId, update);
      await onUpdated();
      if (update.status === 'resolved') toast.success('Outcome saved and the request is closed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The progress update was not saved.');
    } finally {
      setBusy(false);
    }
  };

  if (status === 'accepted' || status === 'en_route') {
    return (
      <div className="guest-intake-actions">
        <p>{status === 'accepted'
          ? 'The case is now in Guest Information. Mark en route when you leave for the requester.'
          : 'Mark arrived when you reach the requester. The case stays open for you to record the outcome.'}</p>
        <Button disabled={busy} onClick={() => void save({ status: status === 'accepted' ? 'en_route' : 'arrived' })}>
          {status === 'accepted' ? 'Mark en route' : 'Mark arrived'}
        </Button>
        {error && <p className="phase05-error" role="alert">{error}</p>}
      </div>
    );
  }

  if (status === 'arrived') return <div className="guest-intake-actions">
    <Button disabled={busy} onClick={() => void save({ status: 'in_progress' })}>Start assistance</Button>
    {error && <p className="phase05-error" role="alert">{error}</p>}
  </div>;

  if (status !== 'in_progress') return null;

  return (
    <form className="guest-intake-actions" onSubmit={(event) => {
      event.preventDefault();
      if (outcome && !busy && window.confirm('Record this outcome and close the incident?')) void save({ status: 'resolved', outcome, note });
    }}>
      <p>You’ve reached the requester. Keep this case open while they still need help. Record the outcome when your response is complete.</p>
      <label>Outcome
        <select required value={outcome} disabled={busy} onChange={(event) => setOutcome(event.target.value as ResolutionOutcome | '')}>
          <option value="">Select an outcome</option>
          {Object.entries(resolutionOutcomes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>{outcome === 'handoff_completed' ? 'Who took over? (required)' : 'Staff note (optional)'}
        <textarea value={note} maxLength={500} required={outcome === 'handoff_completed'} disabled={busy}
          onChange={(event) => setNote(event.target.value)} />
      </label>
      <Button type="submit" disabled={!outcome || busy || (outcome === 'handoff_completed' && !note.trim())}>
        {busy ? 'Saving…' : 'Record outcome and close'}
      </Button>
      {error && <p className="phase05-error" role="alert">{error}</p>}
    </form>
  );
}
