import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button } from './ui/button';
import { getVerifiedResponders, updateResponderVerification, type Responder, type ResponderProfile } from '../services/emergencyRequestApi';

const qualifications = ['medical', 'rescue', 'relief'];

function ResponderVerificationForm({ responder }: { responder: Responder }) {
  const initialProfile = { verified: responder.verified, active: responder.active, qualifications: responder.qualifications };
  const [saved, setSaved] = useState<ResponderProfile>(initialProfile);
  const [draft, setDraft] = useState<ResponderProfile>(initialProfile);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const changed = draft.verified !== saved.verified || draft.active !== saved.active
    || draft.qualifications.length !== saved.qualifications.length
    || draft.qualifications.some((qualification) => !saved.qualifications.includes(qualification));

  const edit = (profile: Partial<ResponderProfile>) => {
    setDraft((current) => ({ ...current, ...profile }));
    setMessage('');
    setError('');
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    setError('');
    try {
      const { responderProfile } = await updateResponderVerification(responder.id, draft);
      setSaved(responderProfile);
      setDraft(responderProfile);
      setMessage('Verification saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Verification could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="responder-verification-form" onSubmit={(event) => void save(event)}>
      <fieldset disabled={saving}>
        <legend>{responder.name}</legend>
        <div className="phase05-roster-item">
          <label><input type="checkbox" checked={draft.verified} onChange={(event) => edit({ verified: event.target.checked })} /> Verified</label>
          <label><input type="checkbox" checked={draft.active} onChange={(event) => edit({ active: event.target.checked })} /> Active</label>
          {qualifications.map((qualification) => (
            <label key={qualification}>
              <input type="checkbox" checked={draft.qualifications.includes(qualification)}
                onChange={(event) => edit({ qualifications: event.target.checked
                  ? [...draft.qualifications, qualification]
                  : draft.qualifications.filter((item) => item !== qualification) })} />
              {qualification}
            </label>
          ))}
          <Button type="submit" disabled={!changed || saving}>{saving ? 'Saving…' : 'Save verification'}</Button>
        </div>
      </fieldset>
      {error && <p className="phase05-error" role="alert">{error}</p>}
      <p className="responder-verification-status" role="status">{message || (changed && !error ? 'Unsaved changes' : '')}</p>
    </form>
  );
}

export function ResponderVerificationPanel() {
  const [roster, setRoster] = useState<Responder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRoster(await getVerifiedResponders(undefined, true));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The responder roster could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="phase05-responder-verification" aria-labelledby="responder-verification-title">
      <div className="phase05-admin-toolbar">
        <div>
          <h2 id="responder-verification-title"><ShieldCheck aria-hidden="true" /> Responder verification</h2>
          <p>Verify staff accounts and choose the types of requests they can receive.</p>
        </div>
        {error && <Button variant="outline" onClick={() => void load()}>Retry</Button>}
      </div>
      {loading && <p role="status">Loading responder roster…</p>}
      {error && <p className="phase05-error" role="alert">{error}</p>}
      {!loading && !error && roster.length === 0 && <p className="phase05-admin-empty">No relief staff accounts were found.</p>}
      {roster.map((responder) => <ResponderVerificationForm key={responder.id} responder={responder} />)}
    </section>
  );
}
