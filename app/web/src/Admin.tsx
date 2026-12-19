import { useState } from 'react';
import type { FormEvent } from 'react';
import * as api from './api';
import type { Attendee, EventItem } from './api';
import { formatDate, formatStamp } from './time';

const OFFLINE = '서버에 연결하지 못했습니다. 잠시 뒤 다시 해 주세요.';

// 엑셀이 한글을 깨뜨리지 않게 맨 앞에 BOM을 붙인다.
function downloadCsv(ev: EventItem, rows: Attendee[]) {
  const lines = ['순서,학번,신청 시각', ...rows.map((r, i) => `${i + 1},${r.studentId},"${formatStamp(r.createdAt)}"`)];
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
  const [events, setEvents] = useState<EventItem[] | null>(null);
  const [error, setError] = useState('');

  async function load(t = token) {
    setError('');
    try {
      const { status, body } = await api.adminEvents(t);
      if (status === 200) setEvents(body.events);
      else setError(body.error ?? OFFLINE);
    } catch { setError(OFFLINE); }
  }

  return (
    <>
      <header className="track"><div className="wrap"><div className="name"><h1>ONMARK</h1><p>학생회 관리</p></div></div></header>
      <main className="wrap">
        {!events ? (
          <form className="panel who" onSubmit={(e) => { e.preventDefault(); void load(); }}>
            <label>관리자 토큰
              <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value.trim())} />
            </label>
            {error && <p className="notice bad" role="alert">{error}</p>}
            <button className="go" disabled={!token}>들어가기</button>
          </form>
        ) : (
          <>
            <CreateForm token={token} onCreated={() => void load()} />
            <div className="row"><h2>행사</h2><button className="plain" onClick={() => void load()}>새로고침</button></div>
            {error && <p className="notice bad" role="alert">{error}</p>}
            {events.length === 0 && <p className="empty">아직 만든 행사가 없습니다. 위에서 첫 행사를 만드세요.</p>}
            <ul className="events">{events.map((ev) => <AdminEvent key={ev.id} ev={ev} token={token} />)}</ul>
          </>
        )}
      </main>
    </>
  );
}

function CreateForm({ token, onCreated }: { token: string; onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [capacity, setCapacity] = useState('');
  const [opensAt, setOpensAt] = useState('');
  const [message, setMessage] = useState<{ tone: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      // 입력한 시각은 이 기기의 시간대 기준이므로 세계 표준시로 바꿔 보낸다.
      const { status, body } = await api.adminCreate(token, { title, capacity: Number(capacity), opensAt: new Date(opensAt).toISOString() });
      if (status === 201) {
        setMessage({ tone: 'good', text: `${body.event.title} 행사를 만들었습니다.` });
        setTitle(''); setCapacity(''); setOpensAt('');
        onCreated();
      } else setMessage({ tone: 'bad', text: body.error ?? OFFLINE });
    } catch { setMessage({ tone: 'bad', text: '만들어졌는지 알 수 없습니다. 새로고침으로 목록을 먼저 확인하세요.' }); }
    setBusy(false);
  }

  return (
    <form className="panel who" onSubmit={submit}>
      <h2>행사 만들기</h2>
      <label>이름<input required maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <div className="fields wide-second">
        <label>정원<input required type="number" min={1} max={10000} value={capacity} onChange={(e) => setCapacity(e.target.value)} /></label>
        <label>오픈 시각<input required type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} /></label>
      </div>
      <button className="go" disabled={busy}>행사 만들기</button>
      {message && <p className={`notice ${message.tone}`} role="status">{message.text}</p>}
    </form>
  );
}

function AdminEvent({ ev, token }: { ev: EventItem; token: string }) {
  const [rows, setRows] = useState<Attendee[] | null>(null);
  const [error, setError] = useState('');
  const taken = rows ? rows.length : ev.capacity - ev.remaining;

  async function toggle() {
    if (rows) return setRows(null);
    setError('');
    try {
      const { status, body } = await api.adminAttendees(token, ev.id);
      if (status === 200) setRows(body.registrations);
      else setError(body.error ?? OFFLINE);
    } catch { setError(OFFLINE); }
  }

  return (
    <li className="panel event">
      <div className="event-top">
        <h3>{ev.title}</h3>
        <button className="plain" onClick={() => void toggle()} aria-expanded={!!rows} aria-label={`${ev.title} 명단 ${rows ? '닫기' : '보기'}`}>{rows ? '명단 닫기' : '명단 보기'}</button>
      </div>
      <div className="lane" aria-hidden="true"><div style={{ width: `${(taken / ev.capacity) * 100}%` }} /></div>
      <p className="seats">신청 <strong>{taken}</strong> <span>/ {ev.capacity}</span> <span className="line">{formatDate(ev.opensAt)} 오픈</span></p>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {rows?.length === 0 && <p className="empty">아직 신청한 사람이 없습니다.</p>}
      {rows && rows.length > 0 && (
        <>
          <div className="scroll">
            <table>
              <thead><tr><th>순서</th><th>학번</th><th>신청 시각</th></tr></thead>
              <tbody>{rows.map((r, i) => <tr key={r.studentId}><td>{i + 1}</td><td>{r.studentId}</td><td>{formatStamp(r.createdAt)}</td></tr>)}</tbody>
            </table>
          </div>
          <button className="plain" onClick={() => downloadCsv(ev, rows)}>엑셀용 파일(CSV) 받기</button>
        </>
      )}
    </li>
  );
}
