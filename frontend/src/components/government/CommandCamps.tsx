import { campEvents } from '../../services/liveUpdates';
import { useCallback, useState, type FormEvent } from 'react';
import { Plus, Search } from 'lucide-react';
import { CAMP_RESOURCES, CAMP_ALLOCATIONS, allocationLabels, resourceLabel, type ReliefCamp } from '../../services/campApi';
import { getCommandResponders, getGovernmentCamps, saveGovernmentCamp, type CommandResponder } from '../../services/governmentApi';
import { backendApiService } from '../../services/backendApiService';
import { CampReadiness } from '../CampReadiness';
import { CommandBadge, CommandDrawer, CommandMessage, CommandPages } from './CommandUi';
import { formatTime, titleCase, useCommandData } from './commandData';

const initial = { data: [] as ReliefCamp[], meta: undefined };
const resourceStatuses = ['unknown', 'available', 'limited', 'unavailable'];
const occupancy = (camp: ReliefCamp) => Math.max(0, camp.capacity.total - camp.capacity.available - (camp.capacity.reserved ?? 0));

type LegacyCenter = { id: string; kind: string; name: string; address: string; contact_number: string; status: string; capacity: number; checked_in_occupancy: number; available_capacity: number; last_updated: string };
const loadLegacy = async () => (await backendApiService.get<LegacyCenter[]>('/centers')).filter(({ kind }) => kind === 'legacy');

function LegacyCenters() {
  const { data, loading, error, refresh } = useCommandData(loadLegacy, []);
  return <section className="gov-panel"><h2>Legacy center directory</h2>
    <CommandMessage loading={loading && !data.length} error={error} retry={() => void refresh()} empty={!data.length ? 'No legacy centers are registered.' : undefined} />
    {data.length > 0 && <div className="gov-table-wrap"><table className="gov-table"><thead><tr><th>Center</th><th>Status</th><th>Capacity</th><th>Occupied</th><th>Beds free</th><th>Contact</th><th>Updated</th></tr></thead>
      <tbody>{data.map((center) => <tr key={center.id}><th scope="row">{center.name}<small>{center.address}</small></th><td><CommandBadge value={center.status} /></td><td>{center.capacity}</td>
        <td>{center.checked_in_occupancy}</td><td>{center.available_capacity}</td><td>{center.contact_number ? <a href={`tel:${encodeURIComponent(center.contact_number)}`}>{center.contact_number}</a> : '—'}</td><td>{formatTime(center.last_updated)}</td></tr>)}</tbody></table></div>}
  </section>;
}

export function CommandCamps({ edit, resources = false, status = '' }: { edit: (id: string) => void; resources?: boolean; status?: string }) {
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [legacy, setLegacy] = useState(false);
  const [campStatus, setCampStatus] = useState(status);
  const load = useCallback(() => getGovernmentCamps(new URLSearchParams({ page: String(page), limit: '20', q: query, status: campStatus })), [page, query, campStatus]);
  const { data, loading, error, refresh } = useCommandData(load, initial, campEvents);
  const total = data.meta?.total ?? data.data.length;

  return <>
    <section className="gov-panel">
      <div className="gov-panel-heading"><h2>{resources ? 'Camp inventory' : 'Relief camp directory'}</h2>
        <div className="gov-inline">{!resources && <button type="button" className="gov-button gov-primary" onClick={() => edit('new')}><Plus aria-hidden="true" /> Add camp</button>}
          {!resources && <button type="button" className="gov-button" aria-expanded={legacy} onClick={() => setLegacy(!legacy)}>Legacy centers</button>}</div>
      </div>
      <form className="gov-toolbar" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(draft.trim()); }}>
        <label>Camp search<input type="search" placeholder="Name, address or camp ID" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={80} /></label>
        <button type="submit" className="gov-button"><Search aria-hidden="true" /> Search</button>
        <label>Availability<select value={campStatus} onChange={(event) => { setPage(1); setCampStatus(event.target.value); }}>
          <option value="">All camps</option><option value="operational">Open and verified</option><option value="available">Open with beds available</option>
        </select></label>
      </form>
      <CommandMessage loading={loading && !data.data.length} error={error} retry={() => void refresh()} empty={!data.data.length ? 'No camps match this search.' : undefined} />
      {data.data.length > 0 && <div className="gov-table-wrap"><table className="gov-table">
        <thead><tr><th>Camp</th><th>Status</th>{resources ? <><th>Food</th><th>Water</th><th>Medicine</th><th>Shelter supplies</th><th>Power</th></> : <><th>Total beds</th><th>Occupied</th><th>Reserved</th><th>Free</th></>}
          <th>Updated</th><th>Action</th></tr></thead>
        <tbody>{data.data.map((camp) => <tr key={camp._id}>
          <th scope="row">{camp.name}<small>{camp.address}</small></th>
          <td><div className="gov-badge-pair"><CommandBadge value={camp.verificationStatus} /><CommandBadge value={camp.operationalStatus} /></div></td>
          {resources ? <>{CAMP_RESOURCES.map((item) => <td key={item}>{resourceLabel(camp.resources?.[item])}</td>)}<td>{camp.power ? titleCase(camp.power.status) : 'Not reported'}</td></>
            : <><td>{camp.capacity.total}</td><td>{occupancy(camp)}</td><td>{camp.capacity.reserved ?? 0}</td><td>{camp.capacity.available}</td></>}
          <td>{formatTime(camp.lastUpdated)}</td><td><button type="button" className="gov-button" aria-label={`Edit ${camp.name}`} onClick={() => edit(camp._id)}>{resources ? 'Update stock' : 'Open camp'}</button></td>
        </tr>)}</tbody></table></div>}
      {(page > 1 || total > 20) && <CommandPages page={page} total={total} limit={20} setPage={setPage} busy={loading} />}
    </section>
    {legacy && <LegacyCenters />}
  </>;
}

