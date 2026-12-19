import { useState } from 'react';
import type { FormEvent } from 'react';
import * as api from './api';
import type { EventDetail, EventItem, MyRegistration, Ticket, Who } from './api';
import { useJob, usePolling, useTitle } from './hooks';
import { Link, usePath } from './router';
import { formatDate, formatLeft, formatStamp, useNow } from './time';
import { Bib, Confirm, CopyLink, Header, Lane, Meta, Notice, phaseOf, Tag, whenWhere } from './ui';
import type { Note, Phase } from './ui';

// 여러 사람의 요청이 같은 순간에 겹치지 않게 간격을 조금씩 다르게 한다.
const jitter = (ms: number) => ms + Math.random() * 1000;
const lockedText = (sec = 60) => `비밀번호를 여러 번 틀려 잠시 막았습니다. ${Math.ceil(sec / 60)}분 뒤에 다시 해 주세요.`;
const NO_MATCH = '신청 내역이 없거나 비밀번호가 다릅니다.';
const OFFLINE = '서버에 연결하지 못했습니다. 잠시 뒤 다시 눌러 주세요.';

// 학번과 비밀번호는 화면을 옮겨 다녀도 남지만, 저장하지 않으므로 탭을 닫으면 사라진다.
type Identity = {
  who: Who; edit: (next: Partial<Who>) => void;
  tickets: Record<number, Ticket>; setTicket: (eventId: number, ticket: Ticket | null) => void;
};

export function Student() {
  const path = usePath();
  const [who, setWho] = useState<Who>({ studentId: '', pin: '' });
  const [tickets, setTickets] = useState<Record<number, Ticket>>({});
  const identity: Identity = {
    who, tickets,
    edit: (next) => { setWho((w) => ({ ...w, ...next })); setTickets({}); }, // 다른 사람으로 바꾸면 앞 사람의 번호표를 지운다.
    setTicket: (id, ticket) => setTickets(({ [id]: _old, ...rest }) => (ticket ? { ...rest, [id]: ticket } : rest)),
  };
  const eventId = Number(/^\/e\/(\d+)$/.exec(path)?.[1]);
  return (
    <>
      <Header>
        <nav><Link to="/" current={path === '/'}>행사</Link><Link to="/my" current={path === '/my'}>내 신청</Link></nav>
      </Header>
      <main className={path === '/my' ? 'wrap narrow' : 'wrap'}>
        {eventId ? <EventPage key={eventId} id={eventId} identity={identity} /> : path === '/my' ? <MyPage identity={identity} /> : <EventList />}
      </main>
    </>
  );
}

// ---------- 행사 목록 ----------
const GROUPS: [string, Phase[]][] = [['지금 신청', ['open', 'wait']], ['오픈 예정', ['before']], ['마감', ['full', 'closed']]];

function EventList() {
  useTitle('');
  const { value, stale } = usePolling(async () => {
    const { body } = await api.getEvents();
    return { events: body.events, offset: body.now - Date.now() };
  }, () => jitter(3000));
  const now = useNow(value?.offset ?? 0);
  const events = (value?.events ?? []).map((ev) => ({ ev, phase: phaseOf(ev, now) })).sort((a, b) => a.ev.opensAt.localeCompare(b.ev.opensAt));
  const next = events.find((x) => x.phase === 'before')?.ev; // 가장 먼저 열리는 행사는 크게 보여 준다
  const groups = GROUPS.map(([name, phases]) => ({ name, events: events.filter((x) => phases.includes(x.phase) && x.ev !== next) }))
    .filter((g) => g.events.length);

  return (
    <div className="stack">
      {stale && <Notice note={{ tone: 'bad', text: '서버에 연결하지 못해 남은 자리가 예전 값일 수 있습니다. 다시 연결하고 있습니다.' }} />}
      {!value && !stale && <p className="panel empty">행사를 불러오고 있습니다.</p>}
      {value?.events.length === 0 && <p className="panel empty">아직 등록된 행사가 없습니다.</p>}
      {next && (
        <Link to={`/e/${next.id}`} className="panel next">
          <span className="label">다음 오픈</span>
          <h2>{next.title}</h2>
          <span className="clock">{formatLeft(Date.parse(next.opensAt) - now)}</span>
          <span>{formatDate(next.opensAt)}에 열립니다</span>
        </Link>
      )}
      {groups.map((g) => (
        <section key={g.name} className="group">
          <h2>{g.name}</h2>
          <ul className="cards">{g.events.map(({ ev, phase }) => <li key={ev.id}><EventCard ev={ev} phase={phase} now={now} /></li>)}</ul>
        </section>
      ))}
    </div>
  );
}

