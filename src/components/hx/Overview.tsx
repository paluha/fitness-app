'use client';

import { useMemo, useState } from 'react';
import { ArrowRight, Check, Moon, Sun, Pill, CalendarClock } from 'lucide-react';
import type { HxData, HxMed } from '@/lib/hx/types';
import { addDays, dosesOn, doseText, dueOn, fmtDay, fmtNum, fmtTime, plural, summary, windowMean, sliceSeries, scheduleText } from '@/lib/hx/stats';
import { allSeries, fmtSeries, isFlat, type HxSeries } from './series';
import { Spark, ErrorLine } from './ui';
import type { Hx } from './useHx';
import type { HxTab } from './HxView';

/** Плитки обзора: что видно сразу. Показатели без единой записи не показываются. */
const TILE_IDS = ['bp.sys', 'm:resting_hr', 'oura.rhr', 'm:hrv', 'oura.hrv', 'm:sleep_hours', 'oura.sleep', 'm:libido', 'm:morning_erection', 'm:energy', 'm:cigarettes', 'm:cpap_hours'];

export function Overview({ data, hx, go }: { data: HxData; hx: Hx; go: (t: HxTab) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const today = data.today;
  const series = useMemo(() => allSeries(data), [data]);
  const byId = useMemo(() => new Map(series.map(s => [s.id, s])), [series]);
  const hour = new Date().getHours();

  const done = (slot: 'morning' | 'evening') => data.checkins.find(c => c.date === today && c.slot === slot);
  const due = data.meds.filter(m => !m.archived && m.schedule.type !== 'asNeeded' && dueOn(m, today, data.doses));
  const upcoming = data.tasks
    .filter(t => t.status !== 'done' && t.status !== 'skipped')
    .map(t => ({ t, when: t.appointmentAt ? t.appointmentAt.slice(0, 10) : t.dueDate }))
    .filter(x => x.when)
    .sort((a, b) => a.when!.localeCompare(b.when!))
    .slice(0, 4);

  const take = async (m: HxMed) => {
    setBusy(m.id); setErr(null);
    try {
      const j = await hx.call('POST', 'doses', { medId: m.id, at: new Date().toISOString(), dose: m.dose, unit: m.unit });
      hx.put('doses', [j.dose]);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };

  const tiles = TILE_IDS.map(id => byId.get(id)).filter((s): s is HxSeries => !!s && s.data.size > 0)
    // HRV и пульс из двух мест не дублируем: сводный ряд уже включает Oura
    .filter((s, _, all) => !(s.id.startsWith('oura.') && all.some(o => o.id === 'm:' + ({ 'oura.rhr': 'resting_hr', 'oura.hrv': 'hrv', 'oura.sleep': 'sleep_hours' } as Record<string, string>)[s.id] && o.data.size)));

  const trends = series
    .filter(s => !s.id.startsWith('lab:') && !s.id.startsWith('med:') && s.id !== 'bp.pulse')
    .map(s => ({ s, w: windowMean(s.data, today, 7), pw: windowMean(s.data, addDays(today, -7), 7), m: windowMean(s.data, today, 28), pm: windowMean(s.data, addDays(today, -28), 28) }))
    .filter(x => x.m.n > 0 || x.pm.n > 0);

  return (
    <>
      <section className="card hx-today">
        <div className="section-title"><h2>Сегодня</h2><span className="hx-date">{fmtDay(today)}</span></div>
        {(['morning', 'evening'] as const).map(slot => {
          const c = done(slot);
          const early = slot === 'evening' && hour < 17;
          return (
            <button key={slot} type="button" className={['hx-taskrow', c ? 'is-done' : ''].filter(Boolean).join(' ')} onClick={() => go(slot === 'morning' ? 'checkin-morning' : 'checkin-evening')}>
              <span className="icon-tile">{c ? <Check /> : slot === 'morning' ? <Sun /> : <Moon />}</span>
              <span className="row-copy">
                <strong>{slot === 'morning' ? 'Утренняя отметка' : 'Вечерняя отметка'}</strong>
                <small>{c ? `отмечено в ${fmtTime(c.completedAt)}` : early ? 'лучше после 17:00 · меньше минуты' : 'меньше минуты'}</small>
              </span>
              <ArrowRight className="hx-go" />
            </button>
          );
        })}
        {due.map(m => {
          const taken = dosesOn(m.id, today, data.doses);
          const last = taken[taken.length - 1];
          return (
            <div key={m.id} className={['hx-taskrow', taken.length ? 'is-done' : ''].filter(Boolean).join(' ')}>
              <span className="icon-tile">{taken.length ? <Check /> : <Pill />}</span>
              <span className="row-copy">
                <strong>{m.name}{m.dose !== null ? ` · ${doseText(m.dose, m.unit)}` : ''}</strong>
                <small>{last ? `${last.skipped ? 'пропущено' : 'принято'} в ${fmtTime(last.at)}` : `по схеме: ${scheduleText(m.schedule)}${m.remindAt ? ` · ${m.remindAt}` : ''}`}</small>
              </span>
              {!taken.length && <button type="button" className="secondary hx-mini" disabled={busy === m.id} onClick={() => take(m)}>Принял</button>}
            </div>
          );
        })}
        {upcoming.map(({ t, when }) => (
          <button key={t.id} type="button" className="hx-taskrow" onClick={() => go('roadmap')}>
            <span className="icon-tile"><CalendarClock /></span>
            <span className="row-copy">
              <strong>{t.title}</strong>
              <small>{t.appointmentAt ? `запись ${fmtDay(when!)} в ${fmtTime(t.appointmentAt)}` : when! < today ? `срок прошёл ${fmtDay(when!)}` : `срок ${fmtDay(when!)}`}{t.doctor ? ` · ${t.doctor}` : ''}</small>
            </span>
            <ArrowRight className="hx-go" />
          </button>
        ))}
        <ErrorLine text={err} />
      </section>

      {tiles.length > 0 ? (
        <div className="hx-tiles">
          {tiles.map(s => <Tile key={s.id} s={s} today={today} pair={s.id === 'bp.sys' ? byId.get('bp.dia') : undefined} />)}
        </div>
      ) : (
        <section className="card">
          <p className="health-caption">Здесь появятся давление, пульс, сон, либидо и другие показатели — как только будут первые записи. Начни с утренней или вечерней отметки.</p>
        </section>
      )}

      {trends.length > 0 && (
        <section className="card">
          <div className="section-title"><h2>Как меняется</h2></div>
          <p className="health-caption">Среднее по дням с записями. В скобках — сколько дней легло в расчёт: пропуски не считаются нулём.</p>
          <div className="hx-trend hx-trend-head"><span /><span>7 дн. к прошлым 7</span><span>28 дн. к прошлым 28</span></div>
          {trends.map(({ s, w, pw, m, pm }) => (
            <div key={s.id} className="hx-trend">
              <span>{s.name}</span>
              <Delta a={pw.mean} b={w.mean} na={pw.n} nb={w.n} s={s} />
              <Delta a={pm.mean} b={m.mean} na={pm.n} nb={m.n} s={s} />
            </div>
          ))}
        </section>
      )}
    </>
  );
}

function Delta({ a, b, na, nb, s }: { a: number | null; b: number | null; na: number; nb: number; s: HxSeries }) {
  if (b === null) return <span className="hx-delta is-none">нет записей</span>;
  const diff = a === null ? null : b - a;
  const flat = diff === null || isFlat(s, diff);
  const tone = flat || s.higherIsBetter === null ? 'flat' : (diff! > 0) === s.higherIsBetter ? 'good' : 'bad';
  return (
    <span className={`hx-delta is-${tone}`}>
      <b>{fmtSeries(s, b)}</b>
      {diff !== null && (flat
        ? <i>→</i>
        : <i>{diff > 0 ? '↑' : '↓'}{s.labels ? '' : ` ${s.percent ? Math.round(Math.abs(diff) * 100) + '%' : fmtNum(Math.abs(diff), s.digits)}`}</i>)}
      <small>({na}→{nb})</small>
    </span>
  );
}

function Tile({ s, today, pair }: { s: HxSeries; today: string; pair?: HxSeries }) {
  const last = summary(s.data);
  const w7 = windowMean(s.data, today, 7);
  const w28 = windowMean(s.data, today, 28);
  const from = addDays(today, -27);
  const name = s.id === 'bp.sys' ? 'Давление' : s.name;
  const lastPair = pair ? pair.data.get(last.lastDate!) : undefined;
  const value = s.id === 'bp.sys' ? `${fmtNum(last.last, 0)}/${fmtNum(lastPair ?? null, 0)}` : fmtSeries(s, last.last);
  const unit = s.id === 'bp.sys' || s.labels || s.percent ? '' : s.unit ?? '';
  const stale = last.lastDate && last.lastDate < addDays(today, -6);
  return (
    <article className="hx-tile">
      <span className="hx-tile-name">{name}</span>
      <strong>{value} <small>{unit}</small></strong>
      <span className={['hx-tile-sub', stale ? 'is-stale' : ''].filter(Boolean).join(' ')}>{last.lastDate === today ? 'сегодня' : fmtDay(last.lastDate!)}{s.source !== 'записи' ? ` · ${s.source}` : ''}</span>
      <Spark data={sliceSeries(s.data, from, today)} from={from} to={today} />
      <span className="hx-tile-sub">
        7 дн.: {w7.n ? `${fmtSeries(s, w7.mean)} (${w7.n} ${plural(w7.n, 'день', 'дня', 'дней')})` : 'нет записей'}
        {' · '}28 дн.: {w28.n ? fmtSeries(s, w28.mean) : '—'}
      </span>
    </article>
  );
}
