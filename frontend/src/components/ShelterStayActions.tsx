import { useRef, useState } from 'react';
import { Button } from './ui/button';
import { updateShelterRequest, type ShelterStayView } from '../services/emergencyRequestApi';
import { resourceLabel } from '../services/campApi';
import { CheckoutActions } from './CheckoutActions';

export function ShelterStayActions({ requestId, status, reservationExpiresAt, checkedInAt, plannedDepartureAt, checkoutNotifiedAt, camp, onUpdated }: {
  requestId: string;
  status: string;
  reservationExpiresAt: string | null;
  checkedInAt?: string | null;
  plannedDepartureAt?: string | null;
  checkoutNotifiedAt?: string | null;
  camp?: ShelterStayView['camp'];
  onUpdated: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stayDays, setStayDays] = useState(() => checkedInAt && plannedDepartureAt
    ? String(Math.round((new Date(plannedDepartureAt).getTime() - new Date(checkedInAt).getTime()) / 86400000)) : '');
  const [resource, setResource] = useState<'food' | 'water' | 'medicine'>('food');
  const [quantity, setQuantity] = useState('');
  const issueKey = useRef('');
  if (status !== 'approved' && status !== 'checked_in') return null;

  const approved = status === 'approved';
  const holdExpired = approved && (!reservationExpiresAt || new Date(reservationExpiresAt).getTime() <= Date.now());
  const update = async (action: 'check_in' | 'plan_stay' | 'issue_supplies' | 'notify_checkout' | 'check_out') => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (action === 'issue_supplies') {
        issueKey.current ||= crypto.randomUUID();
        await updateShelterRequest(requestId, action, undefined, { resource, quantity: Number(quantity), operationId: issueKey.current });
        issueKey.current = '';
        setQuantity('');
      } else {
        await updateShelterRequest(requestId, action, undefined, { stayDays: stayDays ? Number(stayDays) : undefined });
      }
      await onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The shelter update was not saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="guest-intake-actions">
      {approved && <p>{holdExpired ? 'This reservation hold has expired.'
        : 'Confirm check-in when the guests are physically at the camp. This moves their reserved beds into occupied capacity.'}</p>}
      {!holdExpired && (
        <form className="guest-intake-actions" onSubmit={(event) => { event.preventDefault(); void update(approved ? 'check_in' : 'plan_stay'); }}>
          <label>{approved ? 'Planned stay in days (optional)' : 'Planned total days from check-in'}
            <input type="number" min={1} max={365} step={1} value={stayDays} disabled={busy} required={!approved}
              onChange={(event) => setStayDays(event.target.value)} />
          </label>
          <Button type="submit" disabled={busy || (!approved && !stayDays)}>{approved ? 'Confirm physical check-in' : 'Save planned stay'}</Button>
        </form>
      )}
      {!approved && camp?.resources && (
        <details>
          <summary>Record supplies issued</summary>
          <form className="guest-intake-actions" onSubmit={(event) => { event.preventDefault(); void update('issue_supplies'); }}>
            <label>Supply
              <select value={resource} disabled={busy} onChange={(event) => { setResource(event.target.value as typeof resource); issueKey.current = ''; }}>
                <option value="food">Food · {resourceLabel(camp.resources.food)}</option>
                <option value="water">Water · {resourceLabel(camp.resources.water)}</option>
                <option value="medicine">Medicine · {resourceLabel(camp.resources.medicine)}</option>
              </select>
            </label>
            <label>Quantity issued ({camp.resources[resource]?.unit || 'stock units'})
              <input type="number" min={1} step={1} required value={quantity} disabled={busy}
                onChange={(event) => { setQuantity(event.target.value); issueKey.current = ''; }} />
            </label>
            <Button type="submit" disabled={busy || !quantity}>Deduct from camp stock</Button>
          </form>
        </details>
      )}
      {!approved && <CheckoutActions notifiedAt={checkoutNotifiedAt} busy={busy}
        onNotify={() => void update('notify_checkout')} onConfirm={() => void update('check_out')} />}
      {error && <p className="phase05-error" role="alert">{error}</p>}
    </div>
  );
}
