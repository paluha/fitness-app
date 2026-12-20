'use client';

import { useMemo, useState } from 'react';
import type { HxData, HxEntry, HxMetric } from '@/lib/hx/types';
import { addDays, fmtDay, fmtNum, fmtTime, metricSeries, plural, sliceSeries, summary, valueText } from '@/lib/hx/stats';
import { allSeries } from './series';
import { Coverage, LineChart, Seg } from './ui';
import { EntryDialog } from './EntryDialog';
import type { Hx } from './useHx';

/** Порог «ночь с CPAP засчитана» — так считают приверженность лечению. */
const CPAP_OK_HOURS = 4;

/** Сон: длительность, качество, лечение апноэ (CPAP, AHI, SpO₂), Oura. */
export function Sleep({ data, hx }: { data: HxData; hx: Hx }) {
  const [days, setDays] = useState(28);
  const [dlg, setDlg] = useState<{ metric: HxMetric; entry?: HxEntry } | null>(null);
  const today = data.today;
  const from = addDays(today, -(days - 1));
  const metric = (key: string) => data.metrics.find(m => m.key === key && !m.archived);
  const series = useMemo(() => new Map(allSeries(data).map(s => [s.id, s])), [data]);

  const hours = series.get('m:sleep_hours') ?? series.get('oura.sleep');
  const quality = series.get('m:sleep_quality');
  const cpapM = metric('cpap_hours'), ahiM = metric('ahi'), spo2M = metric('spo2_min');
  const cpap = cpapM ? sliceSeries(metricSeries(cpapM, data.entries), from, today) : new Map<string, number>();
  const cpapOk = [...cpap.values()].filter(h => h >= CPAP_OK_HOURS).length;
  const h = hours ? summary(sliceSeries(hours.data, from, today)) : null;
  const q = quality ? summary(sliceSeries(quality.data, from, today)) : null;
  const ahi = ahiM ? summary(sliceSeries(metricSeries(ahiM, data.entries), from, today)) : null;
  const spo2 = spo2M ? summary(sliceSeries(metricSeries(spo2M, data.entries), from, today)) : null;
  const total = days;
  const readiness = series.get('oura.readiness');
  const recent = [ahiM, spo2M, cpapM].filter((m): m is HxMetric => !!m)
    .flatMap(m => data.entries.filter(e => e.metricId === m.id).map(e => ({ m, e })))
    .sort((a, b) => b.e.at.localeCompare(a.e.at)).slice(0, 6);

  return (
    <>
      <Seg label="Период" value={days} onChange={setDays} options={[[7, '7 дн.'], [28, '28 дн.'], [90, '90 дн.'], [365, 'Год']]} />

      <section className="card">
        <div className="section-title"><h2>Сон</h2>{hours && <Coverage data={hours.data} from={from} to={today} />}</div>
        <div className="hx-kpis">
          <div><small>В среднем</small><b>{h?.n ? `${fmtNum(h.mean, 1)} ч` : '—'}</b><small>{h?.n ? `${h.n} ${plural(h.n, 'ночь', 'ночи', 'ночей')}` : 'нет записей'}</small></div>
          <div><small>Качество</small><b>{q?.n ? `${fmtNum(q.mean, 1)} из 5` : '—'}</b><small>{q?.n ? `${q.n} ${plural(q.n, 'оценка', 'оценки', 'оценок')}` : 'нет оценок'}</small></div>
          {readiness && <div><small>Готовность Oura</small><b>{fmtNum(summary(sliceSeries(readiness.data, from, today)).mean, 0)}</b><small>из 100</small></div>}
        </div>
        {(hours || quality) && (
          <LineChart title="Сон и его качество" from={from} to={today} series={[
            ...(hours ? [{ name: 'Часы сна', data: hours.data, color: '#3f6292', unit: 'ч' }] : []),
            ...(quality ? [{ name: 'Качество', data: quality.data, color: '#c47a35', axis: 'right' as const, unit: 'из 5', dots: true }] : []),
          ]} />
        )}
        {hours && <p className="health-caption">Источник: {hours.source}. Часы и качество записываются в утренней отметке.</p>}
      </section>

      <section className="card">
        <div className="section-title"><h2>Апноэ: лечение</h2></div>
        <div className="hx-kpis">
          <div>
            <small>Ночи с CPAP ≥ {CPAP_OK_HOURS} ч</small>
            <b>{cpap.size ? `${cpapOk} из ${cpap.size}` : '—'}</b>
            <small>{cpap.size ? `записано ${cpap.size} из ${total} ночей` : 'нет записей'}</small>
          </div>
          <div><small>AHI</small><b>{ahi?.n ? fmtNum(ahi.mean, 1) : '—'}</b><small>{ahi?.n ? `${ahi.n} ${plural(ahi.n, 'запись', 'записи', 'записей')}` : 'нет записей'}</small></div>
          <div><small>SpO₂ минимум</small><b>{spo2?.n ? `${fmtNum(spo2.mean, 0)}%` : '—'}</b><small>{spo2?.n ? `худший ${fmtNum(spo2.min, 0)}%` : 'нет записей'}</small></div>
        </div>
        {cpapM && cpap.size > 1 && (
          <LineChart title="CPAP по ночам" from={from} to={today} height={120} series={[{ name: 'CPAP, ч', data: metricSeries(cpapM, data.entries), color: '#47845b', unit: 'ч' }]} />
        )}
        {ahiM && ahi && ahi.n > 1 && (
          <LineChart title="AHI" from={from} to={today} height={110} series={[{ name: 'AHI', data: metricSeries(ahiM, data.entries), color: '#b65334', unit: 'соб/ч', dots: true }]} />
        )}
        <div className="hx-actions">
          {cpapM && <button type="button" className="secondary" onClick={() => setDlg({ metric: cpapM })}>＋ CPAP</button>}
          {ahiM && <button type="button" className="secondary" onClick={() => setDlg({ metric: ahiM })}>＋ AHI</button>}
          {spo2M && <button type="button" className="secondary" onClick={() => setDlg({ metric: spo2M })}>＋ SpO₂</button>}
        </div>
        {recent.map(({ m, e }) => (
          <button key={e.id} type="button" className="hx-entry" onClick={() => setDlg({ metric: m, entry: e })}>
            <span>{fmtDay(e.date)}{e.slot ? '' : `, ${fmtTime(e.at)}`}</span>
            <b>{m.name}: {valueText(m, e)}</b>
            {e.note && <small>{e.note}</small>}
          </button>
        ))}
        <p className="health-caption">CPAP и AHI можно вносить каждое утро в отметке или отсюда — из приложения аппарата.</p>
      </section>

      {!data.ouraConnected && (
        <section className="card">
          <p className="health-caption">Oura не подключена. Если кольцо есть — подключи его в профиле: сон, пульс покоя и HRV будут подставляться сами.</p>
        </section>
      )}

      {dlg && <EntryDialog hx={hx} metric={dlg.metric} entry={dlg.entry} onClose={() => setDlg(null)} />}
    </>
  );
}
