import { useState } from 'react';
import type { FormEvent } from 'react';
import * as api from './api';
import type { Attendee, EventDetail, EventInput, Waiting } from './api';
import { useJob, useTitle } from './hooks';
import { LiveBoard } from './LiveBoard';
import { formatDate, formatShort, formatStamp, toLocalInput } from './time';
import { Confirm, CopyLink, Header, Lane, Notice, PHASE_LABEL, phaseOf, whenWhere } from './ui';
import type { Note } from './ui';

const OFFLINE = '서버에 연결하지 못했습니다. 잠시 뒤 다시 해 주세요.';

// 엑셀이 한글을 깨뜨리지 않게 맨 앞에 BOM을 붙인다.
function downloadCsv(ev: EventDetail, list: People) {
  const lines = ['구분,번호,학번,신청 시각',
    ...list.registrations.map((r) => `신청,${r.ticketNo ?? ''},${r.studentId},"${formatStamp(r.createdAt)}"`),
    ...list.waiting.map((r, i) => `대기,${i + 1},${r.studentId},"${formatStamp(r.createdAt)}"`)];
  const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${ev.title.replace(/[\\/:*?"<>|]/g, '_')}_신청자.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Admin() {
  // 토큰은 메모리에만 둔다. 새로고침하면 다시 입력해야 하지만 공용 PC에 남지 않는다.
  const [token, setToken] = useState('');
  const [events, setEvents] = useState<EventDetail[] | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [creating, setCreating] = useState(false);
  const [liveId, setLiveId] = useState<number | null>(null);
  useTitle('학생회 관리');

  async function load() {
    try {
      const { status, body } = await api.adminEvents(token);
      if (status === 200) setEvents(body.events);
      else setNote({ tone: 'bad', text: body.error ?? OFFLINE });
      return status === 200;
    } catch { setNote({ tone: 'bad', text: OFFLINE }); return false; }
  }

  const live = events?.find((ev) => ev.id === liveId);
  return (
    <>
      <Header sub="학생회 관리" wide={!!live} />
      <main className={live ? 'wrap wide' : 'wrap'}>
        {!events ? (
          <form className="panel lift who" onSubmit={(e) => { e.preventDefault(); setNote(null); void load(); }}>
            <label>관리자 토큰
              <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value.trim())} />
            </label>
            <Notice note={note} />
            <button className="go big" disabled={!token}>들어가기</button>
          </form>
        ) : live ? (
          <LiveBoard token={token} first={live} onBack={() => { setLiveId(null); void load(); }} />
        ) : (
          <div className="lift">
            <div className="panel bar">
              <h1>행사</h1>
              <button className="plain" onClick={() => { setNote(null); void load(); }}>새로고침</button>
              {!creating && <button className="go" onClick={() => { setNote(null); setCreating(true); }}>행사 만들기</button>}
            </div>
            {creating && (
              <EventForm token={token} onCancel={() => setCreating(false)}
                onSaved={(ev) => { setCreating(false); setNote({ tone: 'good', text: `${ev.title} 행사를 만들었습니다.` }); void load(); }} />
            )}
            <Notice note={note} />
            {events.length === 0 && !creating && <p className="panel empty">아직 만든 행사가 없습니다.</p>}
            <ul className="events">
              {events.map((ev) => (
                <AdminEvent key={ev.id} ev={ev} token={token} onLive={() => setLiveId(ev.id)}
                  onDone={(text) => { setNote({ tone: 'good', text }); void load(); }} />
              ))}
            </ul>
          </div>
        )}
      </main>
    </>
  );
}

const iso = (local: string) => new Date(local).toISOString(); // 입력값은 이 기기의 시간대 기준이다.

function EventForm({ token, ev, onSaved, onCancel }: { token: string; ev?: EventDetail; onSaved: (ev: EventDetail) => void; onCancel: () => void }) {
  const [f, setF] = useState({
    title: ev?.title ?? '', place: ev?.place ?? '', description: ev?.description ?? '',
    heldAt: ev?.heldAt ? toLocalInput(ev.heldAt) : '', opensAt: ev ? toLocalInput(ev.opensAt) : '',
    capacity: ev ? String(ev.capacity) : '', waitLimit: ev ? String(ev.waitLimit) : '0',
  });
  const [note, setNote] = useState<Note>(null);
  const { busy, run } = useJob();
  const bind = (name: keyof typeof f) => ({
    name, value: f[name],
    onChange: (e: { target: { value: string } }) => setF((x) => ({ ...x, [name]: e.target.value })),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const input: EventInput = {
        title: f.title, place: f.place, description: f.description, heldAt: f.heldAt ? iso(f.heldAt) : null,
        capacity: Number(f.capacity), waitLimit: Number(f.waitLimit), opensAt: iso(f.opensAt),
      };
      try {
        const { status, body } = await api.adminSave(token, input, ev?.id);
        if (status < 300) onSaved(body.event);
        else setNote({ tone: 'bad', text: body.error ?? OFFLINE });
      } catch { setNote({ tone: 'bad', text: '저장됐는지 알 수 없습니다. 새로고침으로 목록을 먼저 확인하세요.' }); }
    });
  };

  return (
    <form className={ev ? 'who editing' : 'panel who'} onSubmit={submit} aria-label={ev ? '행사 수정' : '행사 만들기'}>
      <label>이름<input required maxLength={60} autoFocus {...bind('title')} /></label>
      <div className="fields">
        <label>정원<input required type="number" min={1} max={10000} {...bind('capacity')} /></label>
        <label>대기 인원<input required type="number" min={0} max={10000} {...bind('waitLimit')} /></label>
      </div>
      <label>오픈 시각<input required type="datetime-local" {...bind('opensAt')} /></label>
      <label>행사 날짜 (선택)<input type="datetime-local" {...bind('heldAt')} /></label>
      <label>장소 (선택)<input maxLength={60} {...bind('place')} /></label>
      <label>안내 (선택)<textarea maxLength={1000} rows={4} {...bind('description')} /></label>
      <p className="hint">대기 인원이 0이면 대기를 받지 않습니다.{ev && ' 정원을 늘리면 대기자부터 순서대로 신청됩니다.'}</p>
      <Notice note={note} />
      <div className="ask">
        <button className="go" disabled={busy}>{ev ? '저장' : '만들기'}</button>
        <button type="button" className="plain" onClick={onCancel}>닫기</button>
      </div>
    </form>
  );
}

