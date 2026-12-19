export type EventItem = {
  id: number; title: string; place: string; heldAt: string | null; capacity: number; remaining: number;
  opensAt: string; closedAt: string | null; waitLimit: number; waiting: number;
};
export type EventDetail = EventItem & { description: string };
export type Ticket = { status: 'CONFIRMED'; ticketNo: number | null } | { status: 'WAITING'; position: number };
export type MyRegistration = Ticket & { eventId: number; title: string; place: string; heldAt: string | null; createdAt: string };
export type Attendee = { ticketNo: number | null; studentId: string; createdAt: string };
export type Waiting = { studentId: string; createdAt: string };
export type EventInput = {
  title: string; place: string; description: string; heldAt: string | null; capacity: number; waitLimit: number; opensAt: string;
};
export type Second = { t: number; ok: number; full: number; fail: number };
export type Live = {
  now: number; dbOk: boolean; event: EventDetail | null; shared: boolean;
  servers: { id: string; alive: boolean; lastSeenMs: number; load: number; version: string }[]; seconds: Second[];
};
export type Result = 'OK' | 'WAITING' | 'SOLD_OUT' | 'WAIT_FULL' | 'DUPLICATE' | 'ALREADY_WAITING' | 'NOT_OPEN' | 'CLOSED'
  | 'NOT_FOUND' | 'WRONG_PIN' | 'LOCKED';

// 서버가 처리했는지 알 수 없는 실패(연결 끊김, 시간 초과, 5xx). 거절 응답과 구분한다.
export class Unreachable extends Error {}

type Reply<T> = { status: number; body: T & { error?: string } };

async function call<T>(path: string, init: RequestInit = {}): Promise<Reply<T>> {
  let res: Response;
  let body: T & { error?: string };
  try {
    res = await fetch(path, { signal: AbortSignal.timeout(10_000), ...init });
    body = await res.json();
  } catch {
    throw new Unreachable();
  }
  if (res.status >= 500) throw new Unreachable();
  return { status: res.status, body };
}

const json = (body: unknown, headers: Record<string, string> = {}, method = 'POST'): RequestInit => ({
  method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});

export type Who = { studentId: string; pin: string };
type Answer = { result?: Result; retryAfterSec?: number; ticketNo?: number; position?: number };

export const getEvents = () => call<{ events: EventItem[]; now: number }>('/api/events');
export const getEvent = (id: number) => call<{ event: EventDetail; now: number }>(`/api/events/${id}`);
export const register = (id: number, who: Who) => call<Answer>(`/api/events/${id}/register`, json(who));
export const joinWaitlist = (id: number, who: Who) => call<Answer>(`/api/events/${id}/wait`, json(who));
export const cancel = (id: number, who: Who) => call<Answer>(`/api/events/${id}/cancel`, json(who));
export const getMine = (who: Who) => call<Answer & { registrations?: MyRegistration[] }>('/api/my', json(who));

const auth = (token: string) => ({ 'x-admin-token': token });
const admin = (id: number, rest = '') => `/api/admin/events/${id}${rest}`;
export const adminEvents = (token: string) => call<{ events: EventDetail[] }>('/api/admin/events', { headers: auth(token) });
export const adminSave = (token: string, input: EventInput, id?: number) => (id === undefined
  ? call<{ event: EventDetail }>('/api/admin/events', json(input, auth(token)))
  : call<{ event: EventDetail }>(admin(id), json(input, auth(token), 'PUT')));
export const adminClose = (token: string, id: number, closed: boolean) =>
  call<{ event: EventDetail }>(admin(id, '/close'), json({ closed }, auth(token)));
export const adminRemove = (token: string, id: number) => call<object>(admin(id), { method: 'DELETE', headers: auth(token) });
export const adminAttendees = (token: string, id: number) =>
  call<{ registrations: Attendee[]; waiting: Waiting[] }>(admin(id, '/registrations'), { headers: auth(token) });
export const adminLive = (token: string, id: number) =>
  call<Live>(admin(id, '/live'), { headers: auth(token), signal: AbortSignal.timeout(4_000) });
