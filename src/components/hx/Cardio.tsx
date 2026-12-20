'use client';

import { useMemo, useState } from 'react';
import type { HxData, HxEntry, HxMetric } from '@/lib/hx/types';
import { addDays, fmtDay, fmtNum, fmtTime, metricSeries, plural, sliceSeries, summary, valueText } from '@/lib/hx/stats';
import { allSeries } from './series';
import { Coverage, ErrorLine, LineChart, Seg } from './ui';
import { EntryDialog } from './EntryDialog';
import type { Hx } from './useHx';
import type { HxTab } from './HxView';

const BP_TAGS = ['сидя', 'лёжа', 'утро', 'вечер', 'после тренировки', 'левая рука', 'правая рука', 'после кофе', 'после сигареты'];

/** Сердце и сосуды: давление, пульс покоя, HRV, никотин, обследования. */
export function Cardio({ data, hx, go, roadmap }: { data: HxData; hx: Hx; go: (t: HxTab) => void; roadmap: boolean }) {
  const [days, setDays] = useState(90);
  const [dlg, setDlg] = useState<{ metric: HxMetric; entry?: HxEntry; tags?: string[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const today = data.today;
  const from = addDays(today, -(days - 1));
  const metric = (key: string) => data.metrics.find(m => m.key === key);
  const bp = metric('bp');
  const series = useMemo(() => new Map(allSeries(data).map(s => [s.id, s])), [data]);

  const sys = series.get('bp.sys'), dia = series.get('bp.dia');
  const sysP = sys ? summary(sliceSeries(sys.data, from, today)) : null;
  const diaP = dia ? summary(sliceSeries(dia.data, from, today)) : null;
  const readings = bp ? data.entries.filter(e => e.metricId === bp.id).slice().reverse() : [];

  const rhr = series.get('m:resting_hr') ?? series.get('oura.rhr');
  const hrv = series.get('m:hrv') ?? series.get('oura.hrv');

  /** +1 сигарета: дописывается в вечернюю запись дня — ту же, что в отметке. */
  const bump = async (key: string, by: number) => {
    const m = metric(key);
    if (!m) return;
    setErr(null);
    const e = data.entries.find(x => x.metricId === m.id && x.date === today && x.slot === 'evening');
    const next = Math.max(0, (e?.value ?? 0) + by);
    try {
      const j = await hx.call('POST', 'entries', { id: e?.id, metricId: m.id, date: today, at: new Date().toISOString(), slot: 'evening', value: next });
      hx.put('entries', [j.entry]);
    } catch (x) { setErr((x as Error).message); }
  };

  const nic = ['cigarettes', 'vape'].map(k => metric(k)).filter((m): m is HxMetric => !!m && !m.archived);
  const exams = data.tasks.filter(t => t.category === 'cardio').sort((a, b) => (b.completedAt ?? b.dueDate ?? '').localeCompare(a.completedAt ?? a.dueDate ?? ''));

  return (
    <>
      <Seg label="Период" value={days} onChange={setDays} options={[[28, '28 дн.'], [90, '90 дн.'], [365, 'Год']]} />

      <section className="card">
        <div className="section-title">
          <h2>Давление</h2>
          {bp && <button type="button" className="text-button" onClick={() => setDlg({ metric: bp, tags: BP_TAGS })}>＋ Замер</button>}
        </div>
        {sysP && sysP.n > 0 ? (
          <div className="hx-kpis">
            <div><small>Среднее</small><b>{fmtNum(sysP.mean, 0)}/{fmtNum(diaP?.mean ?? null, 0)}</b></div>
            <div><small>Разброс верхнего</small><b>{fmtNum(sysP.min, 0)}–{fmtNum(sysP.max, 0)}</b></div>
            <div><small>Дней с замерами</small><b>{sysP.n}</b></div>
          </div>
        ) : <p className="health-caption">За период замеров нет.</p>}
        {sys && dia && (
          <LineChart title="Давление по дням" from={from} to={today} series={[
            { name: 'Верхнее', data: sys.data, color: '#b65334', dots: true, unit: 'мм рт. ст.' },
            { name: 'Нижнее', data: dia.data, color: '#3f6292', dots: true, unit: 'мм рт. ст.' },
          ]} />
        )}
        {readings.slice(0, 6).map(e => (
          <button key={e.id} type="button" className="hx-entry" onClick={() => bp && setDlg({ metric: bp, entry: e, tags: BP_TAGS })}>
            <span>{fmtDay(e.date)}, {fmtTime(e.at)}</span>
            <b>{bp ? valueText(bp, e) : ''}</b>
            {e.note && <small>{e.note}</small>}
          </button>
        ))}
        {readings.length > 6 && <p className="health-caption">Всего замеров: {readings.length}. Все — в отчёте.</p>}
      </section>

      <section className="card">
        <div className="section-title"><h2>Пульс покоя и HRV</h2></div>
        <div className="hx-kpis">
          {[['Пульс покоя', rhr, 'уд/мин'], ['HRV', hrv, 'мс']].map(([name, s, unit]) => {
            const sm = s && typeof s === 'object' ? summary(sliceSeries(s.data, from, today)) : null;
            return (
              <div key={name as string}>
                <small>{name as string}</small>
                <b>{sm?.n ? `${fmtNum(sm.mean, 0)} ${unit}` : '—'}</b>
                <small>{sm?.n ? `${sm.n} ${plural(sm.n, 'день', 'дня', 'дней')}${s && typeof s === 'object' && s.source !== 'записи' ? ` · ${s.source}` : ''}` : 'нет записей'}</small>
              </div>
            );
          })}
        </div>
        {(rhr || hrv) && (
          <LineChart title="Пульс покоя и HRV" from={from} to={today} series={[
            ...(rhr ? [{ name: 'Пульс покоя', data: rhr.data, color: '#b65334', unit: 'уд/мин' }] : []),
            ...(hrv ? [{ name: 'HRV', data: hrv.data, color: '#47845b', axis: 'right' as const, unit: 'мс' }] : []),
          ]} />
        )}
        {!data.ouraConnected && <p className="health-caption">Oura не подключена — пульс и HRV можно записывать руками. Подключить Oura можно в профиле.</p>}
        <div className="hx-actions">
          {metric('resting_hr') && <button type="button" className="secondary" onClick={() => setDlg({ metric: metric('resting_hr')! })}>＋ Пульс покоя</button>}
          {metric('hrv') && <button type="button" className="secondary" onClick={() => setDlg({ metric: metric('hrv')! })}>＋ HRV</button>}
        </div>
      </section>

      {nic.length > 0 && (
        <section className="card">
          <div className="section-title"><h2>Курение и никотин</h2></div>
          {nic.map(m => {
            const s = metricSeries(m, data.entries);
            const p = summary(sliceSeries(s, from, today));
            const zero = [...sliceSeries(s, from, today).values()].filter(v => v === 0).length;
            const todayVal = data.entries.find(x => x.metricId === m.id && x.date === today && x.slot === 'evening')?.value;
            return (
              <div key={m.id} className="hx-nic">
                <div className="hx-nichead">
                  <span><b>{m.name}</b><small>сегодня: {todayVal ?? '—'} {m.unit}</small></span>
                  <span className="hx-num hx-counter">
                    <button type="button" onClick={() => bump(m.key, -1)} aria-label={`${m.name}: минус один`} disabled={!todayVal}>−</button>
                    <button type="button" onClick={() => bump(m.key, 1)} aria-label={`${m.name}: плюс один`}>+1</button>
                  </span>
                </div>
                <small className="hx-sub">
                  {p.n ? `в среднем ${fmtNum(p.mean, 1)} ${m.unit} в день · без никотина ${zero} из ${p.n} записанных дней` : 'за период нет записей'} · <Coverage data={s} from={from} to={today} />
                </small>
                {p.n > 1 && <LineChart title={m.name} from={from} to={today} height={110} series={[{ name: m.name, data: s, color: '#8a5327', unit: m.unit }]} />}
              </div>
            );
          })}
          <ErrorLine text={err} />
        </section>
      )}

      {roadmap && <section className="card">
        <div className="section-title">
          <h2>Обследования сердца</h2>
          <button type="button" className="text-button" onClick={() => go('roadmap')}>План →</button>
        </div>
        {exams.length === 0
          ? <p className="health-caption">ЭКГ, ЭхоКГ, холтер, нагрузочный тест — добавь их в план обследований (раздел «Сердце и сосуды»), и они появятся здесь вместе с результатами.</p>
          : exams.map(t => (
            <div key={t.id} className="hx-entry is-static">
              <span>{t.status === 'done' ? `сделано ${t.completedAt ? fmtDay(t.completedAt.slice(0, 10)) : ''}` : t.dueDate ? `срок ${fmtDay(t.dueDate)}` : 'без срока'}</span>
              <b>{t.title}</b>
              {t.result && <small>{t.result}</small>}
            </div>
          ))}
      </section>}

      {dlg && <EntryDialog hx={hx} metric={dlg.metric} entry={dlg.entry} tags={dlg.tags} onClose={() => setDlg(null)} />}
    </>
  );
}
