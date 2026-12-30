import { backendApiService } from './backendApiService';
import { config } from '../config/environment';
import type { CampPower, CampResource, ReliefCamp } from './campApi';

export type EmergencyCategory = 'medical' | 'trapped' | 'flood' | 'food' | 'shelter' | 'other';
export type EmergencyStatus =
  | 'submitted'
  | 'acknowledged'
  | 'assigned'
  | 'accepted'
  | 'en_route'
  | 'arrived'
  | 'in_progress'
  | 'resolved'
  | 'cancelled'
  | 'rejected';

export const emergencyStatusLabels: Record<EmergencyStatus, string> = {
  submitted: 'Waiting for government review',
  acknowledged: 'Waiting for government assignment',
  assigned: 'Waiting for rescue center verification',
  accepted: 'Verified and accepted',
  en_route: 'Responder en route',
  arrived: 'Responder arrived',
  in_progress: 'Assistance in progress',
  resolved: 'Resolved',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
};

export const resolutionOutcomes = {
  assistance_provided: 'Assistance provided',
  handoff_completed: 'Handoff to another service completed',
  no_assistance_needed: 'Requester confirmed no further help was needed',
} as const;

export type ResolutionOutcome = keyof typeof resolutionOutcomes;

interface ReceivingCenter {
  camp?: string;
  name: string;
}

export interface EmergencyRequestView {
  requestId: string;
  category: EmergencyCategory;
  urgency: 'critical' | 'high' | 'normal';
  affectedPeople: number;
  description: string;
  contactName?: string;
  contactPhone?: string;
  selectedCamp?: string;
  escalatedAt?: string;
  locationAccuracyMeters?: number | null;
  location: { type: 'Point'; coordinates: [number, number] };
  status: EmergencyStatus;
  assignedResponder: { id: string; name: string } | null;
  receivingCenter?: ReceivingCenter | null;
  acceptedAt?: string | null;
  arrivedAt?: string | null;
  resolvedAt?: string | null;
  resolutionOutcome?: ResolutionOutcome | null;
  resolutionNote?: string;
  shelterStay?: ShelterStayView | null;
  shelterCheckedInAt?: string | null;
  shelterCheckedOutAt?: string | null;
  statusHistory: Array<{ action?: string; status: EmergencyStatus; actorRole: string; note: string; at: string }>;
  requesterMarkedSafeAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShelterStayView {
  requestId: string;
  status: string;
  familySize: number;
  camp: {
    campId: string;
    name: string;
    address: string;
    capacity: { total: number; available: number; reserved: number };
    admissionAllocations?: ReliefCamp['admissionAllocations'];
    resources?: Record<'food' | 'water' | 'medicine' | 'shelter', CampResource>;
    power?: CampPower;
    lastUpdated?: string;
  } | null;
  checkedInAt: string | null;
  plannedDepartureAt: string | null;
  checkoutNotifiedAt?: string | null;
  checkedOutAt: string | null;
}

export interface ShelterRequestView extends ShelterStayView {
  reservationExpiresAt: string | null;
  approvedAt: string | null;
  statusHistory: Array<{ status: string; actorRole: string; note: string; at: string }>;
  createdAt: string;
  updatedAt: string;
}

type ResponderRequest = Pick<EmergencyRequestView,
  'requestId' | 'status' | 'category' | 'urgency' | 'affectedPeople' | 'receivingCenter' | 'acceptedAt'
  | 'arrivedAt' | 'resolvedAt' | 'resolutionOutcome' | 'resolutionNote' | 'updatedAt'
> & Partial<Pick<EmergencyRequestView, 'description' | 'location' | 'contactName' | 'contactPhone' | 'requesterMarkedSafeAt'>> & {
  liveCoordinates?: [number, number] | null;
};

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  error?: string;
  pagination?: { page: number; limit: number; total: number };
  meta?: { fetchedAt?: string; stale?: boolean; total?: number; source?: string };
}

export const apiUrl = (path: string) => {
  const base = config.api.baseUrl.replace(/\/$/, '');
  const normalizedPath = path.startsWith('/api/') && base.endsWith('/api') ? path.slice(4) : path;
  return `${base}${normalizedPath.startsWith('/') ? normalizedPath : `/${normalizedPath}`}`;
};

const getRealToken = () => {
  const token = backendApiService.getToken();
  return token && token.split('.').length === 3 ? token : null;
};

