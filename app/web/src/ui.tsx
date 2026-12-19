import { useState } from 'react';
import type { ReactNode } from 'react';
import type { EventItem, Ticket } from './api';
import { Link } from './router';
import { formatDate } from './time';

export type Tone = 'good' | 'bad' | 'wait';
export type Note = { tone: Tone; text: string } | null;

export const Notice = ({ note }: { note: Note }) =>
  note && <p className={`notice ${note.tone}`} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>;

export function Header({ sub, wide, children }: { sub: string; wide?: boolean; children?: ReactNode }) {
  return (
    <header className="track">
      <div className={wide ? 'wrap wide' : 'wrap'}>
        <div className="name"><Link to="/" className="brand">ONMARK</Link><p>{sub}</p></div>
        {children}
      </div>
    </header>
  );
}

// 행사가 지금 어떤 상태인지. 화면마다 다르게 판단하지 않도록 한곳에서 정한다.
export type Phase = 'before' | 'open' | 'wait' | 'full' | 'closed';
export const PHASE_LABEL: Record<Phase, string> = { before: '오픈 전', open: '신청 중', wait: '대기 가능', full: '매진', closed: '마감' };
export function phaseOf(ev: EventItem, now: number): Phase {
  if (ev.closedAt) return 'closed';
  if (Date.parse(ev.opensAt) > now) return 'before';
  if (ev.remaining > 0) return 'open';
  return ev.waiting < ev.waitLimit ? 'wait' : 'full';
}

export const whenWhere = (ev: { heldAt: string | null; place: string }) =>
  [ev.heldAt && formatDate(ev.heldAt), ev.place].filter(Boolean).join(', ');

export const Lane = ({ ev }: { ev: EventItem }) => (
  <div className="lane" aria-hidden="true"><div style={{ width: `${(1 - ev.remaining / ev.capacity) * 100}%` }} /></div>
);

// 신청 결과를 육상 선수가 가슴에 다는 번호표 모양으로 보여 준다.
export function Bib({ title, ticket, meta, children }: { title: string; ticket: Ticket; meta?: string; children?: ReactNode }) {
  const waiting = ticket.status === 'WAITING';
  return (
    <div className={waiting ? 'bib waiting' : 'bib'}>
      <p className="bib-title">{title}</p>
      <p className="bib-no">
        <span>{waiting ? '대기' : '신청 번호'}</span>
        <strong>{waiting ? ticket.position : ticket.ticketNo ?? '-'}</strong>
      </p>
      <p className="bib-text">
        {waiting
          ? ticket.position === 1 ? '자리가 나면 바로 신청됩니다.' : `앞에 ${ticket.position - 1}명이 있습니다. 자리가 나면 순서대로 신청됩니다.`
          : ticket.ticketNo ? `${ticket.ticketNo}번째로 신청됐습니다.` : '신청됐습니다.'}
      </p>
      {meta && <p className="bib-meta">{meta}</p>}
      {children}
    </div>
  );
}

// 되돌릴 수 없는 일은 한 번 더 묻는다.
export function Confirm({ label, name, yes, no, busy, onYes }: {
  label: string; name?: string; yes: string; no: string; busy: boolean; onYes: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="plain" aria-label={name} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="ask">
      <button type="button" className="danger" disabled={busy} onClick={() => { setAsking(false); onYes(); }}>{yes}</button>
      <button type="button" className="plain" onClick={() => setAsking(false)}>{no}</button>
    </div>
  );
}

// 클립보드는 https에서만 쓸 수 있다. 막혀 있으면 직접 복사할 수 있게 주소를 보여 준다.
export function CopyLink({ id }: { id: number }) {
  const [state, setState] = useState<'idle' | 'done' | 'manual'>('idle');
  const url = `${window.location.origin}/e/${id}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setState('done');
      setTimeout(setState, 2000, 'idle');
    } catch { setState('manual'); }
  };
  if (state === 'manual') return <input className="link" readOnly aria-label="신청 링크" value={url} autoFocus onFocus={(e) => e.target.select()} />;
  return <button type="button" className="plain" onClick={() => void copy()}>{state === 'done' ? '복사했습니다' : '신청 링크 복사'}</button>;
}