function EventCard({ ev, phase, now }: { ev: EventItem; phase: Phase; now: number }) {
  return (
    <Link to={`/e/${ev.id}`} className="panel card">
      <div className="card-top"><h3>{ev.title}</h3><Tag phase={phase} /></div>
      <Meta ev={ev} />
      {phase === 'before' && <p className="card-foot"><span><b className="clock">{formatLeft(Date.parse(ev.opensAt) - now)}</b> 뒤 오픈</span></p>}
      {(phase === 'open' || phase === 'wait') && (
        <div className="card-foot">
          {phase === 'open' ? <span>남은 자리 <b>{ev.remaining}</b> / {ev.capacity}</span> : <span>매진, 대기 <b>{ev.waiting}</b> / {ev.waitLimit}</span>}
          <Lane ev={ev} />
        </div>
      )}
    </Link>
  );
}

// ---------- 행사 페이지 ----------
function EventPage({ id, identity }: { id: number; identity: Identity }) {
  const { who, tickets, setTicket } = identity;
  const [note, setNote] = useState<Note>(null);
  const [fullAt, setFullAt] = useState(0);
  const { busy, run } = useJob();
  const { value, stale, reload } = usePolling(async () => {
    const { status, body } = await api.getEvent(id);
    return { ev: status === 200 ? body.event : null, offset: status === 200 ? body.now - Date.now() : 0 };
  }, (v) => {
    // 오픈 전에는 바뀌는 값이 거의 없으니 천천히 받고, 열리는 때에 맞춰 다시 받는다.
    const left = v?.ev ? Date.parse(v.ev.opensAt) - Date.now() - v.offset : 0;
    return jitter(left > 0 ? Math.min(left, 10_000) : 3000);
  });
  const now = useNow(value?.offset ?? 0);
  const ev = value?.ev;
  useTitle(ev?.title ?? '');

  if (!value) return <p className="panel empty">{stale ? OFFLINE : '행사를 불러오고 있습니다.'}</p>;
  if (!ev) return <div className="panel empty"><p>없는 행사입니다. 지워졌거나 주소가 잘못됐습니다.</p><Link to="/">행사 목록 보기</Link></div>;

  // 방금 매진이라고 들었으면 다음 갱신을 기다리지 않고 대기로 바꿔 보여 준다.
  const shown = Date.now() - fullAt < 4000 ? { ...ev, remaining: 0 } : ev;
  const phase = phaseOf(shown, now);
  const ticket = tickets[id];

  const apply = () => run(async () => {
    const waiting = phase === 'wait';
    setNote({ tone: 'wait', text: waiting ? '대기를 신청하는 중입니다.' : '신청하는 중입니다.' });
    try {
      const { body } = await (waiting ? api.joinWaitlist : api.register)(id, who);
      setNote(null);
      if (body.result === 'OK') setTicket(id, { status: 'CONFIRMED', ticketNo: body.ticketNo ?? null });
      else if (body.result === 'WAITING') setTicket(id, { status: 'WAITING', position: body.position ?? 1 });
      else setNote({ tone: 'bad', text: refusal(ev, body.result, body.error) });
      if (body.result === 'SOLD_OUT') setFullAt(Date.now());
    } catch {
      await confirmAfterError();
    }
    void reload();
  });

  // 응답을 못 받았어도 신청은 저장됐을 수 있다. 다시 누르게 하기 전에 실제로 됐는지 확인한다.
  async function confirmAfterError() {
    setNote({ tone: 'wait', text: '응답이 없어 신청됐는지 확인하고 있습니다.' });
    try {
      const { body } = await api.getMine(who);
      const found = body.registrations?.find((r) => r.eventId === id);
      if (found) { setTicket(id, found); setNote(null); }
      else if (body.result === 'LOCKED') setNote({ tone: 'bad', text: `신청됐는지 확인하지 못했습니다. ${lockedText(body.retryAfterSec)}` });
      else setNote({ tone: 'bad', text: '신청되지 않았습니다. 다시 눌러 주세요.' });
    } catch {
      setNote({ tone: 'bad', text: '서버에 연결하지 못해 신청됐는지 알 수 없습니다. 잠시 뒤 ‘내 신청’에서 확인해 주세요.' });
    }
  }

  return (
    <div className="event-page">
      <article className="panel info">
        <Tag phase={phase} />
        <h1>{ev.title}</h1>
        <Meta ev={ev} />
        <Board ev={shown} phase={phase} now={now} />
      </article>
      <section className="action stack" aria-label="신청">
        {stale && <Notice note={{ tone: 'bad', text: '서버에 연결하지 못해 남은 자리가 예전 값일 수 있습니다. 다시 연결하고 있습니다.' }} />}
        {ticket ? (
          <div role="status">
            <Bib title={ev.title} ticket={ticket} meta={whenWhere(ev)}>
              <Link to="/my">내 신청에서 확인하거나 취소하기</Link>
            </Bib>
          </div>
        ) : phase === 'closed' || phase === 'full' ? (
          <div className="panel stack">
            <Notice note={note} />
            <p>지금은 신청할 수 없습니다. 이미 신청했다면 <Link to="/my">내 신청</Link>에서 번호를 확인할 수 있습니다.</p>
          </div>
        ) : (
          <div className="panel">
            <WhoForm identity={identity} busy={busy} onEdit={() => setNote(null)} onSubmit={apply} disabled={phase === 'before'}
              submit={phase === 'before' ? '오픈 전' : phase === 'wait' ? '대기 신청하기' : '신청하기'}
              hint={phase === 'before' ? '미리 입력해 두면 열리자마자 누를 수 있습니다. 비밀번호는 직접 정합니다.' : '비밀번호는 직접 정합니다. 확인하고 취소할 때 필요합니다.'}>
              <Notice note={note} />
            </WhoForm>
          </div>
        )}
      </section>
      <section className="panel about">
        {ev.description && <><h2>안내</h2><p>{ev.description}</p></>}
        <CopyLink id={id} />
      </section>
    </div>
  );
}

