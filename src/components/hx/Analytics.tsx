'use client';

import { useMemo, useState } from 'react';
import type { HxData } from '@/lib/hx/types';
import { addDays, associate, beforeAfter, daysBetween, doseText, fmtDay, fmtNum, labDay, plural, scheduleText, sliceSeries, summary } from '@/lib/hx/stats';
import { allSeries, fmtSeries, isFlat, SERIES_GROUPS, type HxSeries } from './series';
import { Coverage, Empty, LineChart, Seg, type ChartMarker } from './ui';

/**
 * Аналитика: любые два ряда на одном графике (левая и правая шкала),
 * отметки смены доз, анализов и уколов, связь двух рядов по дням
 * и «до/после» смены препарата. Только совпадения во времени — не причины.
 */

const COLORS = ['#b65334', '#3f6292'];
const PERIODS: [number, string][] = [[7, '7 дн.'], [28, '28'], [90, '90'], [180, '180'], [365, 'Год']];
const LAGS: [number, string][] = [[0, 'тот же день'], [1, '+1 день'], [2, '+2 дня'], [3, '+3 дня']];
const LAG_TEXT = ['в тот же день', 'на следующий день', 'через 2 дня', 'через 3 дня'];

function SeriesSelect({ value, onChange, list, label, allowNone }: { value: string; onChange: (v: string) => void; list: HxSeries[]; label: string; allowNone?: boolean }) {
  return (
    <label className="hx-select">
      <small>{label}</small>
      <select value={value} onChange={e => onChange(e.target.value)}>
        {allowNone && <option value="">— нет —</option>}
        {SERIES_GROUPS.map(([cat, name]) => {
          const items = list.filter(s => s.category === cat);
          return items.length ? <optgroup key={cat} label={name}>{items.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup> : null;
        })}
      </select>
    </label>
  );
}

export function Analytics({ data }: { data: HxData }) {
  const list = useMemo(() => allSeries(data).filter(s => s.data.size > 0), [data]);
  const today = data.today;
  const [days, setDays] = useState(90);
  const from = addDays(today, -(days - 1));
  const best = useMemo(() => {
    const f = addDays(today, -89);
    return [...list].filter(s => s.category !== 'labs' && s.category !== 'meds')
      .sort((a, b) => sliceSeries(b.data, f, today).size - sliceSeries(a.data, f, today).size)[0]?.id ?? list[0]?.id ?? '';
  }, [list, today]);
  const [aId, setA] = useState('');
  const [bId, setB] = useState('');
  const [lag, setLag] = useState(0);
  const [showDoses, setShowDoses] = useState(false);
  const [win, setWin] = useState(14);
  const [eventId, setEvent] = useState('');

  const A = list.find(s => s.id === (aId || best));
  const B = list.find(s => s.id === bId && s.id !== A?.id);

  const events = useMemo(() => data.medChanges.map(c => {
    const med = data.meds.find(m => m.id === c.medId);
    return { id: c.id, date: c.date, label: `${med?.name ?? 'Препарат'}: ${[doseText(c.dose, c.unit), scheduleText(c.schedule)].filter(Boolean).join(', ')}` };
  }).sort((a, b) => b.date.localeCompare(a.date)), [data.medChanges, data.meds]);

  if (!list.length || !A) {
    return <section className="card"><Empty title="Пока нечего сравнивать" text="Аналитика появится, когда будут записи: отметки, давление, сон, приёмы препаратов или анализы." /></section>;
  }

  const shown = [A, B].filter((s): s is HxSeries => !!s);
  const markers: ChartMarker[] = [
    ...events.map(e => ({ date: e.date, label: e.label, kind: 'change' as const, color: '#3f6292' })),
    ...data.labs.map(l => ({ date: labDay(l.collectedAt), label: `Анализ${l.panelName ? ': ' + l.panelName : ''}`, kind: 'lab' as const, color: '#47845b' })),
    ...(showDoses ? data.doses.filter(d => !d.skipped).map(d => ({ date: d.date, label: `${data.meds.find(m => m.id === d.medId)?.name ?? 'Приём'} ${doseText(d.dose, d.unit)}`, kind: 'dose' as const, color: '#c85133' })) : []),
  ];
  const assoc = B ? associate(sliceSeries(A.data, from, today), sliceSeries(B.data, from, today), lag) : null;
  const ev = events.find(e => e.id === eventId) ?? events[0];

  return (
    <>
      <Seg label="Период" value={days} onChange={setDays} options={PERIODS} />

      <section className="card">
        <div className="hx-pair2">
          <SeriesSelect label="Показатель" value={A.id} onChange={setA} list={list} />
          <SeriesSelect label="Сравнить с (правая шкала)" value={B?.id ?? ''} onChange={setB} list={list.filter(s => s.id !== A.id)} allowNone />
        </div>
        <LineChart
          title={shown.map(s => s.name).join(' и ')}
          from={from} to={today} height={170}
          series={shown.map((s, i) => ({ name: s.name, data: s.data, color: COLORS[i], axis: i ? 'right' as const : 'left' as const, unit: s.unit, dots: s.category === 'labs' || s.id.startsWith('bp.') }))}
          markers={markers}
        />
        <div className="hx-marklegend">
          <span><i className="is-change" />смена дозы или схемы</span>
          <span><i className="is-lab" />анализ</span>
          <button type="button" className={['hx-toggle', showDoses ? 'is-on' : ''].filter(Boolean).join(' ')} aria-pressed={showDoses} onClick={() => setShowDoses(v => !v)}><i className="is-dose" />приёмы</button>
        </div>
        {shown.map((s, i) => {
          const sm = summary(sliceSeries(s.data, from, today));
          return (
            <div key={s.id} className="hx-sumrow">
              <span className="hx-sumname"><i style={{ background: COLORS[i] }} />{s.name}{s.unit ? <small> · {s.unit}</small> : null}</span>
              {sm.n ? (
                <span className="hx-sumvals">
                  <span><small>среднее</small><b>{fmtSeries(s, sm.mean)}</b></span>
                  {!s.percent && !s.labels && <span><small>мин–макс</small><b>{fmtNum(sm.min, s.digits)}–{fmtNum(sm.max, s.digits)}</b></span>}
                  <span><small>последнее</small><b>{fmtSeries(s, sm.last)}</b><small>{sm.lastDate ? fmtDay(sm.lastDate) : ''}</small></span>
                </span>
              ) : <span className="hx-sumvals is-none">за период записей нет</span>}
              <small className="hx-sub">источник: {s.source} · <Coverage data={s.data} from={from} to={today} /></small>
            </div>
          );
        })}
      </section>

      {B && assoc && (
        <section className="card">
          <div className="section-title"><h2>Связь двух показателей</h2></div>
          <Seg label="Сдвиг по дням" value={lag} onChange={setLag} options={LAGS} />
          <p className="hx-assoc">
            <b>{assoc.strength === 'нет данных' ? 'Нет дней, где записаны оба' : assoc.strength === 'мало данных' ? 'Мало данных' : assoc.strength === 'не видно' ? 'Связи не видно' : `Связь ${assoc.strength}`}</b>
            {assoc.rho !== null && assoc.strength !== 'не видно' && (
              <span>чем выше «{A.name}», тем {assoc.rho > 0 ? 'выше' : 'ниже'} «{B.name}»{' ' + LAG_TEXT[lag]}</span>
            )}
          </p>
          <div className="hx-kpis">
            <div><small>Дней с обоими значениями</small><b>{assoc.n}</b></div>
            <div><small>Коэффициент Спирмена</small><b>{assoc.rho === null ? '—' : fmtNum(assoc.rho, 2)}</b></div>
            <div><small>p-значение</small><b>{assoc.p === null ? '—' : assoc.p < 0.001 ? '< 0,001' : fmtNum(assoc.p, assoc.p < 0.01 ? 3 : 2)}</b></div>
          </div>
          <p className="health-caption">
            Это совпадение во времени, а не причина: оба показателя могут зависеть от третьего — сна, нагрузки, болезни.
            {' '}Связь считается заметной, если p меньше 0,05 и дней с обоими значениями хотя бы 8{assoc.n < 8 ? ` (сейчас ${assoc.n})` : ''}.
            {lag ? ` «${B.name}» берётся на ${lag} ${plural(lag, 'день', 'дня', 'дней')} позже «${A.name}».` : ''}
          </p>
        </section>
      )}

      <section className="card">
        <div className="section-title"><h2>До и после смены препарата</h2></div>
        {!events.length ? <p className="health-caption">Смен доз и схем в журнале пока нет. Они записываются, когда меняешь дозу или схему препарата.</p> : (
          <>
            <label className="hx-select">
              <small>Событие</small>
              <select value={ev!.id} onChange={e => setEvent(e.target.value)}>
                {events.map(e => <option key={e.id} value={e.id}>{fmtDay(e.date, true)} · {e.label}</option>)}
              </select>
            </label>
            <Seg label="Окно" value={win} onChange={setWin} options={[[7, '±7 дн.'], [14, '±14 дн.'], [28, '±28 дн.']]} />
            <div className="hx-trend hx-trend-head"><span>Показатель</span><span>{win} дн. до</span><span>{win} дн. после</span></div>
            {shown.map(s => {
              const { before, after } = beforeAfter(s.data, ev!.date, win);
              const diff = before.mean !== null && after.mean !== null ? after.mean - before.mean : null;
              const flat = diff !== null && isFlat(s, diff);
              return (
                <div key={s.id} className="hx-trend">
                  <span>{s.name}</span>
                  <span className="hx-delta">{before.n ? <><b>{fmtSeries(s, before.mean)}</b><small>{before.n} дн.</small></> : <span className="hx-delta is-none">нет записей</span>}</span>
                  <span className={['hx-delta', diff === null ? '' : flat ? 'is-flat' : ''].filter(Boolean).join(' ')}>
                    {after.n ? <><b>{fmtSeries(s, after.mean)}</b>{diff !== null && <i>{flat ? '→' : diff > 0 ? '↑' : '↓'}</i>}<small>{after.n} дн.</small></> : <span className="hx-delta is-none">нет записей</span>}
                  </span>
                </div>
              );
            })}
            <p className="health-caption">
              Средние за {win} дн. до {fmtDay(ev!.date)} и {win} дн. начиная с этого дня{daysBetween(ev!.date, today) + 1 < win ? ` (после прошло только ${Math.max(0, daysBetween(ev!.date, today) + 1)} дн.)` : ''}. Другие перемены того же времени тоже влияют, а дни без записей не считаются.
            </p>
          </>
        )}
      </section>
    </>
  );
}
