import type { ShelterStayView } from '../services/emergencyRequestApi';
import { CampReadiness } from './CampReadiness';

export function ShelterStayDetails({ stay, title = 'Shelter stay' }: { stay: ShelterStayView; title?: string }) {
  const { camp, checkedInAt, plannedDepartureAt, checkoutNotifiedAt, checkedOutAt } = stay;
  if (!checkedInAt) return null;
  const elapsedMs = Math.max(0, (checkedOutAt ? new Date(checkedOutAt).getTime() : Date.now()) - new Date(checkedInAt).getTime());
  const hours = Math.floor(elapsedMs / 3600000);
  const days = Math.floor(hours / 24);
  const date = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <section className="phase05-status-summary" aria-label={title}>
      <strong>{title}</strong>
      {camp && <span>{camp.name}{camp.address ? ` · ${camp.address}` : ''}</span>}
      <span>Checked in <time dateTime={checkedInAt}>{date(checkedInAt)}</time></span>
      <span>{checkedOutAt ? 'Time stayed' : 'Time since check-in'} · {days}d {hours % 24}h</span>
      {!checkedOutAt && plannedDepartureAt && <span>Planned departure <time dateTime={plannedDepartureAt}>{date(plannedDepartureAt)}</time></span>}
      {!checkedOutAt && checkoutNotifiedAt && <span>Staff are preparing checkout. Your departure will appear here once confirmed.</span>}
      {checkedOutAt && <span><b>Departed</b> <time dateTime={checkedOutAt}>{date(checkedOutAt)}</time></span>}
      {!checkedOutAt && camp && (
        <div className="guest-intake-sections">
          <b>Current availability at {camp.name}</b>
          <CampReadiness camp={camp} />
        </div>
      )}
    </section>
  );
}
