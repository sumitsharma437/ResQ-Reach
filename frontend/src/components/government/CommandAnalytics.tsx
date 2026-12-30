import { useCallback, useState, type FormEvent } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, Printer } from 'lucide-react';
import { getCommandSummary, getGovernmentCamps, type CommandSummary } from '../../services/governmentApi';
import { CommandMessage } from './CommandUi';
import { number, titleCase, useCommandData } from './commandData';

const chartAxis = { fontSize: 12, fill: 'var(--rq-muted)' };
const tooltipStyle = { background: 'var(--rq-panel)', borderColor: 'var(--rq-border)', color: 'var(--rq-ink)' };
const loadCampOptions = async () => (await getGovernmentCamps(new URLSearchParams({ limit: '100' }))).data;

export function CommandCharts({ summary }: { summary: CommandSummary }) {
  const daily = summary.trend.map((item) => ({ ...item, date: item.date.slice(5) }));
  const categories = summary.categories.map((item) => ({ ...item, label: titleCase(item.label) }));
  return <div className="gov-chart-grid">
    <section className="gov-panel"><div className="gov-panel-heading"><div><h2>Emergency trends</h2><p>Requests submitted by day (UTC)</p></div></div>
      {daily.length ? <>
        <div className="gov-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><LineChart data={daily}>
          <CartesianGrid vertical={false} stroke="var(--rq-border)" /><XAxis dataKey="date" tick={chartAxis} axisLine={false} />
          <YAxis width={32} tick={chartAxis} allowDecimals={false} axisLine={false} /><Tooltip contentStyle={tooltipStyle} />
          <Line type="linear" dataKey="total" name="Requests" stroke="var(--gov-chart)" strokeWidth={2.5} dot={daily.length < 12} isAnimationActive={false} />
        </LineChart></ResponsiveContainer></div>
        <details className="gov-chart-data"><summary>View daily counts</summary><ul>{summary.trend.map(({ date, total }) => <li key={date}>{date} · {number(total)}</li>)}</ul></details>
      </> : <CommandMessage empty="No requests were recorded in this period." />}</section>
    <section className="gov-panel"><div className="gov-panel-heading"><div><h2>Incident categories</h2><p>Requests by type of assistance</p></div></div>
      {categories.length ? <>
        <div className="gov-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><BarChart data={categories}>
          <CartesianGrid vertical={false} stroke="var(--rq-border)" /><XAxis dataKey="label" tick={chartAxis} axisLine={false} />
          <YAxis width={32} tick={chartAxis} allowDecimals={false} axisLine={false} /><Tooltip contentStyle={tooltipStyle} />
          <Bar dataKey="total" name="Requests" fill="var(--gov-chart)" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
        </BarChart></ResponsiveContainer></div>
        <details className="gov-chart-data"><summary>View category counts</summary><ul>{categories.map(({ label, total }) => <li key={label}>{label} · {number(total)}</li>)}</ul></details>
      </> : <CommandMessage empty="No incident categories to show for this period." />}</section>
  </div>;
}

