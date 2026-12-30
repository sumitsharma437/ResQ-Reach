import { mapEvents } from '../../services/liveUpdates';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, ChevronRight, Layers, Maximize2, Minimize2, Plus, Search, X } from 'lucide-react';
import { closeMapReport, getCommandMap, getRecommendations, saveMapReport, type CommandMapData, type MapIncident } from '../../services/governmentApi';
import { geocodePlace, resourceLabel, CAMP_RESOURCES, type GeocodeResult } from '../../services/campApi';
import { CommandBadge, CommandDrawer, CommandMessage } from './CommandUi';
import { CommandRequestDetail } from './CommandRequests';
import { formatTime, titleCase, useCommandData } from './commandData';
import { OperationCanvas, layers, type Point, type Layer, type ViewTarget } from './OperationCanvas';

const initial: CommandMapData = { incidents: [], camps: [], reports: [], teams: [], truncated: false };
const layerKeys = Object.keys(layers) as Layer[];
const incidentLayer = (item: MapIncident): Layer => ['submitted', 'acknowledged'].includes(item.status)
  ? 'pending' : item.status === 'assigned' ? 'assigned' : 'working';
const elapsed = (value: string) => {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  return minutes < 1 ? '<1 min' : minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm';
};

function PlaceSearch({ move }: { move: (target: ViewTarget) => void }) {
  const [value, setValue] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState('');
  useEffect(() => {
    if (!submitted) return;
    const controller = new AbortController();
    const pair = submitted.split(',').map(part => part.trim() ? Number(part) : NaN);
    if (pair.length === 2 && Math.abs(pair[0]) <= 90 && Math.abs(pair[1]) <= 180) {
      move({ xy: [pair[1], pair[0]] }); setSubmitted(''); return;
    }
    geocodePlace(submitted, controller.signal).then(response => {
      setResults(response.data.slice(0, 5)); if (!response.data.length) setError('No locations found.');
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [submitted, move]);
  return <form className="gov-place" onSubmit={event => { event.preventDefault(); setSubmitted(value.trim()); }}>
    <input type="search" aria-label="Find place or coordinates" placeholder="Place or lat, lon" value={value} required minLength={2}
      onChange={e => { setValue(e.target.value); setSubmitted(''); setError(''); setResults([]); }} />
    <button className="gov-button" aria-label="Find location"><Search /></button>
    {(!!results.length || error) && <div className="gov-place-results">{error || results.map((item, i) =>
      <button type="button" key={i} onClick={() => { move({ xy: [item.longitude, item.latitude] }); setResults([]); setValue(item.label); }}>{item.label}</button>)}</div>}
  </form>;
}

export function CommandMap({ review, editCamp, preview = false, focusRequest, close, expand }: {
  review: (id: string) => void; editCamp: (id: string) => void; preview?: boolean; focusRequest?: string; close?: () => void;
  expand?: (id?: string) => void;
}) {
  const [bounds, setBounds] = useState(new URLSearchParams());
  const [enabled, setEnabled] = useState(layerKeys);
  const [priority, setPriority] = useState('');
  const [status, setStatus] = useState('');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [local, setLocal] = useState('');
  const [preferred, setPreferred] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [guide, setGuide] = useState(() => localStorage.getItem('resq-map-guide') !== 'hidden');
  const [addReport, setAddReport] = useState(false);
  const [problem, setProblem] = useState('');
  const [target, setTarget] = useState<ViewTarget>();
  const [checking, setChecking] = useState(false);
  const [showList, setShowList] = useState(false);
  const selected = focusRequest || local;
  const queue = useRef<HTMLDivElement>(null);
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const list = queue.current;
    const row = list?.querySelector<HTMLElement>('[data-selected="true"]');
    if (list && row) {
      const y = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (y < 0 || y + row.offsetHeight > list.clientHeight) list.scrollTop += y;
    }
  }, [selected]);
  const load = useCallback((signal?: AbortSignal) => {
    const query = new URLSearchParams(bounds);
    if (focusRequest) query.set('focus', focusRequest);
    return getCommandMap(query, signal);
  }, [bounds, focusRequest]);
  const { data, loading, error, refresh } = useCommandData(load, initial, mapEvents);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(draft.trim().toLowerCase()), 200);
    return () => window.clearTimeout(timer);
  }, [draft]);
  useEffect(() => {
    if (!expanded) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [expanded]);
  const incidents = useMemo(() => data.incidents.filter(item => enabled.includes(incidentLayer(item))
    && (!priority || item.urgency === priority) && (!status || item.status === status)
    && (!search || [item.category, item.requestId, item.location?.coordinates?.join(',')].join(' ').toLowerCase().includes(search))),
  [data, enabled, priority, status, search]);
  const points = useMemo(() => {
    const result: Point[] = [];
    for (const item of incidents) result.push({ id: item.requestId, layer: incidentLayer(item), critical: item.urgency === 'critical',
      title: titleCase(item.category) + ' · ' + item.requestId, xy: item.location?.coordinates });
    for (const item of data.camps) {
      const layer = item.shortages.length && enabled.includes('shortages') ? 'shortages' : 'camps';
      if (enabled.includes(layer)) result.push({ id: item._id, layer, title: item.name, xy: item.location?.coordinates });
    }
    for (const team of data.teams) {
      const layer = team.assignment ? 'busy' : 'available';
      if (enabled.includes(layer) && team.location && (!team.expiresAt || Date.parse(team.expiresAt) > clock)) {
        result.push({ id: team.id, layer, title: team.name + ' · ' + team.source, stale: team.stale, xy: team.location.coordinates });
      }
    }
    if (enabled.includes('area')) for (const area of data.reports) result.push({ id: area._id, layer: 'area', title: area.title,
      xy: area.location.coordinates, radius: area.radiusKm });
    return result.filter(p => p.xy?.length === 2 && p.xy.every(Number.isFinite));
  }, [incidents, data, enabled, clock]);

  const incident = data.incidents.find(item => item.requestId === selected);
  const camp = data.camps.find(item => item._id === selected);
  const team = data.teams.find(item => item.id === selected && (!item.expiresAt || Date.parse(item.expiresAt) > clock));
  const report = data.reports.find(item => item._id === selected);
  const dismiss = () => { setLocal(''); setProblem(''); setPreferred(''); if (focusRequest) close?.(); };
  const select = (id: string) => {
    setProblem(''); setPreferred(''); setShowList(false);
    if (!preview && data.incidents.some(item => item.requestId === id)) { setLocal(''); review(id); }
    else { if (focusRequest) close?.(); setLocal(id); }
  };
  const checkTeam = async (id: string) => {
    setChecking(true); setProblem('');
    try {
      const choices = await getRecommendations(id);
      if (!choices.teams.some(item => item.id === selected)) { setProblem('This team is not eligible for the selected incident.'); return; }
      setPreferred(selected); setLocal(''); review(id);
    } catch (cause) { setProblem((cause as Error).message); }
    finally { setChecking(false); }
  };
  const closeArea = async () => {
    if (!report || !window.confirm('Close this verified hazard report and remove it from the active map?')) return;
    try { await closeMapReport(report._id); dismiss(); await refresh(); }
    catch (cause) { setProblem((cause as Error).message); }
  };
  const panel = !!(focusRequest || camp || team || report);
  const legend = layerKeys.map(key => <label key={key} className="gov-check">
    <input type="checkbox" checked={enabled.includes(key)} onChange={e => {
      setEnabled(e.target.checked ? [...enabled, key] : enabled.filter(layer => layer !== key)); dismiss();
    }} /><i className={'gov-layer-dot gov-marker-' + key}>{layers[key][1]}</i>{layers[key][0]}</label>);

  return <section aria-label="Operations map" className={`gov-operations${preview ? ' is-preview' : ''}${expanded ? ' is-expanded' : ''}`}>
    {!preview && <div className="gov-map-bar">
      <button className="gov-button gov-list-toggle" aria-expanded={showList} onClick={() => setShowList(!showList)}>Queue ({incidents.length})</button>
      <PlaceSearch move={setTarget} />
      {bounds.size > 0 && <button className="gov-button" onClick={() => setBounds(new URLSearchParams())}>Clear bounds</button>}
      <details className="gov-layers"><summary className="gov-button"><Layers /> Layers & legend</summary><div>{legend}
        <small><i className="gov-layer-dot gov-marker-critical">!</i> Red marks critical incidents</small>
        <small>Dashed border · Stale location</small></div></details>
      <button className="gov-button" onClick={() => setAddReport(true)}><Plus /> Verified hazard</button>
      <button className="gov-button" onClick={() => setGuide(!guide)}>Map help</button>
      <button className="gov-button" aria-label={expanded ? 'Exit full screen' : 'Full screen'} onClick={() => setExpanded(!expanded)}>
        {expanded ? <Minimize2 /> : <Maximize2 />}</button>
    </div>}
    {!preview && guide && <div className="gov-guide"><span><strong>How to use this map</strong> · Select a marker or incident to review it. Acknowledge before assigning. Team pins show a verified base unless marked shared GPS. Routes are estimates.</span>
      <button className="gov-link" aria-label="Dismiss map help" onClick={() => { localStorage.setItem('resq-map-guide', 'hidden'); setGuide(false); }}><X /></button></div>}
    <CommandMessage loading={loading && !data.generatedAt} error={error} retry={() => void refresh()} />
    {data.truncated && <p className="gov-stale">Up to 250 records per layer. Zoom in and search this view to narrow results.</p>}
    <div className={`gov-map-layout${panel ? ' has-selection' : ''}${showList ? ' show-list' : ''}`}>
      <aside className="gov-queue gov-panel" aria-label="Priority incidents">
        <div className="gov-panel-heading"><h2>{preview ? 'Priority incidents' : 'Incident queue'}</h2><span>{incidents.length}</span></div>
        {!preview && <div className="gov-queue-filters">
          <input type="search" placeholder="ID, category or coordinates" aria-label="Search incident queue" value={draft} onChange={e => setDraft(e.target.value)} />
          <select aria-label="Filter by urgency" value={priority} onChange={e => setPriority(e.target.value)}>
            <option value="">All priorities</option>{['critical', 'high', 'normal'].map(key => <option key={key} value={key}>{titleCase(key)}</option>)}</select>
          <select aria-label="Filter by status" value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All statuses</option>{['submitted', 'acknowledged', 'assigned', 'accepted', 'en_route', 'arrived', 'in_progress'].map(key => <option key={key} value={key}>{titleCase(key)}</option>)}</select>
        </div>}
        <div className="gov-queue-scroll" ref={queue}>
          {!incidents.length && !loading && !error && <CommandMessage empty={data.incidents.length ? 'No incidents match these filters.' : 'No active incidents in this area.'} />}
          {incidents.map(item => <article key={item.requestId} className="gov-queue-item" data-selected={item.requestId === selected}>
            <button className="gov-incident" onClick={() => select(item.requestId)} aria-pressed={selected === item.requestId}>
              <span><strong>{titleCase(item.category)}</strong><CommandBadge value={item.urgency} /></span>
              <small>{item.requestId}</small>
              <span>{item.location?.coordinates?.length === 2 ? item.location.coordinates.slice().reverse().map(n => n.toFixed(4)).join(', ') : 'Location unavailable'}</span>
              <small>{titleCase(item.status)} · {elapsed(item.createdAt)} {incidentLayer(item) === 'pending' ? 'waiting' : 'since report'}</small>
            </button>
            {preview ? <button className="gov-link" onClick={() => review(item.requestId)}>{item.status === 'acknowledged' ? 'Assign' : 'Review'} <ChevronRight /></button> : null}
          </article>)}
        </div>
      </aside>
      <div className="gov-map-surface gov-panel">
        {preview && <div className="gov-panel-heading"><h2>Operations map</h2>
          <button className="gov-link" onClick={() => expand?.(incident?.requestId)}>Open map <ArrowUpRight /></button></div>}
        <OperationCanvas points={points} selected={selected} select={select} region={data.region} target={target} preview={preview} searchArea={setBounds} />
        {preview ? <div className="gov-mini-legend">{points.some(point => point.critical) && <span><i className="gov-layer-dot gov-marker-critical">!</i>Critical</span>}
          {layerKeys.filter(key => points.some(point => point.layer === key)).map(key => <span key={key}>
          <i className={'gov-layer-dot gov-marker-' + key}>{layers[key][1]}</i>{layers[key][0]}</span>)}
          {!points.length && <span>No mapped records</span>}</div>
          : <div className="gov-map-foot"><span>{data.region?.code || 'All regions'} · {points.length} mapped</span><span>Updated {formatTime(data.generatedAt)}</span></div>}
      </div>
      {panel && <aside className="gov-selection gov-panel" key={selected} aria-label="Selected record">
        <div className="gov-panel-heading"><h2>{camp?.name || report?.title || team?.name || selected}</h2>
          <button className="gov-button" aria-label="Close details" onClick={dismiss}><X /></button></div>
        {focusRequest && <CommandRequestDetail key={focusRequest} id={focusRequest} close={dismiss} inline preferredTeam={preferred} />}
        {camp && <>
          <div><CommandBadge value={camp.operationalStatus} /> {camp.address}</div>
          <p>{camp.capacity.total - camp.capacity.available - (camp.capacity.reserved || 0)} occupied · {camp.capacity.reserved || 0} reserved · {camp.capacity.total} total beds</p>
          <strong>{camp.capacity.available} beds free</strong>
          <ul className="gov-list">{CAMP_RESOURCES.map(key => <li key={key}>{titleCase(key)} · {resourceLabel(camp.resources?.[key])}</li>)}</ul>
          <p>Power · {titleCase(camp.power?.status || 'unknown')}</p>
          <p>Shortages · {camp.shortages.join(', ') || 'None reported'}</p>
          <p>{[camp.contact?.phone, camp.contact?.email].filter(Boolean).join(' · ') || 'No contact supplied'}</p>
          <small>Verified {formatTime(camp.verifiedAt)} · Updated {formatTime(camp.lastUpdated)}</small>
          <button className="gov-button" onClick={() => editCamp(camp._id)}>Manage camp</button>
        </>}
        {team && <>
          <div><CommandBadge value={team.assignment ? 'assigned' : 'active'}>{team.assignment ? 'Busy' : 'Available'}</CommandBadge></div>
          <p>Verified · {team.qualifications.join(', ')}</p>
          <p>{team.source}</p><small>{formatTime(team.at)}{team.stale && ' · Stale location'}</small>
          {team.assignment ? <button className="gov-button" onClick={() => review(team.assignment!)}>Review {team.assignment}</button> :
            incidents.filter(item => item.status === 'acknowledged').length ? <>
              <h3>Check assignment eligibility</h3>
              {incidents.filter(item => item.status === 'acknowledged').map(item => <button key={item.requestId} disabled={checking} className="gov-button"
                onClick={() => void checkTeam(item.requestId)}>{titleCase(item.category)} · {item.requestId}</button>)}
            </> : <p>Acknowledge a pending incident to check eligibility.</p>}
        </>}
        {report && <><p>{report.source}</p><small>{report.radiusKm} km radius · {formatTime(report.updatedAt)}</small>
          {!preview && <button className="gov-button" onClick={() => void closeArea()}>Close report</button>}</>}
        <CommandMessage error={problem} />
      </aside>}
    </div>
    {addReport && <MapReportForm close={() => setAddReport(false)} saved={(id, xy) => {
      setAddReport(false); dismiss(); setLocal(id); setTarget({ xy }); setBounds(new URLSearchParams());
      if (!enabled.includes('area')) setEnabled([...enabled, 'area']);
    }} />}
  </section>;
}

