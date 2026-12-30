import { createContext, useContext, useEffect } from 'react';
import { useLiveData } from '../../services/useLiveData';

import { commandEvents } from '../../services/liveUpdates';

export const CommandSync = createContext<(time: number) => void>(() => {});

export function useCommandData<T>(load: (signal?: AbortSignal) => Promise<T>, initial: T, events = commandEvents) {
  const updateTime = useContext(CommandSync);
  const result = useLiveData(load, events, initial);
  useEffect(() => { if (result.synced) updateTime(result.synced); }, [result.synced, updateTime]);
  return result;
}

export const formatTime = (value?: string | null) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
export const number = (value: number) => new Intl.NumberFormat('en-IN').format(value);
export const titleCase = (value: string) => value === 'submitted' ? 'Pending' : value.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());
