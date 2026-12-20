'use client';

import { useState } from 'react';
import { Check, FileDown } from 'lucide-react';
import { REPORT_SECTION_NAMES, type HxData, type ReportSection } from '@/lib/hx/types';
import { addDays, daysBetween, fmtDay, labDay, plural } from '@/lib/hx/stats';
import { Chips, ErrorLine, Seg } from './ui';
import type { Hx } from './useHx';

/**
 * Отчёт за период: PDF — врачу, CSV — в таблицу. Собирается сервером
 * по подписанной ссылке на 10 минут: на iPhone файл открывается в Safari,
 * где можно сохранить его или отправить.
 */

const ORDER: ReportSection[] = ['summary', 'bp', 'entries', 'meds', 'fx', 'labs', 'roadmap', 'oura'];
type Preset = 30 | 90 | 180 | 365 | 'start' | 'custom';

export function Reports({ data, hx }: { data: HxData; hx: Hx }) {
  const today = data.today;
  const start = data.settings.roadmapStart;
  const [preset, setPreset] = useState<Preset>(30);
  const [range, setRange] = useState({ from: addDays(today, -29), to: today });
  const [sections, setSections] = useState<ReportSection[]>(() => ORDER.filter(s => s !== 'oura' || data.ouraConnected || data.oura.length > 0));
  const [format, setFormat] = useState<'pdf' | 'csv'>('pdf');
  const [link, setLink] = useState<{ url: string; key: string; at: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const key = `${range.from}|${range.to}|${format}|${sections.join(',')}`;
  const ready = link && link.key === key ? link : null;

  const choose = (p: Preset) => {
    setPreset(p);
    if (typeof p === 'number') setRange({ from: addDays(today, -(p - 1)), to: today });
    if (p === 'start' && start) setRange({ from: start <= today ? start : today, to: today });
  };
  const toggle = (s: ReportSection) => setSections(cur => (cur.includes(s) ? cur.filter(x => x !== s) : ORDER.filter(x => x === s || cur.includes(x))));

  const inRange = (d: string) => d >= range.from && d <= range.to;
  const bp = data.metrics.find(m => m.kind === 'bp');
  const counts: Record<ReportSection, number> = {
    summary: data.entries.filter(e => inRange(e.date)).length,
    bp: bp ? data.entries.filter(e => e.metricId === bp.id && inRange(e.date)).length : 0,
    entries: data.entries.filter(e => e.metricId !== bp?.id && inRange(e.date)).length,
    meds: data.doses.filter(d => inRange(d.date)).length,
    fx: data.sideEffects.filter(s => inRange(s.date)).length,
    labs: data.labs.filter(l => inRange(labDay(l.collectedAt))).length,
    roadmap: data.tasks.length,
    oura: data.oura.filter(o => inRange(o.date)).length,
  };
  const countText = (s: ReportSection) => {
    const n = counts[s];
    if (s === 'summary') return n ? 'средние по всем показателям' : 'нет записей';
    if (s === 'roadmap') return n ? `${n} в плане` : 'план пуст';
    if (s === 'meds') return n ? `${n} ${plural(n, 'приём', 'приёма', 'приёмов')}` : 'приёмов нет';
    if (s === 'labs') return n ? `${n} ${plural(n, 'сдача', 'сдачи', 'сдач')}` : 'анализов нет';
    if (s === 'oura') return n ? `${n} ${plural(n, 'день', 'дня', 'дней')}` : 'нет данных';
    return n ? `${n} ${plural(n, 'запись', 'записи', 'записей')}` : 'нет записей';
  };

  const prepare = async () => {
    setErr(null);
    if (range.from > range.to) { setErr('Начало периода позже конца — поправь даты.'); return; }
    if (!sections.length) { setErr('Отметь хотя бы один раздел.'); return; }
    setBusy(true);
    try {
      const j = await hx.call('POST', 'link', { kind: 'report', from: range.from, to: range.to, format, sections });
      setLink({ url: j.url, key, at: Date.now() });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const span = daysBetween(range.from, range.to) + 1;

  return (
    <>
      <section className="card">
        <div className="section-title"><h2>Период</h2></div>
        <Chips label="Период" value={String(preset)} onChange={v => choose((/^\d+$/.test(v) ? Number(v) : v) as Preset)} options={[
          ['30', '30 дней'], ['90', '90 дней'], ['180', 'Полгода'], ['365', 'Год'], ...(start ? [['start', 'С начала плана'] as [string, string]] : []), ['custom', 'Свои даты'],
        ]} />
        <div className="hx-pair2 hx-range">
          <label className="hx-select"><small>С</small><input type="date" value={range.from} max={range.to} onChange={e => { setPreset('custom'); setRange(r => ({ ...r, from: e.target.value })); }} /></label>
          <label className="hx-select"><small>По</small><input type="date" value={range.to} max={today} onChange={e => { setPreset('custom'); setRange(r => ({ ...r, to: e.target.value })); }} /></label>
        </div>
        {range.from <= range.to && <p className="health-caption">{fmtDay(range.from, true)} — {fmtDay(range.to, true)}, {span} дн.</p>}
      </section>

      <section className="card">
        <div className="section-title"><h2>Что включить</h2><span className="count">{sections.length}</span></div>
        <div className="hx-checks">
          {ORDER.map(s => (
            <label key={s} className={['hx-check', sections.includes(s) ? 'is-on' : ''].filter(Boolean).join(' ')}>
              <input type="checkbox" className="sr-only" checked={sections.includes(s)} onChange={() => toggle(s)} />
              <i className="hx-box" aria-hidden="true">{sections.includes(s) && <Check />}</i>
              <span>{REPORT_SECTION_NAMES[s]}</span>
              <small>{countText(s)}</small>
            </label>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="section-title"><h2>Формат</h2></div>
        <Seg label="Формат" value={format} onChange={setFormat} options={[['pdf', 'PDF для врача'], ['csv', 'Таблица CSV']]} />
        <p className="health-caption">
          {format === 'pdf'
            ? 'Таблицы и графики по дням. Дни без записей остаются пустыми, без выводов и рекомендаций.'
            : 'Каждая запись — строка: раздел, дата, время, показатель, значение. Открывается в Excel и Google Таблицах.'}
        </p>
        {ready ? (
          <a className="primary wide hx-open" href={ready.url} target="_blank" rel="noreferrer" onClick={e => { if (Date.now() - ready.at > 9 * 60_000) { e.preventDefault(); setLink(null); void prepare(); } }}>
            <FileDown aria-hidden="true" /> Открыть {format === 'pdf' ? 'PDF' : 'CSV'}
          </a>
        ) : (
          <button type="button" className="primary wide" disabled={busy} onClick={prepare}>{busy ? 'Готовлю…' : 'Подготовить отчёт'}</button>
        )}
        {ready && <p className="health-caption">Ссылка работает 10 минут. Отчёт откроется в браузере — оттуда его можно сохранить или отправить врачу.</p>}
        <ErrorLine text={err} />
      </section>
      <p className="hx-foot">Отчёт собирается только по твоему нажатию. Тренер его не видит.</p>
    </>
  );
}