function MapReportForm({ close, saved }: { close: () => void; saved: (id: string, xy: [number, number]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!window.confirm('Add this verified hazard to the government map?')) return;
    setBusy(true); setError('');
    const data = new FormData(event.currentTarget);
    const latitude = Number(data.get('latitude'));
    const longitude = Number(data.get('longitude'));
    try {
      const { data: report } = await saveMapReport({ kind: 'area', title: data.get('title'), source: data.get('source'), latitude, longitude, radiusKm: Number(data.get('radius')) });
      saved(report.id, [longitude, latitude]);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  return <CommandDrawer title="Record a verified hazard" description="Only government officers can see this report." close={close}>
    <form className="gov-form" onSubmit={submit}>
      <label>Area name<input name="title" required maxLength={120} /></label>
      <div className="gov-form-grid"><label>Latitude<input name="latitude" required type="number" step="any" min={-90} max={90} /></label>
        <label>Longitude<input name="longitude" required type="number" step="any" min={-180} max={180} /></label>
        <label>Radius in km<input name="radius" required type="number" step="any" min={0.1} max={250} /></label></div>
      <label>Verification source or report reference<input name="source" required maxLength={250} /></label>
      <CommandMessage error={error} /><button className="gov-button gov-primary" disabled={busy}>Save verified report</button>
    </form>
  </CommandDrawer>;
}
