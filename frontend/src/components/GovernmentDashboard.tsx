import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Bell, Building2, ChartNoAxesCombined, ChevronDown, ChevronRight, ClipboardList, House,
  LogOut, MapPinned, Menu, Moon, RadioTower, Search, Settings, ShieldCheck, Sun, UsersRound } from 'lucide-react';
import { useAuth } from './AuthContext';
import { useIsMobile } from './ui/use-mobile';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu';
import { CampShelterManagerPanel } from './CampShelterManagerPanel';
import { getCheckoutNotices } from '../services/emergencyRequestApi';
import { backendApiService } from '../services/backendApiService';
import { useLiveData } from '../services/useLiveData';
import { searchCommand, type CommandSearchResult } from '../services/governmentApi';
import { campEvents, observeUpdates, type ConnectionState } from '../services/liveUpdates';
import { CommandSync, formatTime, useCommandData } from './government/commandData';
import { CommandAlerts } from './government/CommandAlerts';
import { CommandCampDetail, CommandCamps } from './government/CommandCamps';
import { CommandRequestDetail, CommandRequests } from './government/CommandRequests';
import { CommandResponderDetail, CommandResponders } from './government/CommandResponders';
import { CommandBadge, CommandDrawer, CommandMessage } from './government/CommandUi';
import './government/government.css';

const Overview = lazy(() => import('./government/CommandOverview').then((module) => ({ default: module.CommandOverview })));
const OperationsMap = lazy(() => import('./government/CommandMap').then((module) => ({ default: module.CommandMap })));
const Analytics = lazy(() => import('./government/CommandAnalytics').then((module) => ({ default: module.CommandAnalytics })));

const groups = [
  { name: 'Operations', links: [
    ['overview', 'Overview', House], ['map', 'Operations Map', MapPinned], ['requests', 'SOS & Incidents', ClipboardList],
    ['teams', 'Rescue Teams', UsersRound], ['camps', 'Relief Camps', Building2],
  ] },
  { name: 'Administration', links: [
    ['alerts', 'Alerts', RadioTower], ['reports', 'Analytics', ChartNoAxesCombined], ['settings', 'Settings', Settings],
  ] },
] as const;
type NavLink = (typeof groups)[number]['links'][number];
type Section = NavLink[0];
const sections = groups.flatMap<NavLink>(({ links }) => [...links]);
type View = { section: Section; status?: string; request?: string; camp?: string; responder?: string; focus?: string; tab?: string; query?: string };
type ViewOptions = Omit<View, 'section'>;
const optionKeys = ['status', 'request', 'camp', 'responder', 'focus', 'tab', 'query'] as const;
type OpenSection = (section: Section, options?: ViewOptions) => void;
const readView = (): View => {
  const params = new URLSearchParams(window.location.search);
  const legacy = params.get('section');
  if (legacy === 'resources') { params.set('section', 'camps'); params.set('tab', 'inventory'); }
  if (legacy === 'volunteers') params.set('section', 'teams');
  if (legacy === 'rescue') {
    if (['checkout', 'shelters'].includes(params.get('tab') || '')) params.set('section', 'camps');
    else { params.set('section', 'requests'); params.set('status', 'operations'); }
  }
  const section = sections.find(([key]) => key === params.get('section'))?.[0] ?? (window.location.pathname === '/relief-camps/manage' ? 'camps' : 'overview');
  return { section, ...Object.fromEntries(optionKeys.map((key) => [key, params.get(key) || undefined])) };
};

const loadBadge = () => backendApiService.get<{ unreadCount: number }>('/notifications?view=unread');
const inboxEvents = ['notifications_updated'];

