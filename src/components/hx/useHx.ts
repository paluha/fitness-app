'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { HxCheckin, HxData, HxDose, HxEntry, HxLab, HxMed, HxMedChange, HxMetric, HxReview, HxSideEffect, HxTask } from '@/lib/hx/types';

/**
 * Данные раздела «Здоровье» на экране.
 *
 * Грузятся одним запросом; каждое сохранение возвращает сохранённую
 * строку, и она встаёт в список на место старой — без перезагрузки всего.
 * Ошибка сервера показывается текстом, а данные на экране не меняются.
 */

type Collections = {
  metrics: HxMetric; entries: HxEntry; checkins: HxCheckin; meds: HxMed; medChanges: HxMedChange;
  doses: HxDose; sideEffects: HxSideEffect; tasks: HxTask; reviews: HxReview; labs: HxLab;
};
type Key = keyof Collections;

const upsert = <T extends { id: string }>(list: T[], row: T) => {
  const i = list.findIndex(x => x.id === row.id);
  if (i < 0) return [...list, row];
  const next = list.slice();
  next[i] = row;
  return next;
};

export class HxError extends Error {}

export function useHx() {
  const [data, setData] = useState<HxData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/hx', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as HxData;
      if (alive.current) { setData(d); setLoadError(null); }
    } catch {
      if (alive.current) setLoadError('Не удалось загрузить раздел. Проверь интернет и открой ещё раз.');
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; };
  }, [load]);

  const call = useCallback(async (method: 'POST' | 'DELETE', resource: string, body?: unknown, id?: string) => {
    const url = `/api/hx/${resource}${id ? `?id=${encodeURIComponent(id)}` : ''}`;
    let r: Response;
    try {
      r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    } catch {
      throw new HxError('Нет связи с сервером — ничего не сохранено.');
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new HxError(j.error || 'Не удалось сохранить.');
    return j;
  }, []);

  /** Положить строки в коллекции (после ответа сервера). */
  const put = useCallback(<K extends Key>(key: K, rows: Collections[K][]) => {
    setData(d => d ? { ...d, [key]: rows.reduce((list, row) => upsert(list as Collections[K][], row), d[key] as Collections[K][]) } : d);
  }, []);
  const drop = useCallback((key: Key, pred: (row: { id: string }) => boolean) => {
    setData(d => d ? { ...d, [key]: (d[key] as { id: string }[]).filter(r => !pred(r)) } : d);
  }, []);
  const patch = useCallback((fn: (d: HxData) => HxData) => setData(d => d ? fn(d) : d), []);

  return { data, loadError, reload: load, call, put, drop, patch };
}

export type Hx = ReturnType<typeof useHx>;