function refusal(ev: EventDetail, result?: api.Result, error?: string) {
  switch (result) {
    case 'SOLD_OUT': return ev.waitLimit > 0 ? '방금 자리가 모두 찼습니다. 대기를 신청할 수 있습니다.' : '자리가 모두 찼습니다.';
    case 'WAIT_FULL': return '대기 인원도 모두 찼습니다.';
    case 'DUPLICATE': return '이미 신청한 행사입니다. ‘내 신청’에서 번호를 확인하세요.';
    case 'ALREADY_WAITING': return '이미 대기 중입니다. ‘내 신청’에서 순번을 확인하세요.';
    case 'NOT_OPEN': return '아직 신청 시간이 아닙니다.';
    case 'CLOSED': return '신청이 마감됐습니다.';
    default: return error ?? '없는 행사입니다.';
  }
}

// 가장 크게 보이는 값 하나: 오픈 전에는 남은 시간, 열린 뒤에는 남은 자리
function Board({ ev, phase, now }: { ev: EventDetail; phase: Phase; now: number }) {
  if (phase === 'before') {
    const left = Date.parse(ev.opensAt) - now;
    return (
      <div className={left <= 60_000 ? 'board ready' : 'board'}>
        <p className="board-label">{left <= 60_000 ? '제자리에' : '오픈까지'}</p>
        <p className="board-value clock">{formatLeft(left)}</p>
        <p className="soft">{formatDate(ev.opensAt)}에 열립니다</p>
      </div>
    );
  }
  if (phase === 'closed') return <div className="board"><p className="board-label">신청 마감</p><p className="soft">{formatDate(ev.closedAt!)}에 마감했습니다.</p></div>;
  return (
    <div className="board">
      <p className="board-label">남은 자리</p>
      <p className="board-value">{ev.remaining} <span>/ {ev.capacity}</span></p>
      <Lane ev={ev} />
      {ev.remaining === 0 && ev.waitLimit > 0 && <p className="soft">대기 {ev.waiting}명 / {ev.waitLimit}명까지</p>}
    </div>
  );
}

