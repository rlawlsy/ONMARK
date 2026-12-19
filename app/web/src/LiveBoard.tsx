// 오픈 상황판: 신청이 몰리는 동안 자리, 초마다의 결과, 서버 상태를 한 화면에서 본다.
import { useLayoutEffect, useRef, useState } from 'react';
import * as api from './api';
import type { EventDetail, Live, Second } from './api';
import { usePolling } from './hooks';
import { navigate } from './router';
import { formatLeft, useNow } from './time';
import { Lane, Notice, phaseOf, Tag } from './ui';

// 아래에서 위로 쌓는 순서. 색은 색각 이상에서도 구분되는지 검사한 조합이다.
const SERIES = [
  { key: 'ok', name: '신청됨', color: '#2a78d6' },
  { key: 'full', name: '자리 없음', color: '#eda100' },
  { key: 'fail', name: '오류', color: '#d03b3b' },
] as const;
const total = (s: Second) => s.ok + s.full + s.fail;
const clock = new Intl.DateTimeFormat('ko-KR', { timeStyle: 'medium' });

export function LiveBoard({ token, first }: { token: string; first: EventDetail }) {
  const [last, setLast] = useState(first); // DB가 멈추면 마지막으로 받은 값을 계속 보여 준다.
  const { value, stale } = usePolling(async () => {
    const { status, body } = await api.adminLive(token, first.id);
    if (status !== 200) throw new Error();
    if (body.event) setLast(body.event);
    return { live: body, offset: body.now - Date.now() };
  }, () => 1000);
  const now = useNow(value?.offset ?? 0);
  const [asTable, setAsTable] = useState(false);
  const live = value?.live;
  const phase = phaseOf(last, now);

  return (
    <div className="stack live">
      <div className="panel bar">
        <h1>{last.title}</h1>
        <Tag phase={phase}>{phase === 'before' ? `${formatLeft(Date.parse(last.opensAt) - now)} 뒤 오픈` : undefined}</Tag>
        <button className="plain" onClick={() => navigate('/admin')}>행사 목록</button>
      </div>
      {stale && <Notice note={{ tone: 'bad', text: '서버에 연결하지 못했습니다. 아래는 마지막으로 받은 값입니다.' }} />}
      {live && !live.dbOk && <Notice note={{ tone: 'bad', text: 'DB가 응답하지 않습니다. 신청이 저장되지 않고 있습니다.' }} />}
      {live && !live.shared && <Notice note={{ tone: 'bad', text: 'Redis가 응답하지 않습니다. 서버 한 대가 처리한 것만 보입니다.' }} />}

      <div className="panel">
        <dl className="tiles">
          <div><dt>남은 자리</dt><dd>{last.remaining}<span> / {last.capacity}</span></dd></div>
          <div><dt>신청</dt><dd>{last.capacity - last.remaining}</dd></div>
          <div><dt>대기</dt><dd>{last.waiting}<span> / {last.waitLimit}</span></dd></div>
          <div><dt>초당 요청</dt><dd>{live ? live.servers.reduce((n, s) => n + s.load, 0) : '-'}</dd></div>
        </dl>
        <Lane ev={last} />
      </div>

      <section className="panel">
        <div className="row">
          <h2>초마다 신청 결과</h2>
          <button className="plain" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>{asTable ? '그래프 보기' : '표 보기'}</button>
        </div>
        <ul className="legend" aria-label="최근 60초 합계">
          {SERIES.map((s) => (
            <li key={s.key}><i style={{ background: s.color }} />{s.name} <b>{live ? live.seconds.reduce((n, x) => n + x[s.key], 0) : '-'}</b></li>
          ))}
        </ul>
        {live && (asTable ? <SecondsTable seconds={live.seconds} /> : <Chart seconds={live.seconds} />)}
      </section>

      <section className="panel">
        <h2>서버</h2>
        {live && <Servers live={live} />}
      </section>
    </div>
  );
}

