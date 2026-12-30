import { useEffect, useState, type FormEvent } from 'react';
import { MapPinned, Phone } from 'lucide-react';
import { backendApiService } from '../services/backendApiService';
import { getMyShelterRequests } from '../services/emergencyRequestApi';
import { notificationService } from '../services/notificationService';
import { useLiveData } from '../services/useLiveData';
import type { Page } from '../navigation';
import { EmergencyRequestLauncher } from './EmergencyRequestLauncher';

const shelterEvents = ['shelter_request_update'];
const notificationEvents = ['notifications_updated'];
const loadNotifications = () => notificationService.getAllNotifications();
const shelterStatus: Record<string, string> = {
  requested: 'Awaiting camp review', approved: 'Bed reserved', waitlisted: 'On the waitlist',
  rejected: 'Declined', cancelled: 'Cancelled', checked_in: 'Checked in',
  checked_out: 'Departed', expired: 'Reservation expired',
};

export function CitizenOverview({ onNavigate }: { onNavigate: (page: Page) => void }) {
  return (
    <div className="citizen-overview">
      <section className="citizen-assistance-banner">
        <div><h2>Need urgent help?</h2><p>Call 112 in India for immediate danger.</p></div>
        <div className="citizen-actions">
          <a className="phase04-secondary-button" href="tel:112"><Phone aria-hidden="true" /> Call 112</a>
          <button type="button" className="phase04-primary-button" onClick={() => onNavigate('emergency-assistance')}>Get emergency assistance</button>
        </div>
      </section>
      <section className="citizen-panel">
        <h2>Find a place to stay</h2>
        <p>Compare verified camps by distance, free beds and supplies before you request shelter.</p>
        <button type="button" className="phase04-secondary-button" onClick={() => onNavigate('nearby-camps')}><MapPinned aria-hidden="true" /> Find nearby shelter</button>
      </section>
    </div>
  );
}

export function CitizenEmergencyAssistance({ onNavigate }: { onNavigate: (page: Page) => void }) {
  return (
    <div className="citizen-panel">
      <p>Confirm your location and tell the rescue team what help you need. Use Track Requests to see the response.</p>
      <div className="citizen-actions">
        <EmergencyRequestLauncher className="phase04-primary-button" />
        <a className="phase04-secondary-button" href="tel:112"><Phone aria-hidden="true" /> Call 112 in India</a>
      </div>
      <div className="citizen-actions">
        <button className="phase04-secondary-button" type="button" onClick={() => onNavigate('first-aid')}>First aid guide</button>
        <button className="phase04-secondary-button" type="button" onClick={() => onNavigate('action-guide')}>Disaster action guide</button>
      </div>
    </div>
  );
}

export function CitizenShelter({ onDiscover }: { onDiscover: () => void }) {
  const { data, loading, error, refresh } = useLiveData(getMyShelterRequests, shelterEvents, []);
  return (
    <section className="citizen-panel">
      {error && <div className="citizen-panel-toolbar"><p className="phase04-error" role="alert">{error}</p>
        <button className="phase04-secondary-button" type="button" onClick={() => void refresh()} disabled={loading}>Try again</button></div>}
      {loading && data.length === 0 && <p role="status">Loading shelter requests…</p>}
      {!loading && !error && data.length === 0 && <>
        <p>You have no shelter requests yet. Choose a camp to request a bed.</p>
        <button className="phase04-primary-button" type="button" onClick={onDiscover}><MapPinned aria-hidden="true" /> Find nearby shelter</button>
      </>}
      <div className="citizen-record-list">
        {data.map((request) => (
          <article key={request.requestId} className="citizen-record">
            <div>
              <h2>{request.camp?.name || 'Relief camp'}</h2>
              <p>{request.familySize} {request.familySize === 1 ? 'person' : 'people'} · {request.requestId}</p>
              {request.camp?.address && <p>{request.camp.address}</p>}
              {request.status === 'approved' && request.reservationExpiresAt && (
                <p>Check in by {new Date(request.reservationExpiresAt).toLocaleString()}</p>
              )}
              {request.checkedOutAt ? <p>Departed {new Date(request.checkedOutAt).toLocaleString()}</p>
                : request.plannedDepartureAt && <p>Planned departure {new Date(request.plannedDepartureAt).toLocaleString()}</p>}
            </div>
            <div><strong className="citizen-status">{shelterStatus[request.status] ?? request.status}</strong>
              <a href={`/shelter-requests/${encodeURIComponent(request.requestId)}`}>View shelter details</a></div>
          </article>
        ))}
      </div>
    </section>
  );
}

