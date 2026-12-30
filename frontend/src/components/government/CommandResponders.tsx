import { incidentEvents } from '../../services/liveUpdates';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getTeamPage, type CommandResponder } from '../../services/governmentApi';
import { getAdminEmergencyRequests, updateResponderVerification } from '../../services/emergencyRequestApi';
import { CommandBadge, CommandDrawer, CommandMessage, CommandPages } from './CommandUi';
import { formatTime, titleCase, useCommandData } from './commandData';

const qualifications = ['medical', 'rescue', 'relief'];

export function CommandResponders({ edit, availableOnly = false }: { edit: (id: string) => void; availableOnly?: boolean }) {
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [availability, setAvailability] = useState(availableOnly ? 'available' : 'all');
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(draft.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [draft]);
  const load = useCallback((signal?: AbortSignal) => getTeamPage(new URLSearchParams({
    q: query, availability, page: String(page), limit: '20',
  }), signal), [query, availability, page]);
  const { data, loading, error, refresh } = useCommandData(load, { data: [] as CommandResponder[], pagination: undefined }, incidentEvents);
  const visible = data.data;
  return <section className="gov-panel"><div className="gov-panel-heading"><div><h2>Rescue team roster</h2><p>Relief staff accounts and verified qualifications</p></div></div>
    <div className="gov-toolbar">
      <label>Responder name<input type="search" placeholder="Filter by name" value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
      <label>Availability<select value={availability} onChange={(event) => { setPage(1); setAvailability(event.target.value); }}><option value="all">All responders</option>
        <option value="available">Available for assignment</option><option value="active">Verified and active</option><option value="inactive">Inactive</option><option value="unverified">Unverified</option></select></label>
    </div>
    <CommandMessage loading={loading && !visible.length} error={error} retry={() => void refresh()} empty={!visible.length ? 'No responders match these filters.' : undefined} />
    {visible.length > 0 && <div className="gov-table-wrap"><table className="gov-table">
      <thead><tr><th>Responder</th><th>Verification</th><th>Availability</th><th>Qualifications</th><th>Action</th></tr></thead>
      <tbody>{visible.map((responder) => <tr key={responder.id}><th scope="row">{responder.name}</th>
        <td><CommandBadge value={responder.verified ? 'verified' : 'unverified'} /></td>
        <td><CommandBadge value={responder.active ? responder.onAssignment ? 'assigned' : 'active' : 'inactive'} /></td>
        <td>{responder.qualifications.map(titleCase).join(', ') || 'None recorded'}</td>
        <td><button className="gov-button" type="button" onClick={() => edit(responder.id)}>Open profile</button></td>
      </tr>)}</tbody></table></div>}
    {data.pagination && (page > 1 || data.pagination.total > 20) &&
      <CommandPages page={page} limit={20} total={data.pagination.total} setPage={setPage} busy={loading} />}
  </section>;
}

function ResponderProfileForm({ responder, close }: { responder: CommandResponder; close: () => void }) {
  const [baseline] = useState(responder);
  const [draft, setDraft] = useState({ verified: responder.verified, active: responder.active, qualifications: responder.qualifications });
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const changed = draft.verified !== baseline.verified || draft.active !== baseline.active ||
    draft.qualifications.slice().sort().join(',') !== baseline.qualifications.slice().sort().join(',');
  const save = async () => {
    setSaving(true); setError('');
    try { await updateResponderVerification(baseline.id, { ...draft, expectedUpdatedAt: baseline.updatedAt }); close(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Verification could not be saved.'); }
    finally { setSaving(false); }
  };
  return <form className="gov-form" onSubmit={(event: FormEvent) => { event.preventDefault(); setConfirm(true); }}>
    <fieldset className="gov-form-grid" disabled={saving}>
      <legend>Verification and availability</legend>
      <label className="gov-check"><input type="checkbox" checked={draft.verified} onChange={(event) => setDraft({ ...draft, verified: event.target.checked })} /> Verified responder</label>
      <label className="gov-check"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /> Accepts assignments</label>
      {qualifications.map((qualification) => <label className="gov-check" key={qualification}>
        <input type="checkbox" checked={draft.qualifications.includes(qualification)} onChange={(event) => setDraft({
          ...draft, qualifications: event.target.checked ? [...draft.qualifications, qualification] : draft.qualifications.filter((item) => item !== qualification),
        })} /> {titleCase(qualification)}</label>)}
    </fieldset>
    <CommandMessage error={error} />
    {confirm ? <div className="gov-confirm"><p>Confirm the responder’s verification and assignment eligibility.</p><div className="gov-inline">
      <button type="button" className="gov-button gov-primary" disabled={saving || !changed} onClick={() => void save()}>{saving ? 'Saving…' : 'Save verification'}</button>
      <button type="button" className="gov-button" disabled={saving} onClick={() => setConfirm(false)}>Keep editing</button>
    </div></div> : <button className="gov-button gov-primary" type="submit" disabled={!changed}>Review verification</button>}
  </form>;
}

export function CommandResponderDetail({ id, close, review }: { id: string; close: () => void; review: (id: string) => void }) {
  const load = useCallback(async () => {
    const [roster, history] = await Promise.all([getTeamPage(new URLSearchParams({ id })), getAdminEmergencyRequests(new URLSearchParams({ responder: id, limit: '15', sort: 'newest', compact: 'true' }))]);
    return { responder: roster.data.find((person) => person.id === id), requests: history.data, total: history.pagination?.total ?? history.data.length };
  }, [id]);
  const { data, loading, error, refresh } = useCommandData<Awaited<ReturnType<typeof load>>>(load, { responder: undefined, requests: [], total: 0 });
  return <CommandDrawer title={data.responder?.name || 'Responder profile'} description="Eligibility and recent assignments under this account." close={close}>
    <CommandMessage error={error} loading={loading && !data.responder} retry={() => void refresh()} empty={!data.responder ? 'Responder could not be found.' : undefined} />
    {data.responder && <>
      <ResponderProfileForm responder={data.responder} close={close} />
      <h3>Assignment history · {data.total} records</h3>
      {!data.requests.length && <p className="gov-muted">No current or completed assignments are associated with this account.</p>}
      <ul className="gov-list">{data.requests.map((request) => <li key={request.requestId}>
        <div><strong>{request.requestId}</strong><small>{titleCase(request.category)} · {formatTime(request.updatedAt)}</small></div>
        <CommandBadge value={request.status} /><button className="gov-button" type="button" onClick={() => review(request.requestId)}>Review</button>
      </li>)}</ul>
    </>}
  </CommandDrawer>;
}