function CommandSearch({ query, close, open }: { query: string; close: () => void; open: OpenSection }) {
  const [results, setResults] = useState<CommandSearchResult[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResults(null); setError('');
    searchCommand(query, controller.signal).then(setResults).catch((cause: Error) => {
      if (!controller.signal.aborted) setError(cause.message);
    });
    return () => controller.abort();
  }, [query, revision]);
  return <CommandDrawer title="Command centre search" description={`Requests, camps and responders matching “${query}”.`} close={close}>
    <CommandMessage loading={!results && !error} error={error} retry={() => setRevision(revision + 1)} empty={results?.length === 0 ? 'No matching records.' : undefined} />
    <ul className="gov-list">{results?.map((result) => <li key={`${result.kind}-${result.id}`}>
      <div><strong>{result.title}</strong><small>{result.detail}</small></div><CommandBadge value={result.kind} />
      <button type="button" className="gov-button" onClick={() => {
        if (result.kind === 'request') open('requests', { request: result.id });
        if (result.kind === 'camp') open('camps', { camp: result.id });
        if (result.kind === 'responder') open('teams', { responder: result.id });
        close();
      }}>Open</button>
    </li>)}</ul>
  </CommandDrawer>;
}

function CheckoutNotices() {
  const { data, loading, error, refresh } = useCommandData(getCheckoutNotices, [], campEvents);
  return <section className="gov-panel" aria-label="Checkout notices"><div className="gov-panel-heading"><div><h2>Checkout notices</h2>
    <p>Centers report planned checkouts and confirm physical departures here.</p></div></div>
    <CommandMessage loading={loading && !data.length} error={error} retry={() => void refresh()} empty={!data.length ? 'No checkout notices yet.' : undefined} />
    {data.length > 0 && <div className="gov-table-wrap"><table className="gov-table"><thead><tr><th>Center</th><th>Reference</th><th>People</th><th>Notice time</th><th>Departure</th></tr></thead>
      <tbody>{data.map((item) => <tr key={item.reference}><th scope="row">{item.center || 'Relief center'}</th><td>{item.reference}</td><td>{item.people}</td>
        <td>{formatTime(item.notifiedAt)}</td><td>{item.departedAt ? formatTime(item.departedAt) : <CommandBadge value="pending">Awaiting departure</CommandBadge>}</td></tr>)}</tbody></table></div>}
  </section>;
}