type Contact = { name?: string; phone?: string; relationship?: string; hospital?: string };
type Contacts = Partial<Record<'primary' | 'secondary' | 'medical', Contact>>;
const contactTypes = ['primary', 'secondary', 'medical'] as const;

export function CitizenFamilySafety({ onTrack }: { onTrack: () => void }) {
  const [contacts, setContacts] = useState<Contacts | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    backendApiService.get<{ user: { emergencyContacts?: Contacts } }>('/auth/profile').then(({ user }) => {
      if (active) setContacts(user.emergencyContacts ?? {});
    }).catch((cause: Error) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, []);

  const saveContacts = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = Object.fromEntries(contactTypes.map((type) => {
      const detail = type === 'medical' ? 'hospital' : 'relationship';
      return [type, Object.fromEntries(['name', 'phone', detail].map((field) => [field, String(fields.get(`${type}-${field}`)).trim()]))];
    }));
    setError('');
    setMessage('');
    setSaving(true);
    try {
      await backendApiService.put('/auth/emergency-contacts', { emergencyContacts: next });
      setMessage('Emergency contacts saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save emergency contacts.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="citizen-overview">
      <section className="citizen-panel">
        <h2>Emergency contacts</h2>
        <p>Save the people you want to reach in an emergency.</p>
        {error && <p className="phase04-error" role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {!contacts && !error && <p role="status">Loading contacts…</p>}
        {contacts && (
          <form onSubmit={(event) => void saveContacts(event)} className="citizen-contacts">
            {contactTypes.map((type) => (
              <fieldset key={type}>
                <legend>{type.charAt(0).toUpperCase() + type.slice(1)} contact</legend>
                <label>Name<input name={`${type}-name`} defaultValue={contacts[type]?.name} maxLength={100} /></label>
                <label>Phone<input name={`${type}-phone`} type="tel" defaultValue={contacts[type]?.phone} maxLength={40} /></label>
                {type === 'medical'
                  ? <label>Hospital<input name={`${type}-hospital`} defaultValue={contacts[type]?.hospital} maxLength={100} /></label>
                  : <label>Relationship<input name={`${type}-relationship`} defaultValue={contacts[type]?.relationship} maxLength={100} /></label>}
              </fieldset>
            ))}
            <button className="phase04-primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save contacts'}</button>
          </form>
        )}
      </section>
      <section className="citizen-panel">
        <h2>Safety and location sharing</h2>
        <p>Open an assistance request to confirm you’re safe or manage its private location link.</p>
        <button className="phase04-secondary-button" type="button" onClick={onTrack}>Open request tracking</button>
      </section>
    </div>
  );
}

export function CitizenNotifications() {
  const { data, loading, error, refresh } = useLiveData(loadNotifications, notificationEvents, []);
  const [actionError, setActionError] = useState('');
  const [updating, setUpdating] = useState('');
  const markRead = async (id: string) => {
    setUpdating(id);
    setActionError('');
    try {
      await notificationService.markAsRead(id);
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not update notification.');
    } finally {
      setUpdating('');
    }
  };
  return (
    <section className="citizen-panel">
      <div className="citizen-panel-toolbar">
        {data.length > 0 && <p>{data.filter((item) => !item.isRead).length} unread</p>}
        {error && <button className="phase04-secondary-button" type="button" onClick={() => void refresh()} disabled={loading}>Try again</button>}
      </div>
      {(error || actionError) && <p className="phase04-error" role="alert">{actionError || error}</p>}
      {!data.length && (loading ? <p role="status">Loading notifications…</p> : !error && <p>No notifications yet.</p>)}
      <div className="citizen-record-list">
        {data.map((item) => (
          <article key={item.id} className="citizen-record">
            <div><h2>{item.title}</h2><p>{item.message}</p><time dateTime={item.timestamp}>{new Date(item.timestamp).toLocaleString()}</time></div>
            {!item.isRead && <div><strong className="citizen-status">{item.priority}</strong>
              <button type="button" className="phase04-secondary-button" disabled={Boolean(updating)} onClick={() => void markRead(item.id)}>{updating === item.id ? 'Saving…' : 'Mark as read'}</button></div>}
          </article>
        ))}
      </div>
    </section>
  );
}
