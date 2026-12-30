import { incidentEvents } from '../../services/liveUpdates';
import { useCallback, useState, type FormEvent } from 'react';
import { ArrowRight, MapPin, Search } from 'lucide-react';
import { acknowledgeEmergencyRequest, assignEmergencyResponder, emergencyStatusLabels, getAdminEmergencyRequests,
  escalateIncident, rejectEmergencyRequest, resolutionOutcomes, type EmergencyRequestView } from '../../services/emergencyRequestApi';
import { getIncidentDetail, type Recommendations } from '../../services/governmentApi';
import { CommandBadge, CommandDrawer, CommandMessage, CommandPages } from './CommandUi';
import { formatTime, titleCase, useCommandData } from './commandData';

const categories = ['medical', 'trapped', 'flood', 'food', 'shelter', 'other'];
const assignmentStates = ['acknowledged', 'assigned'];
const rejectionStates = ['submitted', 'acknowledged', 'assigned', 'accepted'];
const initialRequests = { data: [] as EmergencyRequestView[], pagination: undefined };

export function CommandRequests({ status: initialStatus = 'active', query: initialQuery = '', review }:
  { status?: string; query?: string; review: (id: string) => void }) {
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState(initialStatus);
  const [category, setCategory] = useState('');
  const [urgency, setUrgency] = useState('');
  const [sort, setSort] = useState('priority');
  const [area, setArea] = useState<{ latitude: string; longitude: string; radiusKm: string } | null>(null);
  const [filterError, setFilterError] = useState('');
  const load = useCallback((signal?: AbortSignal) => getAdminEmergencyRequests(new URLSearchParams({
    page: String(page), limit: '20', sort, compact: 'true', ...(query ? { q: query } : {}), ...(status ? { status } : {}),
    ...(category ? { category } : {}), ...(urgency ? { urgency } : {}), ...area,
  }), signal), [page, query, status, category, urgency, sort, area]);
  const { data, loading, error, refresh } = useCommandData(load, initialRequests, incidentEvents);

  const search = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); setPage(1); setQuery(draft.trim()); };
  return <section className="gov-panel" aria-labelledby="gov-request-list-title">
    <div className="gov-panel-heading"><h2 id="gov-request-list-title">Incident queue</h2></div>
    <form className="gov-toolbar" onSubmit={search}>
      <label>Requests<input type="search" placeholder="Request ID or receiving center" value={draft} maxLength={80} onChange={(event) => setDraft(event.target.value)} /></label>
      <button className="gov-button" type="submit"><Search aria-hidden="true" /> Search</button>
      <label>Status<select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}>
        <option value="">All statuses</option><option value="pending">Pending review and assignment</option><option value="active">Active emergencies</option>
        <option value="operations">Assigned responses</option>
        {Object.entries(emergencyStatusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Category<select value={category} onChange={(event) => { setPage(1); setCategory(event.target.value); }}>
        <option value="">All categories</option>{categories.map((item) => <option key={item} value={item}>{titleCase(item)}</option>)}
      </select></label>
      <label>Priority<select value={urgency} onChange={(event) => { setPage(1); setUrgency(event.target.value); }}>
        <option value="">All priorities</option>{['critical', 'high', 'normal'].map((item) => <option key={item} value={item}>{titleCase(item)}</option>)}
      </select></label>
      <label>Sort by<select value={sort} onChange={(event) => { setPage(1); setSort(event.target.value); }}>
        <option value="priority">Priority and wait time</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option>
      </select></label>
    </form>
    <details className="gov-distance-filter">
      <summary>Filter by distance</summary>
      <form className="gov-toolbar" onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const latitude = String(values.get('latitude') || '');
        const longitude = String(values.get('longitude') || '');
        if (!latitude || !longitude) { setFilterError('Enter both coordinates to apply the distance filter.'); return; }
        setFilterError(''); setPage(1); setArea({ latitude, longitude, radiusKm: String(values.get('radiusKm')) });
      }} onReset={() => { setPage(1); setArea(null); setFilterError(''); }}>
        <label>Latitude<input name="latitude" type="number" min={-90} max={90} step="any" required /></label>
        <label>Longitude<input name="longitude" type="number" min={-180} max={180} step="any" required /></label>
        <label>Radius<select name="radiusKm" defaultValue="10">{[1, 5, 10, 25, 50, 100].map((radius) => <option key={radius} value={radius}>{radius} km</option>)}</select></label>
        <button className="gov-button" type="submit">Apply distance</button><button className="gov-button" type="reset">Clear distance</button>
      </form>
    </details>
    {filterError && <CommandMessage error={filterError} />}
    <CommandMessage loading={loading && !data.data.length} error={error} retry={() => void refresh()} empty={!data.data.length ? 'No requests match these filters.' : undefined} />
    {data.data.length > 0 && <div className="gov-table-wrap"><table className="gov-table">
      <thead><tr><th>Request ID</th><th>Category</th><th>Location</th><th>Priority</th><th>Status</th><th>Responder</th><th>Submitted</th><th>Action</th></tr></thead>
      <tbody>{data.data.map((request) => <tr key={request.requestId}>
        <th scope="row">{request.requestId}</th><td>{titleCase(request.category)}</td>
        <td>{(request.location?.coordinates?.length === 2 ? `${request.location.coordinates[1].toFixed(2)}, ${request.location.coordinates[0].toFixed(2)}` : '—')}</td>
        <td><CommandBadge value={request.urgency} /></td><td><CommandBadge value={request.status}>{titleCase(request.status)}</CommandBadge></td>
        <td>{request.assignedResponder?.name || 'Unassigned'}</td><td>{formatTime(request.createdAt)}</td>
        <td><button type="button" className="gov-button" aria-label={`Review ${request.requestId}`} onClick={() => review(request.requestId)}>Review <ArrowRight aria-hidden="true" /></button></td>
      </tr>)}</tbody>
    </table></div>}
    {data.pagination && (page > 1 || data.pagination.total > 20) && <CommandPages page={page} limit={20} total={data.pagination.total} setPage={setPage} busy={loading} />}
  </section>;
}

