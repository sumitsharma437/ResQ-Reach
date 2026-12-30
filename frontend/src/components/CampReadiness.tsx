import { CAMP_ALLOCATIONS, allocationLabels, resourceLabel, type CampPower, type CampResource, type ReliefCamp } from '../services/campApi';

type CampReadinessData = Pick<ReliefCamp, 'capacity' | 'admissionAllocations'> & {
  lastUpdated?: string;
  resources?: ReliefCamp['resources'];
  power?: CampPower;
};

const estimatedDays = (resource?: CampResource) => {
  if (resource?.quantity == null || !resource.dailyUse || !resource.unit || resource.status === 'unknown') return null;
  if (resource.status === 'unavailable' || resource.quantity === 0) return 0;
  return resource.quantity / resource.dailyUse;
};

const duration = (days: number) => {
  if (days === 0) return '0 days';
  if (days < 1) return 'Less than 1 day';
  const rounded = Math.floor(days * 10) / 10;
  return `About ${rounded} ${rounded === 1 ? 'day' : 'days'}`;
};

export function CampReadiness({ camp }: { camp: CampReadinessData }) {
  const { total, available, reserved = 0 } = camp.capacity;
  const unoccupied = available + reserved;
  const water = camp.resources?.water;
  const foodDays = estimatedDays(camp.resources?.food);
  const waterDays = estimatedDays(water);
  const coverage = foodDays !== null && waterDays !== null ? Math.min(foodDays, waterDays) : null;

  return (
    <div className="camp-readiness">
      <strong>{available} of {total} beds available</strong>
      <p>{total - unoccupied} occupied · {reserved} reserved</p>
      <p>Remaining check-in allocations</p>
      <dl className="camp-readiness-facts camp-allocation-counts" aria-label="Remaining check-in allocations">
        {CAMP_ALLOCATIONS.map((resource) => (
          <div key={resource}><dt>{allocationLabels[resource]}</dt><dd>{camp.admissionAllocations?.[resource] ?? unoccupied}</dd></div>
        ))}
        <div><dt>Power allocations</dt><dd>{unoccupied}</dd></div>
      </dl>
      <details className="camp-reported-stock">
        <summary>Reported stock, water capacity and electricity</summary>
        <dl className="camp-readiness-facts">
        <div><dt>Food</dt><dd>{resourceLabel(camp.resources?.food)}</dd>{foodDays !== null && <dd>{duration(foodDays)} at reported use</dd>}</div>
        <div><dt>Water</dt><dd>{resourceLabel(water)}</dd>
          <dd>Storage capacity · {water?.storageCapacity != null ? `${water.storageCapacity}${water.unit ? ` ${water.unit}` : ''}` : 'Not reported'}</dd>
          {waterDays !== null && <dd>{duration(waterDays)} at reported use</dd>}
        </div>
        <div><dt>Medical supplies</dt><dd>{resourceLabel(camp.resources?.medicine)}</dd></div>
        <div><dt>Shelter supplies</dt><dd>{resourceLabel(camp.resources?.shelter)}</dd></div>
        <div><dt>Electricity</dt><dd>{!camp.power || camp.power.status === 'unknown' ? 'Not reported' : camp.power.status}</dd>
          <dd>Backup runtime · {camp.power?.backupHours != null ? `${camp.power.backupHours} hours reported` : 'Not reported'}</dd>
        </div>
        </dl>
        <p><strong>Estimated food and water coverage</strong> · {coverage === null
          ? 'Waiting for stock, units and daily-use reports' : `${duration(coverage)} at reported daily use`}</p>
      </details>
      {camp.lastUpdated && <small>Camp updated {new Date(camp.lastUpdated).toLocaleString()}</small>}
    </div>
  );
}
