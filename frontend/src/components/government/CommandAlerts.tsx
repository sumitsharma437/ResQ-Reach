import { noticeEvents } from '../../services/liveUpdates';
import { useCallback, useState, type FormEvent } from 'react';
import { Bell, Send } from 'lucide-react';
import { getCommandNotices, publishCommandAlert, retractCommandAlert, type CommandNotice } from '../../services/governmentApi';
import { notificationService } from '../../services/notificationService';
import { CommandBadge, CommandDrawer, CommandMessage, CommandPages } from './CommandUi';
import { formatTime, titleCase, useCommandData } from './commandData';

const empty = { notifications: [], total: 0, unreadCount: 0, hasMore: false };
const audienceNames = { Public: 'Citizens', Government: 'Government', Relief_Staff: 'Relief staff' } as const;

export function CommandAlerts({ alerts = false }: { alerts?: boolean }) {
  const [page, setPage] = useState(1);
  const [compose, setCompose] = useState(false);
  const [retract, setRetract] = useState<CommandNotice | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => getCommandNotices(page, alerts), [page, alerts]);
  const { data, loading, error: loadError, refresh } = useCommandData(load, empty, noticeEvents);

  const change = async (item: CommandNotice, retracting = false) => {
    setBusy(item._id); setError('');
    try {
      if (retracting) { await retractCommandAlert(item._id); setRetract(null); }
      else await notificationService.markAsRead(item._id);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The update failed.'); }
    finally { setBusy(''); }
  };

  return <section className="gov-panel"><div className="gov-panel-heading"><div>
    <h2>{alerts ? 'Published alerts' : 'Notification inbox'}</h2><p>{alerts ? 'Platform notices and their publication status.' : `${data.unreadCount} unread`}</p>
    {alerts && data.canManageAlerts === false && <small>Regional accounts have read-only access to platform alerts.</small>}
  </div>{alerts && data.canManageAlerts && <button className="gov-button gov-primary" type="button" onClick={() => setCompose(true)}><Send aria-hidden="true" /> Compose alert</button>}</div>
    <CommandMessage loading={loading && !data.notifications.length} error={loadError} retry={() => void refresh()} empty={!data.notifications.length ? alerts ? 'No government alerts have been published.' : 'No notifications for your account.' : undefined} />
    {error && !retract && <CommandMessage error={error} />}
    <ul className="gov-list gov-notice-list">{data.notifications.map((item) => {
      const state = item.retractedAt ? 'retracted' : item.expiresAt && Date.parse(item.expiresAt) <= Date.now() ? 'expired' : item.isActive ? 'active' : 'inactive';
      return <li key={item._id}><div className="gov-notice-copy">
        <div className="gov-inline"><h3>{item.title}</h3><CommandBadge value={item.priority.toLowerCase()}>{titleCase(item.priority)}</CommandBadge>
          {alerts ? <CommandBadge value={state} /> : !item.isRead && <CommandBadge value="unread">Unread</CommandBadge>}</div>
        <p>{item.message}</p><small>{formatTime(item.createdAt)}{alerts && item.audiences?.length ? ` · ${item.audiences.map((role) => audienceNames[role as keyof typeof audienceNames] || role).join(', ')}` : ''}</small>
        {alerts && item.expiresAt && <small>Expires {formatTime(item.expiresAt)}</small>}
      </div>{alerts ? data.canManageAlerts && state === 'active' && <button className="gov-button" type="button" onClick={() => { setError(''); setRetract(item); }}>Retract</button>
        : !item.isRead && <button className="gov-button" type="button" disabled={Boolean(busy)} onClick={() => void change(item)}><Bell aria-hidden="true" /> Mark as read</button>}</li>;
    })}</ul>
    {(page > 1 || data.total > 20) && <CommandPages page={page} total={data.total} limit={20} setPage={setPage} busy={loading} />}
    {compose && <ComposeAlert close={() => setCompose(false)} saved={() => { setCompose(false); setPage(1); void refresh(); }} />}
    {retract && <CommandDrawer title="Retract alert" description={`Remove “${retract.title}” from recipient feeds.`} close={() => { if (!busy) setRetract(null); }}>
      <CommandMessage error={error} /><button className="gov-button gov-danger" type="button" disabled={Boolean(busy)} onClick={() => void change(retract, true)}>Confirm retraction</button>
    </CommandDrawer>}
  </section>;
}

function ComposeAlert({ close, saved }: { close: () => void; saved: () => void }) {
  const [draft, setDraft] = useState<{ title: string; message: string; type: string; priority: string; expiresAt: string; targetAudience: { roles: string[] } } | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const prepare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('');
    const fields = new FormData(event.currentTarget);
    const roles = fields.getAll('audience').map(String);
    if (!roles.length) { setError('Choose at least one audience.'); return; }
    setDraft({ title: String(fields.get('title')).trim(), message: String(fields.get('message')).trim(), type: String(fields.get('type')),
      priority: String(fields.get('priority')), expiresAt: new Date(Date.now() + Number(fields.get('hours')) * 3600000).toISOString(), targetAudience: { roles } });
  };
  const publish = async () => {
    if (!draft || saving) return;
    setSaving(true); setError('');
    try { await publishCommandAlert(draft); saved(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Alert could not be published.'); setDraft(null); }
    finally { setSaving(false); }
  };
  return <CommandDrawer title="Compose disaster alert" description="Publish an in-app notice to selected audiences." close={() => { if (!saving) close(); }}>
    <form className="gov-form" onSubmit={prepare}>
      <fieldset className="gov-form" disabled={saving || Boolean(draft)}>
        <label>Title<input name="title" required maxLength={120} /></label>
        <label>Message<textarea name="message" required maxLength={2000} rows={4} /></label>
        <div className="gov-form-grid"><label>Type<select name="type"><option>Warning</option><option>Info</option><option>Emergency</option></select></label>
          <label>Priority<select name="priority" defaultValue="Medium">{['Low', 'Medium', 'High', 'Critical'].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label>Expires after<select name="hours" defaultValue="6"><option value="1">1 hour</option><option value="6">6 hours</option><option value="24">24 hours</option><option value="72">3 days</option></select></label></div>
        <fieldset><legend>Audience</legend><div className="gov-inline">{Object.entries(audienceNames).map(([role, label]) => <label className="gov-check" key={role}>
          <input type="checkbox" name="audience" value={role} defaultChecked={role === 'Government'} /> {label}</label>)}</div></fieldset>
      </fieldset>
      <CommandMessage error={error} />
      {draft ? <div className="gov-confirm"><p>Publish “{draft.title}” to {draft.targetAudience.roles.map((role) => audienceNames[role as keyof typeof audienceNames]).join(', ')}?</p>
        <div className="gov-inline"><button type="button" className="gov-button gov-danger" disabled={saving} onClick={() => void publish()}>{saving ? 'Publishing…' : 'Confirm publishing'}</button>
          <button type="button" className="gov-button" disabled={saving} onClick={() => setDraft(null)}>Keep editing</button></div>
      </div> : <button type="submit" className="gov-button gov-primary">Review alert</button>}
    </form>
  </CommandDrawer>;
}
