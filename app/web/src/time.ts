import { useEffect, useState } from 'react';

const date = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });
const stamp = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeStyle: 'medium' });
export const formatDate = (iso: string) => date.format(new Date(iso));
export const formatStamp = (iso: string) => stamp.format(new Date(iso));

const two = (n: number) => String(n).padStart(2, '0');

// 남은 시간. 하루가 넘으면 '2일 03:10:05'
export function formatLeft(ms: number) {
  const s = Math.ceil(ms / 1000);
  const days = Math.floor(s / 86_400);
  const clock = `${two(Math.floor((s % 86_400) / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  return days ? `${days}일 ${clock}` : clock;
}

// 휴대폰 시계가 틀려도 맞게 세도록 서버 시각과의 차이(offset)를 더한 현재 시각을 돌려준다.
export function useNow(offset: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  return now + offset;
}
