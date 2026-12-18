export type EventItem = { id: number; title: string; capacity: number; remaining: number; opensAt: string };
export type MyRegistration = { eventId: number; title: string; createdAt: string };
export type Attendee = { studentId: string; createdAt: string };
export type Result = 'OK' | 'SOLD_OUT' | 'DUPLICATE' | 'NOT_OPEN' | 'NOT_FOUND' | 'WRONG_PIN' | 'LOCKED';

// 서버가 처리했는지 알 수 없는 실패(연결 끊김, 시간 초과, 5xx). 거절 응답과 구분한다.
export class Unreachable extends Error {}

type Reply<T> = { status: number; body: T & { error?: string } };

async function call<T>(path: string, init: RequestInit = {}): Promise<Reply<T>> {
  let res: Response;
  let body: T & { error?: string };
  try {
    res = await fetch(path, { ...init, signal: AbortSignal.timeout(10_000) });
    body = await res.json();
  } catch {
    throw new Unreachable();
  }
  if (res.status >= 500) throw new Unreachable();
  return { status: res.status, body };
}

const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});

export type Who = { studentId: string; pin: string };
type Answer = { result?: Result; retryAfterSec?: number };

export const getEvents = () => call<{ events: EventItem[]; now: number }>('/api/events');
export const register = (id: number, who: Who) => call<Answer>(`/api/events/${id}/register`, json(who));
export const cancel = (id: number, who: Who) => call<Answer>(`/api/events/${id}/cancel`, json(who));
export const getMine = (who: Who) => call<Answer & { registrations?: MyRegistration[] }>('/api/my', json(who));

const auth = (token: string) => ({ 'x-admin-token': token });
export const adminEvents = (token: string) =>
  call<{ events: EventItem[] }>('/api/admin/events', { headers: auth(token) });
export const adminCreate = (token: string, ev: { title: string; capacity: number; opensAt: string }) =>
  call<{ event: EventItem }>('/api/admin/events', json(ev, auth(token)));
export const adminAttendees = (token: string, id: number) =>
  call<{ event: EventItem; registrations: Attendee[] }>(`/api/admin/events/${id}/registrations`, { headers: auth(token) });