// ---------- 학번·비밀번호 ----------
const FIELDS = [['studentId', '학번', 8], ['pin', '비밀번호', 4]] as const;

function WhoForm({ identity, busy, submit, disabled, hint, onSubmit, onEdit, children }: {
  identity: Identity; busy: boolean; submit: string; disabled?: boolean; hint: string;
  onSubmit: () => void; onEdit: () => void; children?: React.ReactNode;
}) {
  const [wrong, setWrong] = useState<keyof Who | null>(null);
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const missing = FIELDS.find(([name, , size]) => identity.who[name].length !== size);
    setWrong(missing?.[0] ?? null);
    if (missing) (e.currentTarget.elements.namedItem(missing[0]) as HTMLInputElement).focus();
    else if (!disabled) onSubmit();
  };
  const wrongField = FIELDS.find(([name]) => name === wrong);
  return (
    <form className="who" onSubmit={send}>
      <div className="fields">
        {FIELDS.map(([name, label, size]) => (
          <label key={name}>{label}
            <input name={name} value={identity.who[name]} inputMode="numeric" autoComplete="off" placeholder={`${size}자리`}
              readOnly={busy} aria-invalid={wrong === name}
              onChange={(e) => { identity.edit({ [name]: e.target.value.replace(/\D/g, '').slice(0, size) }); setWrong(null); onEdit(); }} />
          </label>
        ))}
      </div>
      <p className="hint">{hint}</p>
      {wrongField && <Notice note={{ tone: 'bad', text: `${wrongField[1]} ${wrongField[2]}자리를 입력하세요.` }} />}
      {children}
      <button className="go big" disabled={busy || disabled}>{submit}</button>
    </form>
  );
}

// ---------- 내 신청 ----------
function MyPage({ identity }: { identity: Identity }) {
  useTitle('내 신청');
  const { who, setTicket } = identity;
  const [mine, setMine] = useState<MyRegistration[] | null>(null);
  const [note, setNote] = useState<Note>(null);
  const { busy, run } = useJob();

  const show = () => run(async () => {
    setNote(null);
    try {
      const { body } = await api.getMine(who);
      setMine(body.registrations ?? null);
      if (body.result === 'LOCKED') setNote({ tone: 'bad', text: lockedText(body.retryAfterSec) });
      else if (!body.registrations) setNote({ tone: 'bad', text: NO_MATCH });
    } catch { setNote({ tone: 'bad', text: OFFLINE }); }
  });

  const cancel = (r: MyRegistration) => run(async () => {
    try {
      const { body } = await api.cancel(r.eventId, who);
      if (body.result === 'OK') {
        setMine((m) => (m ?? []).filter((x) => x.eventId !== r.eventId));
        setTicket(r.eventId, null);
        setNote({ tone: 'good', text: `${r.title} ${r.status === 'WAITING' ? '대기를' : '신청을'} 취소했습니다.` });
      } else setNote({ tone: 'bad', text: body.result === 'LOCKED' ? lockedText(body.retryAfterSec) : NO_MATCH });
    } catch {
      setNote({ tone: 'bad', text: '취소됐는지 알 수 없습니다. ‘내 신청 확인’을 다시 눌러 주세요.' });
    }
  });

  return (
    <div className="stack">
      <div className="panel stack">
        <h1>내 신청</h1>
        <WhoForm identity={identity} busy={busy} submit="내 신청 확인" hint="신청할 때 입력한 학번과 비밀번호를 넣으세요."
          onEdit={() => { setMine(null); setNote(null); }} onSubmit={show}>
          <Notice note={note} />
        </WhoForm>
      </div>
      {mine && (
        <ul className="bibs" aria-label="신청 목록">
          {mine.map((r) => (
            <li key={r.eventId}>
              <Bib title={r.title} ticket={r} meta={whenWhere(r)}>
                <p className="bib-meta">{formatStamp(r.createdAt)}에 누름</p>
                <Confirm label="취소" name={`${r.title} 취소`} yes={r.status === 'WAITING' ? '대기 취소' : '신청 취소'} no="그대로 두기" busy={busy} onYes={() => void cancel(r)} />
              </Bib>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