type Action = 'acknowledge' | 'assign' | 'reject' | 'escalate';
const actionLabels = { acknowledge: 'Acknowledge', assign: 'Confirm assignment', reject: 'Confirm rejection', escalate: 'Confirm escalation' };

export function CommandRequestDetail({ id, close, showOnMap, inline = false, preferredTeam }: {
  id: string; close: () => void; showOnMap?: (id: string) => void; inline?: boolean; preferredTeam?: string;
}) {
  const load = useCallback((signal?: AbortSignal) => getIncidentDetail(id, signal), [id]);
  const { data, loading, error, refresh } = useCommandData<{ request?: EmergencyRequestView; suggestions: Recommendations | null }>(load, { suggestions: null });
  const [selected, setSelected] = useState(preferredTeam || '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [confirm, setConfirm] = useState<{ action: Action; version: string } | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const { request, suggestions } = data;
  const team = suggestions?.teams.find(item => item.id === selected);
  const active = request && !['resolved', 'cancelled', 'rejected'].includes(request.status);
  const coordinates = request?.location?.coordinates;
  const ask = (action: Action) => { if (request) { setConfirm({ action, version: request.updatedAt }); setProblem(''); setMessage(''); } };
  const act = async () => {
    if (!request || busy || !confirm) return;
    const { action, version } = confirm;
    if (version !== request.updatedAt) { setProblem('Incident changed. Check the latest details and try again.'); setConfirm(null); return; }
    setBusy(true); setProblem(''); setMessage('');
    try {
      if (action === 'acknowledge') await acknowledgeEmergencyRequest(id);
      if (action === 'reject') await rejectEmergencyRequest(id);
      if (action === 'escalate') await escalateIncident(id, reason);
      if (action === 'assign') await assignEmergencyResponder(id, selected, version);
      setSelected(''); setReason('');
      setMessage(action === 'assign' ? 'Assignment sent. Awaiting team acceptance.' : 'Incident updated.');
    } catch (cause) { setProblem(cause instanceof Error ? cause.message : 'Update failed.'); }
    finally { setConfirm(null); await refresh(); setBusy(false); }
  };
  const content = <>
    <CommandMessage loading={loading && !request} error={error} retry={() => void refresh()} empty={!request ? 'Incident unavailable.' : undefined} />
    {request && <>
      <div className="gov-inline"><h3>{titleCase(request.category)}</h3><CommandBadge value={request.urgency} />
        <CommandBadge value={request.status} />{request.escalatedAt && <CommandBadge value="critical">Escalated</CommandBadge>}</div>
      {request.description && <p>{request.description}</p>}
      <dl className="gov-facts">
        <div><dt>People affected</dt><dd>{request.affectedPeople}</dd></div>
        <div><dt>Requested</dt><dd>{formatTime(request.createdAt)}</dd></div>
        <div><dt>Contact</dt><dd>{request.contactName || 'Not supplied'}{request.contactPhone && <><br />{request.contactPhone}</>}</dd></div>
        <div><dt>Assigned team</dt><dd>{request.assignedResponder?.name || 'Unassigned'}</dd></div>
        <div><dt>Reported location</dt><dd>{coordinates?.length === 2 ? coordinates.slice().reverse().map(value => value.toFixed(5)).join(', ') : 'Unavailable'}</dd></div>
        <div><dt>GPS accuracy</dt><dd>{request.locationAccuracyMeters == null ? 'Unknown' : '± ' + Math.round(request.locationAccuracyMeters) + ' m'}</dd></div>
        {request.receivingCenter && <div><dt>Receiving center</dt><dd>{request.receivingCenter.name}</dd></div>}
      </dl>
      {request.requesterMarkedSafeAt && <p>Requester reported safe · {formatTime(request.requesterMarkedSafeAt)}</p>}
      {request.resolutionOutcome && <p>{resolutionOutcomes[request.resolutionOutcome]} {request.resolutionNote}</p>}
      <div className="gov-inline">
        {['submitted', 'rejected'].includes(request.status) && <button className="gov-button gov-primary" disabled={busy} onClick={() => ask('acknowledge')}>Acknowledge</button>}
        {active && !request.escalatedAt && <button className="gov-button" disabled={busy} onClick={() => ask('escalate')}>Escalate</button>}
        {showOnMap && active && <button className="gov-button" onClick={() => showOnMap(id)}><MapPin aria-hidden="true" /> Locate on map</button>}
        {coordinates?.length === 2 && <a className="gov-link" href={`https://www.google.com/maps/dir/?api=1&destination=${coordinates[1]},${coordinates[0]}`}
          onClick={event => { if (!window.confirm('Share this destination with Google Maps? Road conditions have not been verified.')) event.preventDefault(); }}
          target="_blank" rel="noreferrer">Open directions</a>}
        {rejectionStates.includes(request.status) && <button className="gov-link" disabled={busy} onClick={() => ask('reject')}>Reject</button>}
      </div>
      {active && <section className="gov-candidates"><h3>Eligible rescue teams</h3>
        {!suggestions ? <CommandMessage error="Recommendations unavailable." retry={() => void refresh()} />
          : suggestions.missingLocation ? <CommandMessage error="Missing coordinates. Verify the reported location." />
          : <>
            <small>Verified {suggestions.required?.join(' or ')} · No active assignment · Distances from reported bases</small>
            {suggestions.teams.length ? <div className="gov-team-options">{suggestions.teams.map(item =>
              <label key={item.id} className="gov-team-option">
                {assignmentStates.includes(request.status) && <input type="radio" name="team" value={item.id} checked={selected === item.id}
                  disabled={busy} onChange={() => { setSelected(item.id); setConfirm(null); }} />}
                <span><strong>{item.name}</strong> · {item.qualifications.join(', ')}
                  <small>{item.source}{item.at && ' · ' + formatTime(item.at)}{item.stale && item.at && ' · Stale'}</small>
                  <small>{item.distanceMeters == null ? 'Distance unknown' : (item.distanceMeters / 1000).toFixed(2) + ' km straight line'}
                    {item.travelMinutes != null ? ' · Est. drive ' + item.travelMinutes + ' min' : ' · No route estimate'}</small></span>
              </label>)}</div> : <p>No available teams meet these requirements.</p>}
            {assignmentStates.includes(request.status) && !!suggestions.teams.length &&
              <button className="gov-button gov-primary" disabled={!team || busy} onClick={() => ask('assign')}>
                {request.status === 'assigned' ? 'Reassign team' : 'Assign team'}</button>}
          </>}
      </section>}
      {confirm && <div className="gov-confirm" role="group" aria-label="Confirm action">
        <p>{confirm.action === 'assign' ? 'Send this incident to ' + (team?.name || 'an unavailable team') + ' for acceptance?' :
          confirm.action === 'reject' ? 'Reject this incident and notify the requester?' : confirm.action === 'escalate' ? 'Flag this incident as critical?' : 'Confirm government review and notify the requester?'}</p>
        {confirm.action === 'escalate' && <label>Reason visible to requester<textarea maxLength={400} value={reason} onChange={e => setReason(e.target.value)} /></label>}
        <div className="gov-inline"><button className="gov-button gov-primary" disabled={busy || (confirm.action === 'assign' && !team) || (confirm.action === 'escalate' && !reason.trim())}
          onClick={() => void act()}>{actionLabels[confirm.action]}</button>
          <button className="gov-button" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button></div>
      </div>}
      <CommandMessage error={problem} />{message && <p role="status" className="gov-success">{message}</p>}
      {active && suggestions && <details><summary>Nearby camps with beds · {suggestions.camps.length}</summary>
        {suggestions.camps.length ? <ul className="gov-list">{suggestions.camps.map(camp => <li key={camp._id}>
          <div><strong>{camp.name}</strong>{request.selectedCamp === camp._id && ' · Preferred'}<small>{camp.capacity.available} beds · {(camp.distanceMeters! / 1000).toFixed(2)} km straight line</small></div>
        </li>)}</ul> : <p>No open verified camps with free beds within 50 km.</p>}</details>}
      <details><summary>Incident timeline & assignment history</summary><ol className="gov-timeline">
        {(request.statusHistory || []).map((entry, index) => <li key={index}><strong>{titleCase(entry.action || entry.status)}</strong>
          <span>{formatTime(entry.at)} · {titleCase(entry.actorRole)}</span>{entry.note && <p>{entry.note}</p>}</li>)}
      </ol></details>
    </>}
  </>;
  return inline ? <>{content}</> : <CommandDrawer title={id} description="Incident details and assignment" close={close}>{content}</CommandDrawer>;
}
