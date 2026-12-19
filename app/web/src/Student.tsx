import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api';
import type { EventItem, MyRegistration, Who } from './api';
import { formatDate, formatLeft, formatStamp, useNow } from './time';

type Notice = { tone: 'good' | 'bad' | 'wait'; text: string };
const POLL_MS = 3000;

// 남은 자리를 주기적으로 다시 받는다. 화면을 안 보고 있을 때는 쉰다.
function useEvents() {
  const [events, setEvents] = useState<EventItem[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [stale, setStale] = useState(false);

  const reload = useCallback(async () => {
    try {
      const { body } = await api.getEvents();
      setEvents(body.events);
      setOffset(body.now - Date.now());
      setStale(false);
    } catch {
      setStale(true);
    }
  }, []);

  useEffect(() => {
    let timer: number;
    let stopped = false;
    const loop = async () => {
      if (!document.hidden) await reload();
      // 여러 사람의 요청이 같은 순간에 겹치지 않게 간격을 조금씩 다르게 한다.
      if (!stopped) timer = window.setTimeout(loop, POLL_MS + Math.random() * 1000);
    };
    void loop();
    const onShow = () => { if (!document.hidden) void reload(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [reload]);

  return { events, offset, stale, reload };
}

const lockedText = (sec = 60) => `비밀번호를 여러 번 틀려 잠시 막았습니다. ${Math.ceil(sec / 60)}분 뒤에 다시 해 주세요.`;
const NO_MATCH = '신청 내역이 없거나 비밀번호가 다릅니다.';

export function Student() {
  const { events, offset, stale, reload } = useEvents();
  const now = useNow(offset);
  const [who, setWho] = useState<Who>({ studentId: '', pin: '' });
  const [formError, setFormError] = useState('');
  const [notices, setNotices] = useState<Record<number, Notice>>({});
  const [mine, setMine] = useState<MyRegistration[] | null>(null);
  const [mineNotice, setMineNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const sidRef = useRef<HTMLInputElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);

  const notify = (id: number, tone: Notice['tone'], text: string) => setNotices((n) => ({ ...n, [id]: { tone, text } }));

  function edit(next: Partial<Who>) {
    setWho((w) => ({ ...w, ...next }));
    setFormError('');
    setMine(null); // 다른 사람 정보로 바꾸면 앞 사람의 신청 내역을 지운다.
    setMineNotice(null);
    setNotices({});
  }

  function checkForm() {
    if (who.studentId.length !== 8) { setFormError('학번 8자리를 입력하세요.'); sidRef.current?.focus(); return false; }
    if (who.pin.length !== 4) { setFormError('비밀번호 4자리를 입력하세요.'); pinRef.current?.focus(); return false; }
    return true;
  }

  // 한 번에 하나만 보낸다. 버튼을 연달아 눌러도 두 번째부터는 무시한다.
  async function once(job: () => Promise<void>) {
    if (working.current || !checkForm()) return;
    working.current = true;
    setBusy(true);
    try { await job(); } finally { working.current = false; setBusy(false); }
  }

  const apply = (ev: EventItem) => once(async () => {
    notify(ev.id, 'wait', '신청하는 중입니다.');
    try {
      const { body } = await api.register(ev.id, who);
      if (body.result === 'OK') {
        notify(ev.id, 'good', '신청됐습니다.');
        setMine((m) => m && [...m, { eventId: ev.id, title: ev.title, createdAt: new Date(now).toISOString() }]);
      } else if (body.result === 'DUPLICATE') notify(ev.id, 'bad', '이미 신청한 행사입니다.');
      else if (body.result === 'SOLD_OUT') notify(ev.id, 'bad', '자리가 모두 찼습니다.');
      else if (body.result === 'NOT_OPEN') notify(ev.id, 'bad', '아직 신청 시간이 아닙니다.');
      else notify(ev.id, 'bad', body.error ?? '없는 행사입니다.');
    } catch {
      await confirmAfterError(ev);
    }
    void reload();
  });

  // 응답을 못 받았어도 신청은 저장됐을 수 있다. 다시 누르게 하기 전에 실제로 됐는지 확인한다.
  async function confirmAfterError(ev: EventItem) {
    notify(ev.id, 'wait', '응답이 없어 신청됐는지 확인하고 있습니다.');
    try {
      const { body } = await api.getMine(who);
      if (body.registrations?.some((r) => r.eventId === ev.id)) notify(ev.id, 'good', '신청됐습니다.');
      else if (body.result === 'LOCKED') notify(ev.id, 'bad', `신청됐는지 확인하지 못했습니다. ${lockedText(body.retryAfterSec)}`);
      else notify(ev.id, 'bad', '신청되지 않았습니다. 다시 눌러 주세요.');
    } catch {
      notify(ev.id, 'bad', '서버에 연결하지 못해 신청됐는지 알 수 없습니다. 잠시 뒤 ‘내 신청 확인’을 눌러 주세요.');
    }
  }

  const showMine = () => once(async () => {
    setMineNotice(null);
    try {
      const { body } = await api.getMine(who);
      setMine(body.registrations ?? null);
      if (body.result === 'LOCKED') setMineNotice({ tone: 'bad', text: lockedText(body.retryAfterSec) });
      else if (!body.registrations) setMineNotice({ tone: 'bad', text: NO_MATCH });
    } catch {
      setMineNotice({ tone: 'bad', text: '서버에 연결하지 못했습니다. 잠시 뒤 다시 눌러 주세요.' });
    }
  });

  const cancelMine = (r: MyRegistration) => once(async () => {
    try {
      const { body } = await api.cancel(r.eventId, who);
      if (body.result === 'OK') {
        setMine((m) => (m ?? []).filter((x) => x.eventId !== r.eventId));
        setNotices(({ [r.eventId]: _gone, ...rest }) => rest);
        setMineNotice({ tone: 'good', text: `${r.title} 신청을 취소했습니다.` });
      } else setMineNotice({ tone: 'bad', text: body.result === 'LOCKED' ? lockedText(body.retryAfterSec) : NO_MATCH });
    } catch {
      setMineNotice({ tone: 'bad', text: '취소됐는지 알 수 없습니다. ‘내 신청 확인’을 다시 눌러 주세요.' });
    }
    void reload();
  });

  return (
    <>
      <header className="track"><div className="wrap"><div className="name"><h1>ONMARK</h1><p>학생회 행사 선착순 신청</p></div></div></header>
      <main className="wrap">
        <form className="panel who" onSubmit={(e) => { e.preventDefault(); void showMine(); }}>
          <div className="fields">
            <label>학번
              <input ref={sidRef} value={who.studentId} inputMode="numeric" autoComplete="off" placeholder="8자리"
                aria-invalid={formError.startsWith('학번')}
                onChange={(e) => edit({ studentId: e.target.value.replace(/\D/g, '').slice(0, 8) })} />
            </label>
            <label>비밀번호
              <input ref={pinRef} value={who.pin} inputMode="numeric" autoComplete="off" placeholder="4자리"
                aria-invalid={formError.startsWith('비밀번호')}
                onChange={(e) => edit({ pin: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
            </label>
          </div>
          <p className="hint">비밀번호는 신청할 때 직접 정합니다. 확인하고 취소할 때 필요합니다.</p>
          {formError && <p className="notice bad" role="alert">{formError}</p>}
          <button className="plain" disabled={busy}>내 신청 확인</button>
          {mineNotice && <p className={`notice ${mineNotice.tone}`} role="status">{mineNotice.text}</p>}
          {mine && mine.length > 0 && (
            <ul className="mine">{mine.map((r) => <MineRow key={r.eventId} item={r} busy={busy} onCancel={() => cancelMine(r)} />)}</ul>
          )}
        </form>

        <h2>행사</h2>
        {stale && <p className="notice bad" role="status">서버에 연결하지 못해 남은 자리가 예전 값일 수 있습니다. 다시 연결하고 있습니다.</p>}
        {!events && !stale && <p className="empty">행사를 불러오고 있습니다.</p>}
        {events?.length === 0 && <p className="empty">아직 등록된 행사가 없습니다.</p>}
        <ul className="events">
          {events?.map((ev) => (
            <EventCard key={ev.id} ev={ev} now={now} busy={busy} notice={notices[ev.id]} onApply={() => apply(ev)} />
          ))}
        </ul>
      </main>
    </>
  );
}

function EventCard({ ev, now, busy, notice, onApply }: {
  ev: EventItem; now: number; busy: boolean; notice?: Notice; onApply: () => void;
}) {
  const left = Date.parse(ev.opensAt) - now;
  const soldOut = ev.remaining === 0;
  const done = notice?.tone === 'good';
  const label = done ? '신청됨' : left > 0 ? '오픈 전' : soldOut ? '마감' : '신청';
  return (
    <li className="panel event">
      <div className="event-top">
        <h3>{ev.title}</h3>
        <button className="go" disabled={busy || done || left > 0 || soldOut} onClick={onApply} aria-label={`${ev.title} ${label}`}>{label}</button>
      </div>
      <div className="lane" aria-hidden="true"><div style={{ width: `${(1 - ev.remaining / ev.capacity) * 100}%` }} /></div>
      {left > 0
        ? <p className="seats"><strong className="clock">{formatLeft(left)}</strong> 뒤 오픈 <span className="line">{formatDate(ev.opensAt)}, 정원 {ev.capacity}명</span></p>
        : <p className="seats">남은 자리 <strong>{ev.remaining}</strong> <span>/ {ev.capacity}</span></p>}
      {notice && <p className={`notice ${notice.tone}`} role="status">{notice.text}</p>}
    </li>
  );
}

function MineRow({ item, busy, onCancel }: { item: MyRegistration; busy: boolean; onCancel: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <li>
      <div><b>{item.title}</b><span>{formatStamp(item.createdAt)} 신청</span></div>
      {asking
        ? <div className="ask">
            <button type="button" className="danger" disabled={busy} onClick={onCancel}>신청 취소</button>
            <button type="button" className="plain" onClick={() => setAsking(false)}>그대로 두기</button>
          </div>
        : <button type="button" className="plain" onClick={() => setAsking(true)}>취소</button>}
    </li>
  );
}