type People = { registrations: Attendee[]; waiting: Waiting[] };

function AdminEvent({ ev, token, onLive, onDone }: { ev: EventDetail; token: string; onLive: () => void; onDone: (text: string) => void }) {
  const [list, setList] = useState<People | null>(null);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const { busy, run } = useJob();
  const taken = ev.capacity - ev.remaining;

  const act = (call: () => Promise<{ status: number; body: { error?: string } }>, done: () => void) => run(async () => {
    setNote(null);
    try {
      const { status, body } = await call();
      if (status === 200) done();
      else setNote({ tone: 'bad', text: body.error ?? OFFLINE });
    } catch { setNote({ tone: 'bad', text: OFFLINE }); }
  });
  const toggleList = () => {
    if (list) return setList(null);
    void act(async () => {
      const r = await api.adminAttendees(token, ev.id);
      if (r.status === 200) setList(r.body);
      return r;
    }, () => {});
  };

  return (
    <li className="panel event">
      <div className="event-top">
        <h2>{ev.title}</h2>
        <span className="tag">{PHASE_LABEL[phaseOf(ev, Date.now())]}</span>
      </div>
      <Lane ev={ev} />
      <p className="seats">
        신청 <strong>{taken}</strong> / {ev.capacity}{ev.waitLimit > 0 && <>, 대기 <strong>{ev.waiting}</strong> / {ev.waitLimit}</>}
        <span className="line">{formatDate(ev.opensAt)} 오픈</span>
        {whenWhere(ev) && <span className="line">행사: {whenWhere(ev)}</span>}
      </p>
      <div className="tools" role="group" aria-label={ev.title}>
        <button className="go" onClick={onLive}>상황판</button>
        <button className="plain" onClick={toggleList} aria-expanded={!!list}>{list ? '명단 닫기' : '명단 보기'}</button>
        <button className="plain" onClick={() => setEditing(!editing)} aria-expanded={editing}>수정</button>
        {ev.closedAt
          ? <button className="plain" disabled={busy} onClick={() => void act(() => api.adminClose(token, ev.id, false), () => onDone(`${ev.title} 신청을 다시 열었습니다.`))}>다시 열기</button>
          : <Confirm label="마감" yes="지금 마감" no="그대로 두기" busy={busy}
              onYes={() => void act(() => api.adminClose(token, ev.id, true), () => onDone(`${ev.title} 신청을 마감했습니다.`))} />}
        {taken === 0 && ev.waiting === 0 && (
          <Confirm label="삭제" yes="행사 삭제" no="그대로 두기" busy={busy}
            onYes={() => void act(() => api.adminRemove(token, ev.id), () => onDone(`${ev.title} 행사를 지웠습니다.`))} />
        )}
        <CopyLink id={ev.id} />
      </div>
      <Notice note={note} />
      {editing && (
        <EventForm token={token} ev={ev} onCancel={() => setEditing(false)}
          onSaved={(saved) => { setEditing(false); setList(null); onDone(`${saved.title} 행사를 고쳤습니다.`); }} />
      )}
      {list && (list.registrations.length === 0 ? <p className="empty">아직 신청한 사람이 없습니다.</p> : (
        <>
          <div className="scroll" tabIndex={0} role="region" aria-label={`${ev.title} 명단`}>
            <table>
              <thead><tr><th>번호</th><th>학번</th><th>신청 시각</th></tr></thead>
              <tbody>
                {list.registrations.map((r) => <tr key={r.studentId}><td>{r.ticketNo ?? ''}</td><td>{r.studentId}</td><td>{formatShort(r.createdAt)}</td></tr>)}
                {list.waiting.map((r, i) => <tr key={r.studentId} className="soft"><td>대기 {i + 1}</td><td>{r.studentId}</td><td>{formatShort(r.createdAt)}</td></tr>)}
              </tbody>
            </table>
          </div>
          <button className="plain" onClick={() => downloadCsv(ev, list)}>엑셀용 파일(CSV) 받기</button>
        </>
      ))}
    </li>
  );
}
