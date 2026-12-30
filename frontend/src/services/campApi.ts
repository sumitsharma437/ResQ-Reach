import { requestEnvelope } from './emergencyRequestApi';

export const CAMP_RADII = [1, 5, 10, 25, 50, 100];
export const CAMP_RESOURCES = ['food', 'water', 'medicine', 'shelter'] as const;
export const CAMP_ALLOCATIONS = ['food', 'water', 'medicine'] as const;
export const allocationLabels = { food: 'Food portions', water: 'Water portions', medicine: 'Medical kits' };

export type CampResource = {
  status: 'available' | 'limited' | 'unavailable' | 'unknown';
  quantity: number | null;
  unit: string | null;
  dailyUse?: number | null;
  storageCapacity?: number | null;
};

export interface CampPower {
  status: CampResource['status'];
  backupHours: number | null;
}

export interface ReliefCamp {
  _id: string;
  campId: string;
  name: string;
  location: { type: 'Point'; coordinates: [number, number] };
  address: string;
  manager?: string | null;
  verification?: { notes?: string; verifiedAt?: string | null };
  contact: { phone: string; email: string };
  capacity: { total: number; available: number; reserved?: number };
  admissionAllocations?: Partial<Record<typeof CAMP_ALLOCATIONS[number], number>>;
  resources: Record<typeof CAMP_RESOURCES[number], CampResource>;
  power?: CampPower;
  operationalStatus: 'open' | 'closed' | 'unknown';
  verificationStatus: 'unverified' | 'pending' | 'verified' | 'rejected';
  lastUpdated: string;
  distanceMeters?: number;
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface GeocodeResult extends Coordinates {
  label: string;
  source: string;
  sourceUrl: string;
}

export function getNearbyCamps(point: Coordinates, radius: number, filters: Record<string, string> = {}, signal?: AbortSignal) {
  const params = new URLSearchParams({ lat: String(point.latitude), lng: String(point.longitude), radius: String(radius), limit: '100' });
  for (const resource of [...CAMP_RESOURCES, 'minBeds']) {
    if (filters[resource]) params.set(resource, filters[resource]);
  }
  return requestEnvelope<ReliefCamp[]>(`/api/camps/nearby?${params}`, { signal });
}

export function searchVerifiedCamps(text: string, signal?: AbortSignal) {
  return requestEnvelope<ReliefCamp[]>(`/api/camps/search?${new URLSearchParams({ q: text })}`, { signal });
}

export function geocodePlace(text: string, signal?: AbortSignal) {
  return requestEnvelope<GeocodeResult[]>(`/api/geocode?${new URLSearchParams({ q: text })}`, { signal });
}

export function getManagedCamps(signal?: AbortSignal) {
  return requestEnvelope<ReliefCamp[]>('/api/camps/managed?limit=100', { signal });
}

export function readableDistance(meters?: number) {
  if (meters === undefined || !Number.isFinite(meters)) return '';
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

export function resourceLabel(resource?: CampResource) {
  if (!resource) return 'Not reported';
  if (resource.quantity === 0) return `Out of stock · 0${resource.unit ? ` ${resource.unit}` : ''}`;
  const status = resource.status === 'unknown' ? 'Not reported' : resource.status;
  return resource.quantity == null ? `${status} · count not reported` : `${status} · ${resource.quantity}${resource.unit ? ` ${resource.unit}` : ''}`;
}

export const hasConfirmedStock = (resource?: CampResource) => Boolean(resource && (resource.status === 'available' || resource.status === 'limited')
  && resource.quantity != null && resource.quantity > 0);
