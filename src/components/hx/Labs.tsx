'use client';

import { useMemo, useRef, useState } from 'react';
import { ChevronDown, FileText, Paperclip } from 'lucide-react';
import { TxDialog } from '../TxDialog';
import type { HxData, HxLab, HxLabMarker } from '@/lib/hx/types';
import { addDays, daysBetween, doseText, fmtDay, fmtNum, labDay, labTiming, labTimingText, markerFlag, markerNum, markerRef, scheduleText } from '@/lib/hx/stats';
import { allSeries, labKey } from './series';
import { Empty, ErrorLine, LineChart, type ChartMarker } from './ui';
import { HxError, type Hx } from './useHx';

/**
 * Анализы в разделе «Здоровье»: когда сдан относительно укола, файлы бланков,
 * как менялся показатель и сравнение двух сдач. Сами анализы добавляются
 * во вкладке «Анализы» внизу — здесь те же записи.
 */

const num = markerNum;
const valText = (m: HxLabMarker) => {
  const n = num(m.value);
  return n !== null ? fmtNum(n, 2) : m.value === null || m.value === undefined || m.value === '' ? '—' : String(m.value);
};
const refText = markerRef;
const flagOf = markerFlag;
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} КБ` : `${fmtNum(n / 1024 / 1024, 1)} МБ`);

type Link = { url: string; at: number };

export function Labs({ data, hx, onOpenLabs }: { data: HxData; hx: Hx; onOpenLabs?: () => void }) {
  const labs = useMemo(() => [...data.labs].sort((a, b) => labDay(b.collectedAt).localeCompare(labDay(a.collectedAt))), [data.labs]);
  const [open, setOpen] = useState<string | null>(labs[0]?.id ?? null);
  const [timing, setTiming] = useState<HxLab | null>(null);
  const [links, setLinks] = useState<Record<string, Link>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<{ lab: string; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadFor = useRef<string | null>(null);

  // Сначала показатели, сданные не один раз: у них есть что показать на графике
  const series = useMemo(() => allSeries(data).filter(s => s.category === 'labs' && s.data.size > 0)
    .sort((a, b) => Number(b.data.size > 1) - Number(a.data.size > 1) || a.name.localeCompare(b.name, 'ru')), [data]);
  const [marker, setMarker] = useState<string>('');
  const pick = series.find(s => s.id === marker) ?? series.find(s => s.data.size > 1) ?? series[0];
  const [cmp, setCmp] = useState<[string, string]>(['', '']);

  /** Ссылки на файлы: заранее, чтобы касание сразу открывало файл (иначе iPhone блокирует окно). */
  const fetchLinks = async (lab: HxLab) => {
    const fresh = Date.now() - 8 * 60_000;
    const need = lab.files.filter(f => !links[f.id] || links[f.id].at < fresh);
    if (!need.length) return;
    const got: Record<string, Link> = {};
    await Promise.all(need.map(async f => {
      try { got[f.id] = { url: (await hx.call('POST', 'link', { kind: 'file', id: f.id })).url, at: Date.now() }; } catch { /* покажем «подготовить» */ }
    }));
    setLinks(l => ({ ...l, ...got }));
  };

  const toggle = (lab: HxLab) => {
    const next = open === lab.id ? null : lab.id;
    setOpen(next);
    if (next) void fetchLinks(lab);
  };

  const upload = async (file: File) => {
    const lab = data.labs.find(l => l.id === uploadFor.current);
    if (!lab) return;
    setErr(null);
    if (file.size > 4 * 1024 * 1024) { setErr({ lab: lab.id, text: 'Файл больше 4 МБ — сожми PDF или сфотографируй страницы по отдельности.' }); return; }
    setBusy('up:' + lab.id);
    try {
      const fd = new FormData();
      fd.append('labId', lab.id);
      fd.append('file', file);
      let r: Response;
      try { r = await fetch('/api/hx/files', { method: 'POST', body: fd }); } catch { throw new HxError('Нет связи с сервером — файл не сохранён.'); }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new HxError(j.error || 'Не удалось сохранить файл.');
      const next = { ...lab, files: [...lab.files, j.file] };
      hx.put('labs', [next]);
      void fetchLinks(next);
    } catch (e) { setErr({ lab: lab.id, text: (e as Error).message }); } finally { setBusy(null); }
  };

  const removeFile = async (lab: HxLab, id: string) => {
    setBusy('rm:' + id); setErr(null);
    try {
      let r: Response;
      try { r = await fetch(`/api/hx/files?id=${encodeURIComponent(id)}`, { method: 'DELETE' }); } catch { throw new HxError('Нет связи с сервером — файл не удалён.'); }
      if (!r.ok) throw new HxError((await r.json().catch(() => ({}))).error || 'Не удалось удалить файл.');
      hx.put('labs', [{ ...lab, files: lab.files.filter(f => f.id !== id) }]);
    } catch (e) { setErr({ lab: lab.id, text: (e as Error).message }); } finally { setBusy(null); }
  };

  const changeMarkers: ChartMarker[] = data.medChanges.map(c => {
    const med = data.meds.find(m => m.id === c.medId);
    return { date: c.date, label: `${med?.name ?? 'Препарат'}: ${[doseText(c.dose, c.unit), scheduleText(c.schedule)].filter(Boolean).join(', ')}`, kind: 'change' as const, color: '#3f6292' };
  });

  if (!labs.length) {
    return (
      <section className="card">
        <Empty
          title="Анализов пока нет"
          text="Загрузи бланк или впиши значения во вкладке «Анализы» внизу экрана. Здесь они появятся со временем после укола, файлами и графиками."
          action={onOpenLabs && <button type="button" className="primary wide" onClick={onOpenLabs}>Открыть «Анализы»</button>}
        />
      </section>
    );
  }

  const trendRows = pick ? [...pick.data].sort((a, b) => b[0].localeCompare(a[0])) : [];
  const first = trendRows.length ? trendRows[trendRows.length - 1][0] : data.today;
  const last = trendRows.length ? trendRows[0][0] : data.today;
  const pad = Math.max(7, Math.round(daysBetween(first, last) * 0.06));
  const trendRef = pick ? labs.flatMap(l => l.markers).find(m => labKey(m.name) === pick.id && (m.refLow != null || m.refHigh != null)) : undefined;

  const [aId, bId] = [cmp[0] || labs[1]?.id || '', cmp[1] || labs[0]?.id || ''];
  const A = labs.find(l => l.id === aId), B = labs.find(l => l.id === bId);
  const cmpRows = A && B ? (() => {
    const bMap = new Map(B.markers.map(m => [labKey(m.name), m]));
    const seen = new Set<string>();
    const rows: { name: string; a: HxLabMarker | null; b: HxLabMarker | null }[] = [];
    for (const m of A.markers) { const k = labKey(m.name); seen.add(k); rows.push({ name: m.name, a: m, b: bMap.get(k) ?? null }); }
    for (const m of B.markers) if (!seen.has(labKey(m.name))) rows.push({ name: m.name, a: null, b: m });
    return rows.sort((x, y) => Number(!(x.a && x.b)) - Number(!(y.a && y.b)));
  })() : [];
  const labName = (l: HxLab) => `${fmtDay(labDay(l.collectedAt), true)}${l.panelName ? ` · ${l.panelName}` : ''}`;

  return (
    <>
      <section className="card">
        <div className="section-title">
          <h2>Сдачи</h2>
          {onOpenLabs && <button type="button" className="text-button" onClick={onOpenLabs}>＋ Новый анализ</button>}
        </div>
        <p className="health-caption">Новые анализы добавляются во вкладке «Анализы» внизу. Здесь — когда сдан относительно укола и файлы бланков.</p>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.pdf,.heic"
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }}
        />
        {labs.map(l => {
          const isOpen = open === l.id;
          const t = labTiming(data, l);
          const tText = labTimingText(data, l);
          const out = l.markers.filter(m => flagOf(m)).length;
          return (
            <div key={l.id} className={['hx-lab', isOpen ? 'is-open' : ''].filter(Boolean).join(' ')}>
              <button type="button" className="hx-labhead" aria-expanded={isOpen} onClick={() => toggle(l)}>
                <span className="row-copy">
                  <strong>{fmtDay(labDay(l.collectedAt), true)}{l.panelName ? ` · ${l.panelName}` : ''}</strong>
                  <small>
                    {l.markers.length} {l.markers.length % 10 === 1 && l.markers.length % 100 !== 11 ? 'показатель' : 'показ.'}
                    {out ? ` · вне референса: ${out}` : ''}
                    {l.files.length ? ` · файлов: ${l.files.length}` : ''}
                    {t ? ` · ${t.manual ? `${fmtNum(t.hours, 0)} ч после укола` : t.days === 0 ? 'в день укола' : `${t.days} дн. после укола`}` : ''}
                  </small>
                </span>
                <ChevronDown className="hx-chev" aria-hidden="true" />
              </button>
              {isOpen && (
                <div className="hx-labbody">
                  <div className="hx-labtiming">
                    <span>
                      <small>После укола тестостерона</small>
                      <b>{tText ?? (data.meds.some(m => m.kind === 'testosterone') ? 'уколов до этой даты в журнале нет' : 'тестостерон в препаратах не отмечен')}</b>
                    </span>
                    <button type="button" className="text-button" onClick={() => setTiming(l)}>{t?.manual ? 'Изменить' : 'Указать'}</button>
                  </div>
                  {l.lab && <p className="health-caption">Лаборатория: {l.lab}</p>}
                  <div className="hx-markers" role="table" aria-label={`Показатели анализа ${fmtDay(labDay(l.collectedAt))}`}>
                    {l.markers.map((m, i) => {
                      const f = flagOf(m);
                      return (
                        <div key={i} role="row" className={f ? `is-${f}` : undefined}>
                          <span role="cell">{m.name}</span>
                          <b role="cell">{valText(m)}{m.unit ? <small> {m.unit}</small> : null}</b>
                          <small role="cell">{refText(m)}{f ? ` · ${f === 'high' ? 'выше' : 'ниже'} референса` : ''}</small>
                        </div>
                      );
                    })}
                  </div>
                  <div className="hx-files">
                    {l.files.map(f => (
                      <div key={f.id} className="hx-file">
                        <FileText aria-hidden="true" />
                        {links[f.id]
                          ? <a href={links[f.id].url} target="_blank" rel="noreferrer" onClick={e => { if (Date.now() - links[f.id].at > 9 * 60_000) { e.preventDefault(); setLinks(x => { const n = { ...x }; delete n[f.id]; return n; }); void fetchLinks(l); } }}>{f.name}</a>
                          : <span>{f.name}</span>}
                        <small>{kb(f.size)}</small>
                        <button type="button" className="text-button quiet" disabled={busy === 'rm:' + f.id} onClick={() => removeFile(l, f.id)} aria-label={`Удалить файл ${f.name}`}>Удалить</button>
                      </div>
                    ))}
                    <button type="button" className="secondary hx-attach" disabled={busy === 'up:' + l.id} onClick={() => { uploadFor.current = l.id; fileInput.current?.click(); }}>
                      <Paperclip aria-hidden="true" /> {busy === 'up:' + l.id ? 'Загружаю…' : 'Прикрепить PDF или фото'}
                    </button>
                    <small className="hx-sub">До 4 МБ. Файл видишь только ты; открывается в браузере.</small>
                  </div>
                  {err?.lab === l.id && <ErrorLine text={err.text} />}
                </div>
              )}
            </div>
          );
        })}
      </section>

      {series.length > 0 && pick && (
        <section className="card">
          <div className="section-title"><h2>Как менялся показатель</h2></div>
          <label className="hx-select">
            <span className="sr-only">Показатель</span>
            <select value={pick.id} onChange={e => setMarker(e.target.value)}>
              {series.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          {first !== last && (
            <LineChart
              title={`${pick.name} по датам сдачи`}
              from={addDays(first, -pad)} to={addDays(last, pad)} maxGap={0}
              series={[{ name: pick.name, data: pick.data, color: '#b65334', dots: true, unit: pick.unit }]}
              markers={changeMarkers}
            />
          )}
          {first !== last && <p className="health-caption">Пунктир — смена дозы или схемы препарата. {trendRef ? `Референс лаборатории: ${refText(trendRef)}${pick.unit ? ' ' + pick.unit : ''}.` : ''}</p>}
          {first === last && <p className="health-caption">Пока одна сдача — график появится со второй.</p>}
          {trendRows.map(([d, v]) => {
            const lab = labs.find(l => labDay(l.collectedAt) === d);
            const tt = lab ? labTiming(data, lab) : null;
            return (
              <div key={d} className="hx-entry is-static">
                <span>{fmtDay(d, true)}</span>
                <b>{fmtNum(v, 2)}{pick.unit ? ` ${pick.unit}` : ''}</b>
                {tt && <small>{tt.manual ? `через ${fmtNum(tt.hours, 0)} ч после укола` : tt.days === 0 ? 'в день укола' : `через ${tt.days} дн. после укола`}</small>}
              </div>
            );
          })}
        </section>
      )}

      {labs.length > 1 && (
        <section className="card">
          <div className="section-title"><h2>Сравнить две сдачи</h2></div>
          <div className="hx-pair2">
            <label className="hx-select"><small>Раньше</small>
              <select value={aId} onChange={e => setCmp([e.target.value, bId])}>{labs.map(l => <option key={l.id} value={l.id}>{labName(l)}</option>)}</select>
            </label>
            <label className="hx-select"><small>Позже</small>
              <select value={bId} onChange={e => setCmp([aId, e.target.value])}>{labs.map(l => <option key={l.id} value={l.id}>{labName(l)}</option>)}</select>
            </label>
          </div>
          {A && B && A.id === B.id && <p className="health-caption">Выбери две разные сдачи.</p>}
          {A && B && A.id !== B.id && (
            <div className="hx-cmp" role="table" aria-label="Сравнение анализов">
              <div role="row" className="hx-cmphead"><span role="columnheader">Показатель</span><span role="columnheader">{fmtDay(labDay(A.collectedAt))}</span><span role="columnheader">{fmtDay(labDay(B.collectedAt))}</span><span role="columnheader">Разница</span></div>
              {cmpRows.map(r => {
                const a = r.a ? num(r.a.value) : null, b = r.b ? num(r.b.value) : null;
                const diff = a !== null && b !== null ? b - a : null;
                const pct = diff !== null && a ? (diff / Math.abs(a)) * 100 : null;
                return (
                  <div key={r.name} role="row">
                    <span role="cell">{r.name}<small>{r.b?.unit ?? r.a?.unit ?? ''}</small></span>
                    <b role="cell" className={r.a && flagOf(r.a) ? 'is-flag' : undefined}>{r.a ? valText(r.a) : '—'}</b>
                    <b role="cell" className={r.b && flagOf(r.b) ? 'is-flag' : undefined}>{r.b ? valText(r.b) : '—'}</b>
                    <span role="cell">{diff === null ? (r.a && r.b ? '' : 'нет в одной из сдач') : `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${fmtNum(Math.abs(diff), 2)}${pct !== null && Math.abs(pct) >= 0.5 ? ` (${pct > 0 ? '+' : '−'}${fmtNum(Math.abs(pct), 0)}%)` : ''}`}</span>
                  </div>
                );
              })}
            </div>
          )}
          {A && B && A.id !== B.id && (
            <p className="health-caption">
              Разница — простое вычитание. У сдач могут отличаться лаборатория и время после укола:{' '}
              {[A, B].map(l => `${fmtDay(labDay(l.collectedAt))} — ${labTimingText(data, l) ?? 'время после укола неизвестно'}`).join('; ')}.
            </p>
          )}
        </section>
      )}

      {timing && <TimingDialog hx={hx} lab={timing} auto={labTimingText(data, { ...timing, timingHours: null })} onClose={() => setTiming(null)} />}
    </>
  );
}

function TimingDialog({ hx, lab, auto, onClose }: { hx: Hx; lab: HxLab; auto: string | null; onClose: () => void }) {
  const [manual, setManual] = useState(lab.timingHours !== null);
  const [hours, setHours] = useState(lab.timingHours !== null ? String(lab.timingHours).replace('.', ',') : '');
  const [note, setNote] = useState(lab.timingNote ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setErr(null);
    let h: number | null = null;
    if (manual) {
      h = Number(hours.replace(',', '.'));
      if (hours.trim() === '' || !Number.isFinite(h) || h < 0) { setErr('Впиши, сколько часов прошло после укола (например, 72).'); return; }
    }
    setBusy(true);
    try {
      const j = await hx.call('POST', 'lab-timing', { labId: lab.id, timingHours: h, timingNote: note.trim() || null });
      hx.put('labs', [j.lab]);
      onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <TxDialog title={`Анализ ${fmtDay(labDay(lab.collectedAt), true)}`} onClose={onClose}>
      <p className="hx-dlgtext">Сколько прошло после укола тестостерона, когда сдавалась кровь.</p>
      <div className="hx-chips" role="radiogroup" aria-label="Откуда брать время">
        <button type="button" role="radio" aria-checked={!manual} className={!manual ? 'is-on' : undefined} onClick={() => setManual(false)}>По журналу уколов</button>
        <button type="button" role="radio" aria-checked={manual} className={manual ? 'is-on' : undefined} onClick={() => setManual(true)}>Указать вручную</button>
      </div>
      {!manual && <p className="hx-dlgtext">{auto ? `По журналу: ${auto}.` : 'В журнале нет укола тестостерона до этой даты.'}</p>}
      {manual && <label>Часов после укола<input inputMode="decimal" value={hours} onChange={e => setHours(e.target.value)} placeholder="например, 72" /></label>}
      <label>Заметка<input value={note} onChange={e => setNote(e.target.value)} maxLength={200} placeholder="например, натощак, в 8 утра" /></label>
      <ErrorLine text={err} />
      <div className="form-actions">
        <button type="button" className="primary" disabled={busy} onClick={save}>Сохранить</button>
      </div>
    </TxDialog>
  );
}
