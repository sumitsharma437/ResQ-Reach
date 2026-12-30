import { apiUrl } from './emergencyRequestApi';
import { backendApiService } from './backendApiService';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting';

export const incidentEvents = ['emergency_request_update', 'responder_roster_updated'];
export const campEvents = ['camp_updated', 'shelter_request_new', 'shelter_request_update', 'guest_stay_updated'];
export const noticeEvents = ['notifications_updated', 'government_alert_updated'];
export const mapEvents = [...incidentEvents, 'operations_map_updated', 'camp_updated'];
export const commandEvents = [...incidentEvents, ...campEvents, 'government_alert_updated'];

type Listener = { events: readonly string[]; refresh: () => void; status?: (state: ConnectionState) => void };
const pools = new Map<string, ReturnType<typeof connectPool>>();

function connectPool(token: string) {
  const listeners = new Set<Listener>();
  const pending = new Set<Listener>();
  let state: ConnectionState = 'connecting';
  let socket: WebSocket;
  let timer: number;
  let heartbeat: number;
  let flush: number | undefined;
  let lastMessage = 0;
  const signal = (next: ConnectionState) => {
    state = next;
    listeners.forEach(listener => listener.status?.(next));
  };
  const invalidate = (event?: string) => {
    listeners.forEach(listener => { if (!event || listener.events.includes(event)) pending.add(listener); });
    if (flush === undefined) flush = window.setTimeout(() => {
      flush = undefined;
      pending.forEach(listener => { if (listeners.has(listener)) listener.refresh(); });
      pending.clear();
    }, 90);
  };
  const connect = () => {
    const url = new URL(apiUrl('/health'), window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = '/ws';
    socket = new WebSocket(url);
    const ready = () => {
      const missed = state === 'reconnecting';
      signal('live');
      if (missed) invalidate();
      lastMessage = Date.now();
      heartbeat = window.setInterval(() => {
        if (Date.now() - lastMessage > 50000) socket.close();
        else if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' }));
      }, 20000);
    };
    socket.onopen = () => token ? socket.send(JSON.stringify({ type: 'auth', token })) : ready();
    socket.onmessage = event => {
      try {
        const { type } = JSON.parse(event.data);
        lastMessage = Date.now();
        if (type === 'auth_success') ready();
        else if (type !== 'pong') invalidate(type);
      } catch { /* Polling also reconciles missed messages. */ }
    };
    socket.onclose = () => {
      window.clearInterval(heartbeat);
      signal('reconnecting');
      timer = window.setTimeout(connect, 3000);
    };
  };
  connect();
  return (listener: Listener) => {
    listeners.add(listener);
    listener.status?.(state);
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      pools.delete(token);
      window.clearTimeout(timer);
      window.clearTimeout(flush);
      window.clearInterval(heartbeat);
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close();
    };
  };
}

export function observeUpdates(events: readonly string[], refresh: () => void, authenticate = false,
  onConnection?: (state: ConnectionState) => void) {
  const session = authenticate && backendApiService.getToken();
  const token = session && session.split('.').length === 3 ? session : '';
  if (!pools.has(token)) pools.set(token, connectPool(token));
  return pools.get(token)!({ events, refresh, status: onConnection });
}
