'use client';

import { useMemo, useState } from 'react';
import { TxDialog } from '../TxDialog';
import type { HxData, HxMetric } from '@/lib/hx/types';
import { addDays, fmtDay, fmtNum, fmtTime, metricSeries, plural, sliceSeries, summary } from '@/lib/hx/stats';
import { Coverage, ErrorLine, LineChart, Seg, ValueInput, type Val } from './ui';
import type { Hx } from './useHx';

/**
 * Сексуальное здоровье: либидо, утренние эрекции, качество и удержание
 * эрекции, оргазм, близость — всё по желанию. Пустое — не ноль.
 */
export function Sexual({ data, hx }: { data: HxData; hx: Hx }) {
  const [days, setDays] = useState(28);
  const [logging, setLogging] = useState(false);
  const today = data.today;
  const from = addDays(today, -(days - 1));
  const m = (key: string) => data.metrics.find(x => x.key === key);
  const libido = m('libido'), morning = m('morning_erection'), activity = m('sexual_activity');
  const quality = ['erection_quality', 'erection_maintenance', 'orgasm_quality'].map(m).filter((x): x is HxMetric => !!x);

  const lib = libido ? metricSeries(libido, data.entries) : new Map<string, number>();
  const libP = summary(sliceSeries(lib, from, today));
  const me = morning ? sliceSeries(metricSeries(morning, data.entries), from, today) : new Map<string, number>();
  const meCount = [0, 1, 2].map(v => [...me.values()].filter(x => Math.round(x) === v).length);
  const act = activity ? sliceSeries(metricSeries(activity, data.entries), from, today) : new Map<string, number>();
  const actYes = [...act.values()].filter(v => v > 0).length;

  /** Журнал близости: дни, где есть оценки качества или отметка «был секс». */
  const logs = useMemo(() => {
    const ids = new Set(quality.map(q => q.id));
    const byDate = new Map<string, { date: string; at: string; vals: Record<string, number>; note: string | null }>();
    for (const e of data.entries) {
      if (!ids.has(e.metricId) || e.value === null) continue;
      const k = e.date;
      const cur = byDate.get(k) ?? { date: e.date, at: e.at, vals: {}, note: e.note };
      cur.vals[e.metricId] = e.value;
      byDate.set(k, cur);
    }
    return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [data.entries, quality]);

  const tadalafil = new Set(data.meds.filter(x => x.kind === 'tadalafil').map(x => x.id));
  const tadaBefore = (at: string) => data.doses.some(d => tadalafil.has(d.medId) && !d.skipped && new Date(d.at) <= new Date(at) && new Date(at).getTime() - new Date(d.at).getTime() <= 36 * 36e5);

  return (
    <>
      <Seg label="Период" value={days} onChange={setDays} options={[[7, '7 дн.'], [28, '28 дн.'], [90, '90 дн.'], [365, 'Год']]} />

      <section className="card">
        <div className="section-title"><h2>Либидо и утренние эрекции</h2></div>
        <div className="hx-kpis">
          <div><small>Либидо</small><b>{libP.n ? `${fmtNum(libP.mean, 1)} из 5` : '—'}</b><small>{libP.n ? `${libP.n} ${plural(libP.n, 'оценка', 'оценки', 'оценок')}` : 'нет оценок'}</small></div>
          <div>
            <small>Утренние эрекции</small>
            <b>{me.size ? `${meCount[2] + meCount[1]} из ${me.size}` : '—'}</b>
            <small>{me.size ? `полных ${meCount[2]} · частичных ${meCount[1]} · нет ${meCount[0]}` : 'нет записей'}</small>
          </div>
          <div><small>Близость</small><b>{act.size ? `${actYes} ${plural(actYes, 'день', 'дня', 'дней')}` : '—'}</b><small>{act.size ? `из ${act.size} отмеченных вечеров` : 'нет отметок'}</small></div>
        </div>
        {(lib.size > 0 || me.size > 0) && (
          <LineChart title="Либидо и утренние эрекции" from={from} to={today} series={[
            ...(libido ? [{ name: 'Либидо', data: lib, color: '#b65334', unit: 'из 5' }] : []),
            ...(morning ? [{ name: 'Утренняя эрекция (0 нет · 2 полная)', data: metricSeries(morning, data.entries), color: '#3f6292', axis: 'right' as const, dots: true }] : []),
          ]} />
        )}
        <p className="health-caption">Либидо — в вечерней отметке, утренняя эрекция — в утренней. <Coverage data={lib} from={from} to={today} /> с оценкой либидо.</p>
      </section>

      <section className="card">
        <div className="section-title">
          <h2>Близость</h2>
          <button type="button" className="text-button" onClick={() => setLogging(true)}>＋ Записать</button>
        </div>
        <div className="hx-kpis">
          {quality.map(q => {
            const s = summary(sliceSeries(metricSeries(q, data.entries), from, today));
            return <div key={q.id}><small>{q.name}</small><b>{s.n ? fmtNum(s.mean, 1) : '—'}</b><small>{s.n ? `${s.n} ${plural(s.n, 'запись', 'записи', 'записей')}` : 'нет записей'}</small></div>;
          })}
        </div>
        {logs.filter(l => l.date >= from).slice(0, 8).map(l => (
          <div key={l.date} className="hx-entry is-static">
            <span>{fmtDay(l.date)}, {fmtTime(l.at)}{tadaBefore(l.at) ? ' · тадалафил в пределах 36 ч' : ''}</span>
            <b>{quality.filter(q => l.vals[q.id] !== undefined).map(q => `${q.name.toLowerCase()} ${l.vals[q.id]}`).join(' · ')}</b>
            {l.note && <small>{l.note}</small>}
          </div>
        ))}
        {!logs.length && <p className="health-caption">Записи по желанию: оценки эрекции, удержания и оргазма от 1 до 5. Всё видно только тебе.</p>}
      </section>

      {logging && <ActivityDialog data={data} hx={hx} metrics={quality} activity={activity ?? null} onClose={() => setLogging(false)} />}
    </>
  );
}

function ActivityDialog({ data, hx, metrics, activity, onClose }: { data: HxData; hx: Hx; metrics: HxMetric[]; activity: HxMetric | null; onClose: () => void }) {
  const [vals, setVals] = useState<Record<string, Val | null>>({});
  const [date, setDate] = useState(data.today);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const at = date === data.today ? new Date().toISOString() : new Date(`${date}T21:00:00`).toISOString();
      const saved = [];
      for (const m of metrics) {
        const v = vals[m.id];
        if (!v) continue;
        const j = await hx.call('POST', 'entries', { metricId: m.id, date, at, value: v.value, note: note.trim() || null });
        saved.push(j.entry);
      }
      // «Был секс» — в вечернюю отметку дня, если там ещё пусто
      if (activity && !data.entries.some(e => e.metricId === activity.id && e.date === date)) {
        const j = await hx.call('POST', 'entries', { metricId: activity.id, date, at, slot: 'evening', value: 1 });
        saved.push(j.entry);
      }
      hx.put('entries', saved);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <TxDialog title="Близость" onClose={onClose}>
      <label>День<input type="date" value={date} max={data.today} onChange={e => e.target.value && setDate(e.target.value)} /></label>
      {metrics.map(m => (
        <div key={m.id} className="hx-q">
          <div className="hx-qhead"><b>{m.name}</b></div>
          <ValueInput metric={m} value={vals[m.id] ?? null} onChange={v => setVals(s => ({ ...s, [m.id]: v }))} />
        </div>
      ))}
      <label>Заметка<input value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></label>
      <p>Любое поле можно оставить пустым.</p>
      <ErrorLine text={err} />
      <button type="button" className="primary" disabled={busy} onClick={save}>Сохранить</button>
    </TxDialog>
  );
}
