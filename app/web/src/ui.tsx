import { useState } from 'react';
import type { ReactNode } from 'react';
import type { EventItem, Ticket } from './api';
import { Link } from './router';
import { formatDate } from './time';

export type Tone = 'good' | 'bad' | 'wait';
export type Note = { tone: Tone; text: string } | null;

export const Notice = ({ note }: { note: Note }) =>
  note && <p className={`notice ${note.tone}`} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>;

// 이름의 첫 글자 O이면서, 출발선이 그어진 트랙
export const Logo = ({ size = 40 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
    <rect width="48" height="48" rx="12" fill="#fff" />
    <g transform="rotate(-24 24 24)">
      <rect x="8.5" y="14.5" width="31" height="19" rx="9.5" fill="none" stroke="#4cbcf7" strokeWidth="8" />
      <path d="M21 29.5v8" stroke="#0b2a4a" strokeWidth="5" />
    </g>
  </svg>
);

// 레인은 바닥을 따라 오다가 오른쪽에서 휘어 올라간다. 중심이 같은 원이라 간격이 일정하다.
const Lanes = () => (
  <svg className="lanes" viewBox="0 0 2400 176" aria-hidden="true">
    <g fill="none" stroke="#fff" strokeWidth="2.5">
      {[78, 102, 126, 150].map((r) => <path key={r} d={`M0 ${r}H2212A${r} ${r} 0 0 0 ${2212 + r} 0`} />)}
    </g>
  </svg>
);

// 학생회 메뉴는 학생회로 들어온 사람에게만 보인다. 로고는 지금 있는 쪽의 첫 화면으로 간다.
export function Header({ path, council }: { path: string; council: boolean }) {
  const admin = path.startsWith('/admin');
  return (
    <header className={council ? 'track council' : 'track'}>
      <Lanes />
      <div className="wrap">
        <Link to={admin ? '/admin' : '/'} className="brand"><Logo /><span>ONMARK</span></Link>
        <nav>
          <Link to="/" current={path === '/'}>행사</Link>
          <Link to="/my" current={path === '/my'}>내 신청</Link>
          {council && <Link to="/admin" current={admin}>학생회</Link>}
        </nav>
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

export const Tag = ({ phase, children }: { phase: Phase; children?: ReactNode }) => <span className={`tag ${phase}`}>{children ?? PHASE_LABEL[phase]}</span>;

const ICONS = {
  date: <><rect x="3" y="4.5" width="14" height="12.5" rx="2.5" /><path d="M3 8.5h14M7 2.5v4M13 2.5v4" /></>,
  place: <><path d="M10 18s6-5.4 6-10a6 6 0 0 0-12 0c0 4.6 6 10 6 10Z" /><circle cx="10" cy="8" r="2.2" /></>,
  people: <><circle cx="10" cy="6.5" r="3.5" /><path d="M3.5 17c.6-3.5 3.2-5 6.5-5s5.9 1.5 6.5 5" /></>,
};
const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>
);
// 행사 날짜, 장소, 정원. 보여 줄 것이 없으면 자리를 차지하지 않는다.
export const Meta = ({ ev, seats = true }: { ev: EventItem; seats?: boolean }) => (seats || ev.heldAt || ev.place) && (
  <ul className="meta">
    {ev.heldAt && <li><Icon name="date" />{formatDate(ev.heldAt)}</li>}
    {ev.place && <li><Icon name="place" />{ev.place}</li>}
    {seats && <li><Icon name="people" />정원 {ev.capacity}명{ev.waitLimit > 0 && `, 대기 ${ev.waitLimit}명`}</li>}
  </ul>
);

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