export const requestEnvelope = async <T>(path: string, init: RequestInit = {}): Promise<ApiResponse<T>> => {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json');
  if (init.method && init.method !== 'GET' && !headers.has('Idempotency-Key')) headers.set('Idempotency-Key', crypto.randomUUID());
  const token = getRealToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      ...init,
      headers,
      signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(config.api.timeout * 2)]) : AbortSignal.timeout(config.api.timeout * 2),
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new Error(init.method && init.method !== 'GET'
      ? 'ResQ-Reach is unreachable. Your request was not confirmed.'
      : 'ResQ-Reach is unreachable. Try again when connected.');
  }

  const payload = await response.json().catch(() => null) as ApiResponse<T> | null;
  if (!response.ok) {
    throw new Error(payload?.message || payload?.error || `Request failed (${response.status}).`);
  }
  if (!payload?.success) throw new Error('The server returned an invalid response. No confirmation was received.');
  return payload;
};

const request = async <T>(path: string, init: RequestInit = {}) =>
  (await requestEnvelope<T>(path, init)).data;

export const makeRequestCredentials = () => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const trackingToken = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return { trackingToken, idempotencyKey: crypto.randomUUID() };
};

export const submitEmergencyRequest = (
  body: {
    category: EmergencyCategory;
    affectedPeople: number;
    description: string;
    contactName: string;
    contactPhone: string;
    location: { latitude: number; longitude: number; accuracyMeters?: number | null };
    selectedCamp?: string;
  },
  credentials: { trackingToken: string; idempotencyKey: string },
) => request<{
  requestId: string;
  status: EmergencyStatus;
  receivingCenter: ReceivingCenter | null;
  createdAt: string;
  trackingExpiresAt: string;
} & { trackingToken?: string }>('/api/emergency-requests', {
  method: 'POST',
  headers: {
    'Idempotency-Key': credentials.idempotencyKey,
    'X-Tracking-Token': credentials.trackingToken,
  },
  body: JSON.stringify(body),
});

export const getEmergencyRequest = (requestId: string, trackingToken?: string) => request<EmergencyRequestView>(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/track`,
  { headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {} },
);

export const getMyEmergencyRequests = () => request<EmergencyRequestView[]>('/api/emergency-requests/mine');
export const getMyShelterRequests = () => request<ShelterRequestView[]>('/api/shelter-requests/mine');

export const getAdminEmergencyRequests = async (query: URLSearchParams = new URLSearchParams(), signal?: AbortSignal) => {
  const response = await requestEnvelope<EmergencyRequestView[]>(`/api/emergency-requests?${query.toString()}`, { signal });
  return { data: response.data, pagination: response.pagination };
};

export const setTeamLocation = (id: string, location?: { latitude: number; longitude: number; accuracyMeters: number }) =>
  request(`/api/emergency-requests/${encodeURIComponent(id)}/team-location`, location
    ? { method: 'PUT', body: JSON.stringify({ consent: true, location }) } : { method: 'DELETE' });

export const escalateIncident = (id: string, reason: string) => request(
  `/api/emergency-requests/${encodeURIComponent(id)}/escalate`, { method: 'POST', body: JSON.stringify({ reason }) },
);

export const acknowledgeEmergencyRequest = (requestId: string) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/acknowledge`,
  { method: 'POST' },
);

export const rejectEmergencyRequest = (requestId: string) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/reject`,
  { method: 'POST' },
);

export interface ResponderProfile {
  qualifications: string[];
  verified: boolean;
  active: boolean;
}

export interface Responder extends ResponderProfile {
  id: string;
  name: string;
}

export const getVerifiedResponders = (category?: EmergencyCategory, includeUnverified = false) => request<Responder[]>(
  `/api/emergency-requests/responders?${new URLSearchParams({
    ...(category ? { category } : {}),
    ...(includeUnverified ? { includeUnverified: 'true' } : {}),
  }).toString()}`,
);

export const assignEmergencyResponder = (requestId: string, responderId: string, expectedUpdatedAt?: string) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/assign`,
  { method: 'POST', body: JSON.stringify({ responderId, expectedUpdatedAt }) },
);

export const getAssignedEmergencyRequests = (history = false) => request<ResponderRequest[]>(
  `/api/emergency-requests/assigned${history ? '?view=history' : ''}`,
);

export const respondToEmergencyAssignment = (requestId: string, decision: 'accept' | 'decline') => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/respond`,
  { method: 'POST', body: JSON.stringify({ decision }) },
);

export const updateEmergencyProgress = (
  requestId: string,
  update: { status: 'en_route' | 'arrived' | 'in_progress' } | { status: 'resolved'; outcome: ResolutionOutcome; note: string },
) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/progress`,
  { method: 'PATCH', body: JSON.stringify(update) },
);

type GuestIntakeContact = { requestId: string; centerName: string | null; contactName?: string; contactPhone?: string };

export type AssistanceGuestRecord = GuestIntakeContact & Pick<EmergencyRequestView,
  'status' | 'category' | 'affectedPeople' | 'acceptedAt' | 'arrivedAt' | 'resolvedAt' | 'resolutionOutcome' | 'resolutionNote'