function downloadSummary(summary: CommandSummary) {
  const occupancy = summary.occupancy;
  const rows: Array<Array<string | number>> = [
    ['Report', 'Period / category', 'Value'],
    ['Metrics', 'Active emergencies', summary.kpis.active], ['Metrics', 'Pending requests', summary.kpis.pending],
    ['Metrics', 'Resolved cases', summary.kpis.resolved], ['Metrics', 'Available responders', summary.kpis.availableResponders],
    ['Metrics', 'Open verified camps', summary.kpis.operationalCamps], ['Metrics', 'Free beds', summary.kpis.availableBeds],
    ['Capacity', 'Total beds', occupancy.total], ['Capacity', 'Occupied', occupancy.occupied], ['Capacity', 'Reserved', occupancy.reserved],
    ['Response', 'Average arrival time (minutes)', summary.response?.averageMinutes.toFixed(1) ?? 'No confirmed arrivals'],
    ['Response', 'Fastest arrival (minutes)', summary.response?.fastestMinutes.toFixed(1) ?? '—'],
    ['Response', 'Longest arrival (minutes)', summary.response?.longestMinutes.toFixed(1) ?? '—'],
    ['Response', 'Confirmed arrivals', summary.response?.samples ?? 0],
    ...summary.categories.map(({ label, total }) => ['Category', label, total]),
    ...summary.trend.map(({ date, total }) => ['Daily submissions', date, total]),
    ...summary.shortages.map(({ name, shortages }) => ['Camp shortages', name, shortages.join(', ')]),
  ];
  const csv = rows.map((row) => row.map((cell) => {
    const value = String(cell);
    return `"${(/^[\s]*[=+\-@\t\r\n]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
  }).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = `resq-operations-${summary.generatedAt.slice(0, 10)}.csv`; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CommandAnalytics() {
  const [filters, setFilters] = useState(new URLSearchParams());
  const load = useCallback(() => getCommandSummary(filters), [filters]);
  const { data: summary, loading, error, refresh } = useCommandData<CommandSummary | null>(load, null);
  const camps = useCommandData(loadCampOptions, []);
  const [formError, setFormError] = useState('');
  const filter = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const from = String(fields.get('from') ?? '');
    const to = String(fields.get('to') ?? '');
    if (from && to && from > to) { setFormError('End date must be on or after the start date.'); return; }
    setFormError('');
    setFilters(new URLSearchParams(Array.from(fields, ([key, value]) => [key, String(value)]).filter(([, value]) => value)));
  };

  return <>
    <section className="gov-panel"><div className="gov-panel-heading"><div><h2>Report filters</h2><p>Charts use the last 30 days by default. Capacity and staff figures show current records.</p></div>
      <div className="gov-inline">
        <button type="button" className="gov-button" disabled={!summary || loading || Boolean(error)} onClick={() => { if (summary) downloadSummary(summary); }}><Download aria-hidden="true" /> Export CSV</button>
        <button type="button" className="gov-button" disabled={!summary || loading || Boolean(error)} onClick={() => window.print()}><Printer aria-hidden="true" /> Print or save PDF</button>
      </div></div>
      <form className="gov-toolbar" onSubmit={filter} onReset={() => { setFilters(new URLSearchParams()); setFormError(''); }}>
        <label>From<input name="from" type="date" /></label><label>Through<input name="to" type="date" /></label>
        <label>Location<select name="camp"><option value="">All camps</option>{camps.data.map((camp) => <option key={camp._id} value={camp._id}>{camp.name}</option>)}</select></label>
        <button type="submit" className="gov-button gov-primary">Apply filters</button><button type="reset" className="gov-button">Clear</button>
      </form>
      {formError && <CommandMessage error={formError} />}
      {camps.error && <CommandMessage error="Camp filter options could not be loaded." retry={() => void camps.refresh()} />}
    </section>
    <CommandMessage loading={loading && !summary} error={error} retry={() => void refresh()} />
    {summary && <>
      <div className="gov-report-metrics">
        <section className="gov-panel"><h2>Average time to arrive</h2><strong>{summary.response ? `${number(Math.round(summary.response.averageMinutes))} min` : '—'}</strong>
          <p>{summary.response ? `From submission to arrival · ${number(summary.response.samples)} confirmed arrivals` : 'No confirmed arrivals in this period'}</p>
          {summary.response && <p>Fastest {number(Math.round(summary.response.fastestMinutes))} min · Longest {number(Math.round(summary.response.longestMinutes))} min</p>}</section>
        <section className="gov-panel"><h2>Camp occupancy</h2><strong>{summary.occupancy.total ? `${Math.round(summary.occupancy.occupied / summary.occupancy.total * 100)}%` : '—'}</strong>
          <p>{number(summary.occupancy.occupied)} people checked in · {number(summary.occupancy.reserved)} beds reserved</p></section>
        <section className="gov-panel"><h2>Responder availability</h2><strong>{number(summary.kpis.availableResponders)}</strong><p>{number(summary.kpis.verifiedResponders)} verified and active across all locations</p></section>
      </div>
      <CommandCharts summary={summary} />
      <section className="gov-panel"><div className="gov-panel-heading"><h2>Camp capacity and shortages</h2></div>
        {summary.camps.length ? <div className="gov-table-wrap"><table className="gov-table"><thead><tr><th>Camp</th><th>Occupied</th><th>Reserved</th><th>Available</th><th>Shortages</th></tr></thead>
          <tbody>{summary.camps.map((camp) => <tr key={camp.id}><th scope="row">{camp.name}</th><td>{camp.occupied} / {camp.total}</td><td>{camp.reserved || 0}</td><td>{camp.available}</td><td>{camp.shortages.map(titleCase).join(', ') || 'None reported'}</td></tr>)}</tbody>
        </table></div> : <CommandMessage empty="No open, verified camps match this view." />}
      </section>
    </>}
  </>;
}