function CampEditor({ camp, managers, inventory, close }: { camp?: ReliefCamp; managers: CommandResponder[]; inventory: boolean; close: () => void }) {
  const [original] = useState(camp);
  const [draft, setDraft] = useState<object | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const prepare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('');
    const values = new FormData(event.currentTarget);
    const field = (key: string) => String(values.get(key) ?? '').trim();
    const amount = (key: string) => field(key) === '' ? null : Number(field(key));
    if (inventory) {
      setDraft({ expectedLastUpdated: original?.lastUpdated, resources: Object.fromEntries(CAMP_RESOURCES.map((resource) => [resource, {
        status: field(`${resource}-status`), quantity: amount(`${resource}-quantity`), unit: field(`${resource}-unit`) || null,
        ...(resource === 'water' ? { storageCapacity: amount('water-storage') } : {}),
        ...(['water', 'food'].includes(resource) ? { dailyUse: amount(`${resource}-daily`) } : {}),
      }])), admissionAllocations: Object.fromEntries(CAMP_ALLOCATIONS.filter((item) => field(`${item}-allocation`) !== '').map((item) => [item, amount(`${item}-allocation`)])),
      power: { status: field('power-status'), backupHours: amount('backup-hours') } });
      return;
    }
    setDraft({ name: field('name'), address: field('address'), location: { coordinates: [amount('longitude'), amount('latitude')] },
      contact: { phone: field('phone'), email: field('email') }, capacity: { total: amount('capacity'), ...(original ? { occupied: amount('occupied') } : {}) },
      ...(original ? { expectedLastUpdated: original.lastUpdated, manager: field('manager') || null,
        operationalStatus: field('operationalStatus'), verificationStatus: field('verificationStatus'), verificationNotes: field('verificationNotes') } : {}),
    });
  };

  const save = async () => {
    if (!draft || busy) return;
    setBusy(true); setError('');
    try { await saveGovernmentCamp(original?._id, draft); close(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Camp changes could not be saved.'); setDraft(null); }
    finally { setBusy(false); }
  };
  const statusOptions = resourceStatuses.map((status) => <option key={status} value={status}>{titleCase(status)}</option>);

  return <>
    {original && <CampReadiness camp={original} />}
    <form className="gov-form" onSubmit={prepare}>
      <fieldset className="gov-form-grid" disabled={busy}>
        {inventory ? <>
          {CAMP_RESOURCES.map((resource) => <fieldset key={resource} className="gov-stock-fields"><legend>{titleCase(resource)}</legend>
            <label>Status<select name={`${resource}-status`} defaultValue={original?.resources?.[resource]?.status || 'unknown'}>{statusOptions}</select></label>
            <label>Stock<input name={`${resource}-quantity`} type="number" min={0} step={1} defaultValue={original?.resources?.[resource]?.quantity ?? ''} /></label>
            <label>Unit<input name={`${resource}-unit`} maxLength={30} defaultValue={original?.resources?.[resource]?.unit ?? ''} /></label>
            {(['food', 'water'] as const).some((item) => item === resource) && <label>Daily use<input name={`${resource}-daily`} type="number" min="0.01" step="any" defaultValue={original?.resources?.[resource]?.dailyUse ?? ''} /></label>}
            {resource === 'water' && <label>Storage capacity<input name="water-storage" type="number" min="0" defaultValue={original?.resources?.water?.storageCapacity ?? ''} /></label>}
            {resource !== 'shelter' && <label>{allocationLabels[resource]} for arrivals<input name={`${resource}-allocation`} type="number" min={0} defaultValue={original?.admissionAllocations?.[resource] ?? ''} /></label>}
          </fieldset>)}
          <label>Power status<select name="power-status" defaultValue={original?.power?.status || 'unknown'}>{statusOptions}</select></label>
          <label>Backup hours<input name="backup-hours" type="number" min={0} step="any" defaultValue={original?.power?.backupHours ?? ''} /></label>
        </> : <>
          <label>Camp name<input name="name" required maxLength={160} defaultValue={original?.name} /></label>
          <label>Address<input name="address" required maxLength={500} defaultValue={original?.address} /></label>
          <label>Latitude<input name="latitude" type="number" step="any" min={-90} max={90} required defaultValue={original?.location.coordinates[1]} /></label>
          <label>Longitude<input name="longitude" type="number" step="any" min={-180} max={180} required defaultValue={original?.location.coordinates[0]} /></label>
          <label>Phone<input name="phone" type="tel" maxLength={40} defaultValue={original?.contact.phone} /></label>
          <label>Email<input name="email" type="email" maxLength={254} defaultValue={original?.contact.email} /></label>
          <label>Total bed capacity<input name="capacity" type="number" min={0} required defaultValue={original?.capacity.total} /></label>
          {original && <>
            <label>Occupied beds<input name="occupied" type="number" min={0} required defaultValue={occupancy(original)} /></label>
            <label>Camp manager<select name="manager" defaultValue={original.manager || ''}><option value="">Unassigned</option>
              {original.manager && !managers.some((manager) => manager.id === original.manager) && <option value={original.manager}>Current manager</option>}
              {managers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            <label>Operational status<select name="operationalStatus" defaultValue={original.operationalStatus}>
              {['open', 'closed', 'unknown'].map((item) => <option key={item} value={item}>{titleCase(item)}</option>)}
            </select></label>
            <label>Verification<select name="verificationStatus" defaultValue={original.verificationStatus}>
              {['unverified', 'pending', 'verified', 'rejected'].map((item) => <option key={item} value={item}>{titleCase(item)}</option>)}
            </select></label>
            <label>Verification notes<textarea name="verificationNotes" maxLength={1000} defaultValue={original.verification?.notes} /></label>
          </>}
        </>}
      </fieldset>
      <CommandMessage error={error} />
      {draft ? <div className="gov-confirm"><p>Confirm these updates to the shared relief camp record.</p>
        <div className="gov-inline"><button className="gov-button gov-primary" type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Confirm changes'}</button>
          <button className="gov-button" type="button" disabled={busy} onClick={() => setDraft(null)}>Keep editing</button></div>
      </div> : <button className="gov-button gov-primary" type="submit">Review changes</button>}
    </form>
  </>;
}

export function CommandCampDetail({ id, resources, close }: { id: string; resources: boolean; close: () => void }) {
  const load = useCallback(async () => {
    if (id === 'new') return { managers: [] as CommandResponder[], camp: undefined };
    const [response, managers] = await Promise.all([getGovernmentCamps(new URLSearchParams({ id, limit: '1' })), resources ? Promise.resolve([]) : getCommandResponders()]);
    return { camp: response.data[0], managers };
  }, [id, resources]);
  const { data, error, loading, refresh } = useCommandData<{ camp?: ReliefCamp; managers: CommandResponder[] }>(load, { managers: [] });
  const isNew = id === 'new';
  return <CommandDrawer title={data.camp?.name || (isNew ? 'Add a relief camp' : 'Relief camp')} close={close}
    description={resources ? 'Update actual stock, stock reports and remaining arrival allocations.' : 'Camp location, bed capacity and verification.'}>
    <CommandMessage loading={loading && !isNew && !data.camp} error={error} retry={() => void refresh()}
      empty={!isNew && !data.camp ? 'Camp could not be found.' : undefined} />
    {(data.camp || isNew) && <CampEditor key={id} camp={data.camp} inventory={resources} managers={data.managers} close={close} />}
  </CommandDrawer>;
}