interface GovernmentDashboardProps {
  onLogout: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function GovernmentDashboard({ onLogout, theme, onToggleTheme }: GovernmentDashboardProps) {
  const { user } = useAuth();
  const mobile = useIsMobile();
  const [view, setView] = useState(readView);
  const [notices, setNotices] = useState(() => new URLSearchParams(location.search).get('section') === 'notifications');
  const [synced, setSynced] = useState(0);
  const [tablet, setTablet] = useState(() => window.innerWidth < 1180);
  useEffect(() => {
    const resize = () => { setTablet(window.innerWidth < 1180); setSidebarOverride(null); };
    const breakpoint = window.matchMedia('(max-width: 1179px)');
    breakpoint.addEventListener('change', resize);
    return () => breakpoint.removeEventListener('change', resize);
  }, []);
  const [sidebarOverride, setSidebarOverride] = useState<boolean | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [online, setOnline] = useState(() => navigator.onLine);
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const sidebarOpen = sidebarOverride ?? (!mobile && !tablet);
  const title = sections.find(([key]) => key === view.section)?.[1] || 'Overview';
  useEffect(() => observeUpdates([], () => {}, true, setConnection), []);
  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    const back = () => { setView(readView()); if (mobile) setSidebarOverride(false); };
    window.addEventListener('online', updateOnline); window.addEventListener('offline', updateOnline); window.addEventListener('popstate', back);
    return () => { window.removeEventListener('online', updateOnline); window.removeEventListener('offline', updateOnline); window.removeEventListener('popstate', back); };
  }, [mobile]);

  const navigate = (section: Section, options: ViewOptions = {}, replace = false, scroll = true) => {
    const next = { ...options, section };
    const params = new URLSearchParams({ section });
    for (const key of optionKeys) if (options[key]) params.set(key, options[key]!);
    const path = `/government/dashboard?${params}`;
    if (`${window.location.pathname}${window.location.search}` !== path) {
      if (replace) window.history.replaceState(window.history.state, '', path);
      else window.history.pushState({ resqBack: true }, '', path);
    }
    setView(next);
    if (mobile && scroll) setSidebarOverride(false);
    if (scroll) window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const showRequest = (request: string) => navigate(view.section, { ...view, request, camp: undefined, responder: undefined }, false, false);
  const showCamp = (camp: string) => navigate(view.section, { ...view, camp, request: undefined, responder: undefined }, false, false);
  const showResponder = (responder: string) => navigate(view.section, { ...view, responder, camp: undefined, request: undefined }, false, false);
  const closeDetail = () => navigate(view.section, { ...view, request: undefined, focus: undefined, camp: undefined, responder: undefined }, true, false);
  const find = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (search.trim().length >= 2) setSubmittedSearch(search.trim()); };

  return <CommandSync.Provider value={setSynced}>
    <div className={`gov-shell${sidebarOpen ? ' has-sidebar' : ''}`}>
      <aside className="gov-sidebar" id="government-navigation" aria-label="Government navigation" hidden={mobile && !sidebarOpen}>
        <div className="gov-brand"><img src={`${import.meta.env.BASE_URL}resq-logo.svg`} width="32" height="34" alt="" />
          <span><strong>ResQ-Reach</strong><small>Command Centre</small></span></div>
        <nav aria-label="Command centre sections">
          {groups.map(({ name, links }) => <div className="gov-nav-group" key={name}><p>{name}</p>
            {links.map(([key, label, Icon]) => <button type="button" key={key} title={sidebarOpen ? undefined : label} aria-label={label} aria-current={view.section === key ? 'page' : undefined}
              onClick={() => navigate(key)}><Icon aria-hidden="true" /><span>{label}</span></button>)}
          </div>)}
        </nav>
      </aside>
      <div className="gov-workspace">
        <header className="gov-topbar">
          <div className="gov-topbar-title">
            <button className="gov-button gov-icon-button" type="button" aria-label={sidebarOpen ? 'Collapse navigation' : 'Expand navigation'}
              aria-expanded={sidebarOpen} aria-controls="government-navigation" onClick={() => setSidebarOverride(!sidebarOpen)}><Menu aria-hidden="true" /></button>
            <div><nav className="gov-breadcrumb" aria-label="Breadcrumb"><button type="button" onClick={() => navigate('overview')}>Command Centre</button><ChevronRight aria-hidden="true" /><span aria-current="page">{title}</span></nav>
              <h1>{title}</h1></div>
          </div>
          <form className="gov-search" role="search" onSubmit={find}><label htmlFor="gov-search">Search command centre</label>
            <input id="gov-search" type="search" placeholder={tablet && !mobile ? "Search records" : "Request ID, camp, responder"} minLength={2} maxLength={80} value={search} onChange={(event) => setSearch(event.target.value)} />
            <button type="submit" className="gov-button gov-icon-button" aria-label="Search"><Search aria-hidden="true" /></button>
          </form>
          <CommandTopActions connection={online ? connection : 'offline'} synced={synced} notifications={() => setNotices(true)} name={user?.name || 'Government officer'}
            onLogout={onLogout} theme={theme} onToggleTheme={onToggleTheme} settings={() => navigate('settings')} />
        </header>
        <main className="gov-main" aria-label={title}>
          {(!online || connection === 'reconnecting') && <p className="gov-stale" role="status">{online ? 'Reconnecting · Polling for updates' : 'Offline · Displaying the last available data'}. Confirm current information before acting.</p>}
          <Suspense fallback={<CommandMessage loading />}>
            {view.section === 'overview' && <Overview open={navigate} review={showRequest} editCamp={showCamp} />}
            {view.section === 'map' && <OperationsMap review={showRequest} editCamp={showCamp} focusRequest={view.request || view.focus} close={closeDetail} />}
            {view.section === 'requests' && <CommandRequests key={`${view.status}-${view.query}`} status={view.status} query={view.query} review={showRequest} />}
            {view.section === 'camps' && <>
              <div className="gov-subnav" aria-label="Relief camp views">
                {[['directory', 'Directory'], ['inventory', 'Inventory'], ['shelters', 'Shelter requests'], ['checkout', 'Checkout notices']].map(([key, label]) => <button type="button" className="gov-button"
                  key={key} aria-pressed={(view.tab || 'directory') === key} onClick={() => navigate('camps', { tab: key })}>{label}</button>)}
              </div>
              {view.tab === 'shelters' ? <CampShelterManagerPanel /> : view.tab === 'checkout' ? <CheckoutNotices />
                : <CommandCamps key={view.status || 'all'} status={view.status} edit={showCamp} resources={view.tab === 'inventory'} />}
            </>}
            {view.section === 'teams' && <CommandResponders key={view.status || 'all'} edit={showResponder} availableOnly={view.status === 'available'} />}
            {view.section === 'alerts' && <CommandAlerts alerts key="alerts" />}
            {view.section === 'reports' && <Analytics />}
            {view.section === 'settings' && <section className="gov-panel gov-settings"><h2>Officer profile</h2>
              <dl className="gov-facts"><div><dt>Account name</dt><dd>{user?.name || 'Government officer'}</dd></div><div><dt>Role</dt><dd>Government</dd></div>
                {!!user?.employeeId && <div><dt>Officer ID</dt><dd>{user.employeeId}</dd></div>}</dl>
              <h2>Appearance</h2><button className="gov-button" type="button" onClick={onToggleTheme}>Use {theme === 'dark' ? 'light' : 'dark'} theme</button>
            </section>}
          </Suspense>
        </main>
      </div>
      {submittedSearch && <CommandSearch query={submittedSearch} open={navigate} close={() => setSubmittedSearch('')} />}
      {notices && <CommandDrawer title="Notifications" description="Your operational inbox" close={() => setNotices(false)}><CommandAlerts /></CommandDrawer>}
      {view.section !== 'map' && view.request && <CommandRequestDetail key={view.request} id={view.request} close={closeDetail}
        showOnMap={(request) => navigate('map', { request })} />}
      {view.camp && <CommandCampDetail key={view.camp} id={view.camp} resources={view.tab === 'inventory'} close={closeDetail} />}
      {view.responder && <CommandResponderDetail key={view.responder} id={view.responder} close={closeDetail} review={(request) => navigate('requests', { request })} />}
    </div>
  </CommandSync.Provider>;
}

