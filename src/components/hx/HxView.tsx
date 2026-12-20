'use client';

import { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { useHx } from './useHx';
import { Overview } from './Overview';
import { Checkin } from './Checkin';
import { Meds } from './Meds';
import { Cardio } from './Cardio';
import { Sleep } from './Sleep';
import { Sexual } from './Sexual';
import { Labs } from './Labs';
import { Roadmap } from './Roadmap';
import { Analytics } from './Analytics';
import { Reports } from './Reports';
import './hx.css';

/**
 * Раздел «Здоровье»: сердце и сосуды, гормоны и ТЗТ, сон и апноэ,
 * сексуальное здоровье, восстановление. Всё видно только владельцу.
 */
export type HxTab = 'overview' | 'checkin' | 'checkin-morning' | 'checkin-evening' | 'meds' | 'cardio' | 'sleep' | 'sexual' | 'labs' | 'roadmap' | 'analytics' | 'reports';
type Page = Exclude<HxTab, 'checkin-morning' | 'checkin-evening'>;

const PAGES: [Page, string][] = [
  ['overview', 'Обзор'], ['checkin', 'Отметка'], ['meds', 'Препараты'], ['cardio', 'Сердце'],
  ['sleep', 'Сон'], ['sexual', 'Сексуальное'], ['labs', 'Анализы'], ['roadmap', 'План'], ['analytics', 'Аналитика'],
  ['reports', 'Отчёты'],
];
const READY = new Set<Page>(PAGES.map(p => p[0]));

export function HxView({ onOpenLabs }: { onOpenLabs?: () => void } = {}) {
  const hx = useHx();
  const [page, setPage] = useState<Page>('overview');
  const [slot, setSlot] = useState<'morning' | 'evening'>('morning');
  const nav = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem('hx_tab') as Page | null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- последний открытый подраздел из памяти
    if (saved && READY.has(saved)) setPage(saved);
    setSlot(new Date().getHours() < 15 ? 'morning' : 'evening');
  }, []);

  const go = (t: HxTab) => {
    const p: Page = t === 'checkin-morning' || t === 'checkin-evening' ? 'checkin' : t;
    if (!READY.has(p)) return;
    if (t === 'checkin-morning') setSlot('morning');
    if (t === 'checkin-evening') setSlot('evening');
    setPage(p);
    localStorage.setItem('hx_tab', p);
    window.scrollTo({ top: 0 });
  };

  useEffect(() => {
    nav.current?.querySelector('.is-on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [page]);

  const { data, loadError } = hx;

  return (
    <div className="tx hx">
      <div className="page-title">
        <div>
          <h1>Здоровье</h1>
          <p><Lock className="hx-lock" aria-hidden="true" /> Видно только тебе — тренер этот раздел не видит.</p>
        </div>
      </div>
      <div className="hx-nav" ref={nav} role="tablist" aria-label="Подразделы здоровья">
        {PAGES.map(([k, name]) => (
          <button key={k} type="button" role="tab" aria-selected={page === k} className={page === k ? 'is-on' : undefined} onClick={() => go(k)}>{name}</button>
        ))}
      </div>

      {!data && !loadError && <div className="hx-loading" aria-busy="true">Загружаю…</div>}
      {loadError && (
        <section className="card">
          <p className="hx-error" role="alert">{loadError}</p>
          <button type="button" className="secondary wide" onClick={() => hx.reload()}>Попробовать ещё раз</button>
        </section>
      )}
      {data && (
        <div data-ready="1">
          {page === 'overview' && <Overview data={data} hx={hx} go={go} />}
          {page === 'checkin' && <Checkin key={slot} data={data} hx={hx} initialSlot={slot} onSaved={() => go('overview')} />}
          {page === 'meds' && <Meds data={data} hx={hx} />}
          {page === 'cardio' && <Cardio data={data} hx={hx} go={go} roadmap={READY.has('roadmap')} />}
          {page === 'sleep' && <Sleep data={data} hx={hx} />}
          {page === 'sexual' && <Sexual data={data} hx={hx} />}
          {page === 'labs' && <Labs data={data} hx={hx} onOpenLabs={onOpenLabs} />}
          {page === 'roadmap' && <Roadmap data={data} hx={hx} />}
          {page === 'analytics' && <Analytics data={data} />}
          {page === 'reports' && <Reports data={data} hx={hx} />}
        </div>
      )}
      <p className="hx-foot">Раздел не ставит диагнозов и не подсказывает дозы: он показывает твои записи и как они меняются.</p>
    </div>
  );
}