> & { shelterStay: Pick<ShelterStayView, 'requestId' | 'status'> | null };

export type ShelterGuestRecord = GuestIntakeContact & ShelterStayView & Pick<ShelterRequestView, 'approvedAt' | 'reservationExpiresAt'> & {
  assistanceRequestId: string | null;
  latestSupplyIssue?: { resource: string; quantity: number; unit: string | null; issuedAt: string } | null;
};

export type AdmissionCamp = { id: string; name: string; available: number };

export const getGuestRequestIntake = () => request<{ assistance: AssistanceGuestRecord[]; shelter: ShelterGuestRecord[]; admissionCamps: AdmissionCamp[] }>(
  '/api/guests/request-intake',
);

export const getGuestRosterSummary = () => request<{ current: number; addedToday: number }>('/api/guests/summary');

export interface CheckoutNotice {
  reference: string;
  center?: string;
  people: number;
  notifiedAt: string;
  departedAt?: string | null;
}

export const getCheckoutNotices = () => request<CheckoutNotice[]>('/api/guests/checkout-notices');

export const admitAssistanceGuest = (requestId: string, stay: { campId: string; people: number; stayDays?: number }) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/stay`,
  { method: 'POST', body: JSON.stringify(stay) },
);

export const updateResponderVerification = (
  userId: string,
  profile: ResponderProfile & { expectedUpdatedAt?: string },
) => request<{
  id: string;
  name: string;
  responderProfile: ResponderProfile;
}>(
  `/api/emergency-requests/responders/${encodeURIComponent(userId)}/verification`,
  { method: 'PATCH', body: JSON.stringify(profile) },
);

export const requestShelter = (
  campId: string,
  body: { familySize: number; contactName: string; contactPhone: string },
  credentials: { trackingToken: string; idempotencyKey: string },
) => request<{
  requestId: string;
  status: string;
  trackingToken?: string;
  camp: { id: string; campId: string; name: string };
}>(
  `/api/camps/${encodeURIComponent(campId)}/shelter-requests`,
  {
    method: 'POST',
    headers: {
      'Idempotency-Key': credentials.idempotencyKey,
      'X-Tracking-Token': credentials.trackingToken,
    },
    body: JSON.stringify(body),
  },
);

export const trackShelterRequest = (requestId: string, trackingToken?: string) => request<ShelterRequestView>(
  `/api/shelter-requests/${encodeURIComponent(requestId)}/track`,
  { headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {} },
);

export const cancelEmergencyRequest = (requestId: string, trackingToken?: string) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/cancel`,
  { method: 'POST', headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {} },
);

export const markEmergencyRequesterSafe = (requestId: string, trackingToken?: string) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/safe`,
  { method: 'POST', headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {} },
);

export const createEmergencyLocationShare = (
  requestId: string,
  trackingToken: string | undefined,
  expiresInHours: number,
) => request<{ requestId: string; shareToken: string; expiresAt: string }>(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/location-share`,
  {
    method: 'POST',
    headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {},
    body: JSON.stringify({ expiresInHours }),
  },
);

export const updateEmergencySharedLocation = (
  requestId: string,
  trackingToken: string | undefined,
  location: { latitude: number; longitude: number },
) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/location`,
  {
    method: 'PATCH',
    headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {},
    body: JSON.stringify({ location }),
  },
);

export const revokeEmergencyLocationShare = (requestId: string, trackingToken?: string) => request(
  `/api/emergency-requests/${encodeURIComponent(requestId)}/location-share`,
  { method: 'DELETE', headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {} },
);

export const readEmergencySharedLocation = (requestId: string, shareToken: string) => request<{
  requestId: string;
  coordinates: [number, number] | null;
  updatedAt: string | null;
  expiresAt: string;
}>(
  `/api/emergency-requests/share/${encodeURIComponent(requestId)}`,
  { headers: { 'X-Share-Token': shareToken } },
);

export const listManagedShelterRequests = (status?: string) => request<Array<Record<string, unknown>>>(
  `/api/shelter-requests/managed${status ? `?status=${encodeURIComponent(status)}` : ''}`,
);

export const updateShelterRequest = (requestId: string, action: string, trackingToken?: string, details?: {
  stayDays?: number;
  resource?: 'food' | 'water' | 'medicine';
  quantity?: number;
  operationId?: string;
}) => request(
  `/api/shelter-requests/${encodeURIComponent(requestId)}`,
  {
    method: 'PATCH',
    headers: trackingToken ? { 'X-Tracking-Token': trackingToken } : {},
    body: JSON.stringify({ action, ...details }),
  },
);
