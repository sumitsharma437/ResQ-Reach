import { BedDouble, MapPinned, Phone } from 'lucide-react';
import { getManagedCamps } from '../services/campApi';
import { useLiveData } from '../services/useLiveData';
import { CampReadiness } from './CampReadiness';

const campEvents = ['camp_updated'];
const loadCamps = async () => (await getManagedCamps()).data;

export function CampAvailabilityPanel({ onManage }: { onManage: () => void }) {
  const { data, loading, error, refresh } = useLiveData(loadCamps, campEvents, [], true);
  return (
    <section className="phase05-responder-panel" aria-labelledby="managed-camp-capacity-title">
      <div className="phase05-admin-toolbar">
        <div><h2 id="managed-camp-capacity-title"><BedDouble aria-hidden="true" /> Camp availability</h2>
          <p>Bed and resource counts from the same verified camp records used by the citizen map.</p></div>
        <div className="citizen-actions">
          <button type="button" className="phase04-secondary-button" onClick={() => void refresh()} disabled={loading}>Refresh</button>
          <button type="button" className="phase04-primary-button" onClick={onManage}><MapPinned aria-hidden="true" /> Manage camps</button>
        </div>
      </div>
      {error && <p className="phase04-error" role="alert">{error}</p>}
      {loading && data.length === 0 && <p role="status">Loading camp availability…</p>}
      {!loading && !error && data.length === 0 && <p className="phase05-admin-empty">No managed camps found.</p>}
      <div className="citizen-record-list">
        {data.map((camp) => (
          <article key={camp.campId} className="citizen-record camp-readiness-record">
            <div><h3>{camp.name}</h3><p>{camp.address}</p><p>{camp.verificationStatus} · {camp.operationalStatus}</p>
              {camp.contact.phone && <a href={`tel:${encodeURIComponent(camp.contact.phone)}`}><Phone aria-hidden="true" /> Call camp</a>}
              <CampReadiness camp={camp} />
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
