import { backendApiService } from './backendApiService';
import type { ReliefCamp } from './campApi';
import { requestEnvelope, type EmergencyRequestView, type Responder } from './emergencyRequestApi';

export type CampMetrics = { id: string; campId: string; name: string; available: number; total: number; occupied: number; reserved?: number; shortages: string[] };
export type CommandSummary = {
  kpis: { operations: number; active: number; pending: number; availableResponders: number; verifiedResponders: number; operationalCamps: number; availableBeds: number; resolved: number };
  categories: Array<{ label: string; total: number }>;
  trend: Array<{ date: string; total: number }>;
  response: { averageMinutes: number; fastestMinutes: number; longestMinutes: number; samples: number } | null;
  occupancy: { total: number; occupied: number; reserved: number };
  camps: CampMetrics[];
  shortages: CampMetrics[];
  operations: Array<Pick<EmergencyRequestView, 'requestId' | 'status' | 'category' | 'updatedAt' | 'urgency'> & { assignedResponder?: { name: string } }>;
  activity: Array<{ kind: 'request' | 'camp' | 'alert'; id: string; label: string; status?: string; at: string }>;
  generatedAt: string;
};

export type MapReport = { _id: string; kind: 'area' | 'responder'; title: string; source: string; location: ReliefCamp['location']; radiusKm?: number; updatedAt: string; expiresAt?: string };
export type Team = {
  id: string; name: string; qualifications: string[]; assignment?: string; status?: string;
  location?: ReliefCamp['location']; at?: string; expiresAt?: string; stale: boolean; source: string;
  distanceMeters?: number | null; travelMinutes?: number;
};
export type Recommendations = {
  teams: Team[]; camps: Array<Pick<ReliefCamp, '_id' | 'name' | 'capacity' | 'distanceMeters' | 'lastUpdated'>>;
  missingLocation?: boolean; required?: string[];
};
export type MapIncident = Pick<EmergencyRequestView, 'requestId' | 'category' | 'status' | 'urgency' | 'affectedPeople' | 'location' | 'createdAt' | 'updatedAt' | 'escalatedAt'>;
export type CommandMapData = {
  incidents: MapIncident[];
  camps: Array<ReliefCamp & { shortages: string[]; verifiedAt?: string }>;
  reports: MapReport[];
  teams: Team[];
  region?: { code: string; west: number; east: number; south: number; north: number };
  generatedAt?: string;
  truncated: boolean;
};
export type CommandSearchResult = { kind: 'request' | 'camp' | 'responder'; id: string; title: string; detail: string };
export type CommandResponder = Responder & { updatedAt: string; onAssignment: boolean };
export type CommandNotice = {
  _id: string; title: string; message: string; type: 'Emergency' | 'Warning' | 'Info' | 'Alert';
  priority: 'Low' | 'Medium' | 'High' | 'Critical'; createdAt: string; expiresAt?: string;
  isActive: boolean; isRead: boolean; audiences?: string[]; retractedAt?: string | null;
};
export type CommandNotices = { notifications: CommandNotice[]; unreadCount: number; total: number; hasMore: boolean; canManageAlerts?: boolean };

const read = async <T,>(path: string, query?: URLSearchParams, signal?: AbortSignal) =>
  (await requestEnvelope<T>(`${path}${query?.size ? `?${query}` : ''}`, { signal })).data;

export const getCommandSummary = (query?: URLSearchParams) => read<CommandSummary>('/api/operations/summary', query);
export const getOverview = (signal?: AbortSignal) => read<CommandSummary>('/api/operations/summary?view=overview', undefined, signal);
export const getCommandMap = (query?: URLSearchParams, signal?: AbortSignal) => read<CommandMapData>('/api/operations/map', query, signal);
export const getIncidentDetail = async (id: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ requestId: id, limit: '1', recommendations: 'true' });
  const response = await requestEnvelope<EmergencyRequestView[]>(`/api/emergency-requests?${params}`, { signal });
  return { request: response.data[0], suggestions: (response as { recommendations?: Recommendations }).recommendations ?? null };
};
export const getRecommendations = (id: string, signal?: AbortSignal) =>
  read<Recommendations>(`/api/emergency-requests/${encodeURIComponent(id)}/recommendations`, undefined, signal);
export const searchCommand = (value: string, signal: AbortSignal) => read<CommandSearchResult[]>('/api/operations/search', new URLSearchParams({ q: value }), signal);

export const getGovernmentCamps = (params: URLSearchParams) => requestEnvelope<ReliefCamp[]>(`/api/camps/managed?${params}`);
export const saveGovernmentCamp = (id: string | undefined, payload: object) => requestEnvelope<ReliefCamp>(
  `/api/camps${id ? `/${encodeURIComponent(id)}` : ''}`,
  { method: id ? 'PATCH' : 'POST', body: JSON.stringify(payload) },
);
export const getTeamPage = (query: URLSearchParams, signal?: AbortSignal) =>
  requestEnvelope<CommandResponder[]>(`/api/emergency-requests/responders?includeUnverified=true&details=true&${query}`, { signal });
export const getCommandResponders = () => read<CommandResponder[]>('/api/emergency-requests/responders', new URLSearchParams({ includeUnverified: 'true', details: 'true' }));

export const saveMapReport = (payload: object) => requestEnvelope<{ id: string }>('/api/operations/map/reports', { method: 'POST', body: JSON.stringify(payload) });
export const closeMapReport = (id: string) => requestEnvelope<{ id: string }>(`/api/operations/map/reports/${encodeURIComponent(id)}/close`, { method: 'PATCH' });

export const getCommandNotices = (page = 1, alerts = false, limit = 20) => {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  query.set('view', alerts ? 'government-alerts' : 'inbox');
  return backendApiService.get<CommandNotices>(`/notifications?${query}`);
};
export const publishCommandAlert = (payload: object) => backendApiService.post<CommandNotice>('/notifications', { ...payload, governmentAlert: true });
export const retractCommandAlert = (id: string) => requestEnvelope<{ id: string }>(`/api/notifications/${encodeURIComponent(id)}/retract`, { method: 'PATCH' });
