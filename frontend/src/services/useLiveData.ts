import { useCallback, useEffect, useRef, useState } from 'react';
import { observeUpdates } from './liveUpdates';

export function useLiveData<T>(load: (signal?: AbortSignal) => Promise<T>, events: readonly string[], initial: T, publicEvents = false) {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(0);
  const controller = useRef<AbortController>();
  const [synced, setSynced] = useState(0);

  const refresh = useCallback(async () => {
    const revision = ++request.current;
    controller.current?.abort();
    controller.current = new AbortController();
    setLoading(true);
    try {
      const latest = await load(controller.current.signal);
      if (request.current === revision) {
        setData(latest);
        setSynced(Date.now());
        setError('');
      }
    } catch (cause) {
      if (request.current === revision) setError(cause instanceof Error ? cause.message : 'Unable to load the latest data.');
    } finally {
      if (request.current === revision) setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void refresh();
    const reload = () => void refresh();
    let live = false;
    let lastCheck = Date.now();
    const stop = observeUpdates(events, reload, !publicEvents, state => { live = state === 'live'; });
    const timer = window.setInterval(() => {
      if (!live || Date.now() - lastCheck >= 120000) { lastCheck = Date.now(); reload(); }
    }, 30000);
    const resume = () => { if (!document.hidden && Date.now() - lastCheck > 30000) { lastCheck = Date.now(); reload(); } };
    document.addEventListener('visibilitychange', resume);
    return () => {
      request.current += 1;
      controller.current?.abort();
      stop();
      document.removeEventListener('visibilitychange', resume);
      window.clearInterval(timer);
    };
  }, [events, publicEvents, refresh]);

  return { data, loading, error, setData, refresh, synced };
}