function Servers({ live }: { live: Live }) {
  return (
    <ul className="servers">
      {live.servers.map((s) => (
        <li key={s.id} className={s.alive ? 'up' : 'down'}>
          <b>{s.alive ? '정상' : '멈춤'}</b>
          <span className="server-id">{s.id}</span>
          {s.version && <span className="version">{s.version.slice(0, 7)}</span>}
          <span className="soft">{s.alive ? `초당 ${s.load}건` : `${Math.round(s.lastSeenMs / 1000)}초 전 마지막 신호`}</span>
        </li>
      ))}
      <li className={live.dbOk ? 'up' : 'down'}><b>{live.dbOk ? '정상' : '응답 없음'}</b><span className="server-id">DB</span></li>
      <li className={live.shared ? 'up' : 'down'}><b>{live.shared ? '정상' : '응답 없음'}</b><span className="server-id">Redis</span></li>
    </ul>
  );
}

// ---------- 막대그래프 ----------
const H = 200;
const PAD = { top: 10, right: 4, bottom: 24, left: 40 };

// 눈금이 1·2·5 단위로 떨어지게 축의 끝값을 고른다.
function niceMax(n: number) {
  if (n <= 4) return 4;
  const base = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 4, 5, 8, 10].map((k) => k * base).find((v) => v >= n && v % 2 === 0) ?? 10 * base;
}

function Chart({ seconds }: { seconds: Second[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    const ro = new ResizeObserver((entries) => setWidth(entries[0]!.contentRect.width));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);

  const plotW = Math.max(width - PAD.left - PAD.right, 0);
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / seconds.length;
  const barW = Math.min(Math.max(step - 2, 1.5), 24);
  const max = niceMax(Math.max(...seconds.map(total)));
  const y = (n: number) => PAD.top + plotH * (1 - n / max);
  const x = (i: number) => PAD.left + step * i + (step - barW) / 2;
  const picked = at === null ? null : seconds[at];

  return (
    <div className="chart" ref={box}
      onPointerMove={(e) => {
        const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - PAD.left) / step);
        setAt(i >= 0 && i < seconds.length ? i : null);
      }}
      onPointerLeave={() => setAt(null)}>
      <svg width={width} height={H} role="img" aria-label="최근 60초 동안 초마다 신청 결과를 쌓은 막대그래프. 같은 값을 표로도 볼 수 있습니다.">
        {[0, max / 2, max].map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className={t ? 'grid' : 'base'} />
            <text x={PAD.left - 8} y={y(t)} dy="0.35em" textAnchor="end">{t.toLocaleString()}</text>
          </g>
        ))}
        <text x={PAD.left} y={H - 4}>1분 전</text>
        <text x={PAD.left + plotW / 2} y={H - 4} textAnchor="middle">30초 전</text>
        <text x={width - PAD.right} y={H - 4} textAnchor="end">지금</text>
        {at !== null && <rect x={PAD.left + step * at} y={PAD.top} width={step} height={plotH} className="picked" />}
        {seconds.map((s, i) => <Bar key={s.t} s={s} x={x(i)} w={barW} y={y} />)}
      </svg>
      {picked && at !== null && (
        <div className="tip" style={at < seconds.length / 2 ? { left: x(at) + barW + 8 } : { right: width - x(at) + 8 }}>
          <p>{clock.format(picked.t)}</p>
          {SERIES.map((s) => <p key={s.key}><i style={{ background: s.color }} />{s.name} <b>{picked[s.key].toLocaleString()}</b></p>)}
        </div>
      )}
    </div>
  );
}

// 조각 사이는 2px 띄우고, 맨 위 조각만 위쪽을 둥글게 한다.
function Bar({ s, x, w, y }: { s: Second; x: number; w: number; y: (n: number) => number }) {
  const parts = SERIES.filter((p) => s[p.key] > 0);
  let sum = 0;
  return parts.map((p, i) => {
    const bottom = y(sum) - (i ? 2 : 0);
    sum += s[p.key];
    const top = Math.min(y(sum), bottom - 1);
    const r = i === parts.length - 1 ? Math.min(4, w / 2, bottom - top) : 0;
    return <path key={p.key} fill={p.color} d={`M${x},${bottom}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${bottom}Z`} />;
  });
}

function SecondsTable({ seconds }: { seconds: Second[] }) {
  const rows = seconds.filter(total).reverse();
  if (!rows.length) return <p className="empty">최근 1분 동안 신청이 없습니다.</p>;
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label="초마다 신청 결과 표">
      <table>
        <thead><tr><th>시각</th>{SERIES.map((s) => <th key={s.key}>{s.name}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.t}><td>{clock.format(r.t)}</td>{SERIES.map((s) => <td key={s.key}>{r[s.key]}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
