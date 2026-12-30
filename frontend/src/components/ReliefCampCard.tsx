import { Navigation, Phone, ShieldCheck } from 'lucide-react';
import { hasConfirmedStock, readableDistance, type ReliefCamp } from '../services/campApi';
import { CampReadiness } from './CampReadiness';

interface ReliefCampCardProps {
  camp: ReliefCamp;
  selected?: boolean;
  onSelect?: () => void;
  onDirections?: () => void;
  onShelter?: () => void;
  onRescue?: () => void;
  onMedical?: () => void;
  closest?: boolean;
  onFindFood?: () => void;
}

export function ReliefCampCard({ camp, selected, onSelect, onDirections, onShelter, onRescue, onMedical, closest, onFindFood }: ReliefCampCardProps) {
  const [longitude, latitude] = camp.location.coordinates;
  const distance = readableDistance(camp.distanceMeters);
  const heading = (
    <>
      <span className="phase04-camp-icon"><ShieldCheck aria-hidden="true" /></span>
      <span>
        <strong>{camp.name}</strong>
        <small>{camp.address}</small>
        {distance && <small>{closest ? 'Closest match · ' : ''}{distance} away by straight-line distance</small>}
      </span>
    </>
  );
  return (
    <article className={`phase04-camp-card${selected ? ' is-selected' : ''}`}>
      {onSelect ? (
        <button type="button" className="phase04-camp-select" aria-pressed={selected} onClick={onSelect}>{heading}</button>
      ) : <div className="phase04-camp-select camp-card-heading">{heading}</div>}
      <CampReadiness camp={camp} />
      <div className="phase05-camp-actions">
        {onFindFood && !hasConfirmedStock(camp.resources?.food) && (
          <button className="phase04-secondary-button" type="button" onClick={onFindFood}>Find nearest camp with food</button>
        )}
        {onDirections ? <button type="button" className="phase04-secondary-button" onClick={onDirections}>
          <Navigation aria-hidden="true" /> Get directions
        </button> : <a className="phase04-contact-link" href={`https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`}
          target="_blank" rel="noopener noreferrer"><Navigation aria-hidden="true" /> Get directions</a>}
        {camp.contact.phone && <a className="phase04-contact-link" href={`tel:${encodeURIComponent(camp.contact.phone)}`}>
          <Phone aria-hidden="true" /> Call camp
        </a>}
        {onShelter && <button type="button" className="phase04-primary-button" onClick={onShelter}>Request shelter</button>}
        {onRescue && <button type="button" className="phase04-secondary-button" onClick={onRescue}>Request rescue</button>}
        {onMedical && <button type="button" className="phase04-secondary-button" onClick={onMedical}>Request medical assistance</button>}
      </div>
    </article>
  );
}
