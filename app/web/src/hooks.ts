import { useCallback, useEffect, useRef, useState } from 'react';

// 주기적으로 다시 받는다. 화면을 안 보고 있을 때는 쉬고, 돌아오면 바로 받는다.
// load는 성공하면 값을, 실패하면 예외를 던진다. 실패해도 앞서 받은 값은 남겨 둔다.
export function usePolling<T>(load: () => Promise<T>, delay: (value: T | null) => number) {
  const [value, setValue] = useState<T | null>(null);
  const [stale, setStale] = useState(false);
  const latest = useRef({ load, delay });
  latest.current = { load, delay };
  const last = useRef<T | null>(null);

  const reload = useCallback(async () => {
    try {
      last.current = await latest.current.load();
      setValue(last.current);
      setStale(false);
    } catch { setStale(true); }
  }, []);

  useEffect(() => {
    let timer: number;
    let stopped = false;
    const loop = async () => {
      if (!document.hidden) await reload();
      if (!stopped) timer = window.setTimeout(loop, latest.current.delay(last.current));
    };
    void loop();
    const onShow = () => { if (!document.hidden) void reload(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [reload]);

  return { value, stale, reload };
}

// 한 번에 하나만 보낸다. 버튼을 연달아 눌러도 두 번째부터는 무시한다.
export function useJob() {
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const run = useCallback(async (job: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try { await job(); } finally { working.current = false; setBusy(false); }
  }, []);
  return { busy, run };
}

export function useTitle(title: string) {
  useEffect(() => { document.title = title ? `${title} · 온마크` : '온마크 · 학생회 행사 신청'; }, [title]);
}