function CommandTopActions({ synced, connection, notifications, name, onLogout, theme, onToggleTheme, settings }: {
  synced: number; connection: ConnectionState | 'offline'; notifications: () => void; name: string; onLogout: () => void;
  theme: 'light' | 'dark'; onToggleTheme: () => void; settings: () => void;
}) {
  const { data, error } = useLiveData(loadBadge, inboxEvents, null);
  const unread = data?.unreadCount;
  return <div className="gov-top-actions">
    <span className="gov-live" data-connection={connection} role="status"><span />{connection === 'live' ? 'Live' : connection === 'offline' ? 'Offline' : connection === 'connecting' ? 'Connecting' : 'Reconnecting'}</span>
    <span className="gov-clock">{error ? 'Sync delayed' : synced ? 'Synced ' + new Date(synced).toLocaleTimeString('en-GB') : 'Syncing…'}</span>
    <button type="button" className="gov-button gov-icon-button gov-notice-button" aria-label={typeof unread === 'number' ? `Notifications, ${unread} unread` : 'Notifications'} onClick={notifications}>
      <Bell aria-hidden="true" />{Boolean(unread) && <span>{unread! > 99 ? '99+' : unread}</span>}</button>
    <button type="button" className="gov-button gov-icon-button" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} onClick={onToggleTheme}>
      {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}</button>
    <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="gov-button gov-officer" aria-label="Officer menu"><ShieldCheck aria-hidden="true" />
      <span>{name}</span><ChevronDown aria-hidden="true" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="gov-officer-menu"><DropdownMenuItem onSelect={settings}><Settings aria-hidden="true" /> Profile and settings</DropdownMenuItem>
        <DropdownMenuItem onSelect={onLogout}><LogOut aria-hidden="true" /> Logout</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
  </div>;
}
