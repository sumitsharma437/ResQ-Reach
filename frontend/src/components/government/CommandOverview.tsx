import { Activity, ArrowUpRight, BedDouble, Inbox, UsersRound } from 'lucide-react';
import { getOverview, type CommandSummary } from '../../services/governmentApi';
import { CommandBadge, CommandMessage } from './CommandUi';
import { formatTime, number, titleCase, useCommandData } from './commandData';
import { CommandMap } from './CommandMap';

const metrics = [
  { key: 'pending', label: 'Unassigned SOS requests', icon: Inbox, section: 'requests', status: 'pending', tone: 'caution' },
  { key: 'operations', label: 'Active rescue operations', icon: Activity, section: 'requests', status: 'operations', tone: 'standard' },
  { key: 'availableResponders', label: 'Available rescue teams', icon: UsersRound, section: 'teams', status: 'available', tone: 'success' },
  { key: 'availableBeds', label: 'Available shelter beds', icon: BedDouble, section: 'camps', status: 'available', tone: 'success' },
] as const;

export function CommandOverview({ open, review, editCamp }: {
  open: (section: 'requests' | 'teams' | 'camps' | 'map' | 'alerts', options?: { status?: string; tab?: string; camp?: string; request?: string }) => void;
  review: (id: string) => void; editCamp: (id: string) => void;
}) {
  const { data, loading, error, refresh } = useCommandData<CommandSummary | null>(getOverview, null);
  return <>
    <CommandMessage loading={loading && !data} error={error} retry={() => void refresh()} />
    <div className="gov-kpi-grid">
      {metrics.map(({ key, label, icon: Icon, section, status, tone }) => <button className="gov-kpi" type="button" key={key} data-tone={tone}
        onClick={() => open(section, { status })}>
        <div><span>{label}</span><strong>{data ? number(data.kpis[key]) : '—'}</strong></div><Icon aria-hidden="true" /><ArrowUpRight className="gov-kpi-arrow" aria-hidden="true" />
      </button>)}
    </div>
    <CommandMap preview review={review} editCamp={editCamp} expand={request => open('map', { request })} />
    {data && <>
      <section className="gov-panel"><div className="gov-panel-heading"><h2>Active rescue operations</h2>
        <button className="gov-link" onClick={() => open('requests', { status: 'operations' })}>View all</button></div>
        {!data.operations.length ? <CommandMessage empty="No rescue teams currently assigned." /> :
          <div className="gov-table-wrap"><table className="gov-table"><thead><tr><th>Incident</th><th>Category</th><th>Team</th><th>Progress</th><th>Last update</th></tr></thead>
            <tbody>{data.operations.map(item => <tr key={item.requestId}>
              <th><button className="gov-link" onClick={() => review(item.requestId)}>{item.requestId}</button></th>
              <td>{titleCase(item.category)}</td><td>{item.assignedResponder?.name || 'Unknown'}</td>
              <td><CommandBadge value={item.status} /></td><td>{formatTime(item.updatedAt)}</td>
            </tr>)}</tbody></table></div>}
      </section>
      <div className="gov-overview-grid">
        <section className="gov-panel"><div className="gov-panel-heading"><h2>Critical camp shortages</h2>
          <button className="gov-link" onClick={() => open('camps', { tab: 'inventory' })}>Inventory</button></div>
          {data.shortages.length ? <ul className="gov-list">{data.shortages.slice(0, 6).map(camp => <li key={camp.id}>
            <div><strong>{camp.name}</strong><small>{camp.shortages.map(titleCase).join(', ')}</small></div>
            <button className="gov-button" onClick={() => open('camps', { tab: 'inventory', camp: camp.id })}>Review</button>
          </li>)}</ul> : <CommandMessage empty="No shortages reported at open, verified camps." />}
        </section>
        <section className="gov-panel"><div className="gov-panel-heading"><h2>Recent activity</h2></div>
          {data.activity.length ? <ul className="gov-list">{data.activity.slice(0, 6).map(event => <li key={event.kind + event.id}>
            <div><button className="gov-link" onClick={() => event.kind === 'request' ? review(event.id) : event.kind === 'camp' ? editCamp(event.id) : open('alerts')}>{event.label}</button>
              <small>{event.kind === 'camp' ? 'Camp updated' : titleCase(event.status || event.kind)} · {formatTime(event.at)}</small></div>
          </li>)}</ul> : <CommandMessage empty="No activity yet." />}
        </section>
      </div>
    </>}
  </>;
}
