'use client';

import { useState } from 'react';
import { TxDialog } from '../TxDialog';
import type { HxCategory, HxData, HxKind, HxMetric, HxMetricSlot } from '@/lib/hx/types';
import { CATEGORY_NAMES } from '@/lib/hx/types';
import { Chips, ErrorLine } from './ui';
import type { Hx } from './useHx';

/**
 * Настройка вопросов: что спрашивать утром и вечером, что убрать в архив,
 * свои показатели. Архив прячет вопрос, но история остаётся.
 */
const SLOT_OPTS: [string, string][] = [['morning', 'Утро'], ['evening', 'Вечер'], ['both', 'Оба'], ['none', 'Не спрашивать']];
const KIND_OPTS: [HxKind, string][] = [['scale', 'Шкала 1–5'], ['number', 'Число'], ['yesno', 'Да / нет'], ['choice', 'Варианты']];
const BETTER_OPTS: [string, string][] = [['up', 'Больше — лучше'], ['down', 'Меньше — лучше'], ['none', 'Не важно']];

export function MetricsDialog({ data, hx, onClose }: { data: HxData; hx: Hx; onClose: () => void }) {
  const [edit, setEdit] = useState<HxMetric | 'new' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const save = async (m: HxMetric, patch: Partial<HxMetric>) => {
    setErr(null);
    try {
      const j = await hx.call('POST', 'metrics', { ...m, ...patch });
      hx.put('metrics', [j.metric]);
    } catch (e) { setErr((e as Error).message); }
  };

  if (edit) return <MetricForm hx={hx} metric={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />;

  const groups = (Object.keys(CATEGORY_NAMES) as HxCategory[])
    .map(c => [c, data.metrics.filter(m => m.category === c && m.archived === showArchived)] as const)
    .filter(([, list]) => list.length);

  return (
    <TxDialog title="Вопросы отметок" onClose={onClose} wide>
      <p>Что спрашивать утром и вечером. Давление, качество эрекции и другие «по случаю» записываются в своих разделах.</p>
      <ErrorLine text={err} />
      {groups.map(([c, list]) => (
        <div key={c} className="hx-mgroup">
          <span className="field-label">{CATEGORY_NAMES[c]}</span>
          {list.map(m => (
            <div key={m.id} className="hx-mrow">
              <button type="button" className="hx-mname" onClick={() => setEdit(m)}>
                <b>{m.name}</b>
                <small>{KIND_OPTS.find(k => k[0] === m.kind)?.[1] ?? 'Давление'}{m.unit && m.kind !== 'bp' ? ` · ${m.unit}` : ''}</small>
              </button>
              {!m.archived && m.kind !== 'bp' && (
                <select value={m.slot ?? 'none'} onChange={e => save(m, { slot: (e.target.value === 'none' ? null : e.target.value) as HxMetricSlot })} aria-label={`Когда спрашивать: ${m.name}`}>
                  {SLOT_OPTS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select>
              )}
              <button type="button" className="text-button quiet" onClick={() => save(m, { archived: !m.archived })}>{m.archived ? 'вернуть' : 'в архив'}</button>
            </div>
          ))}
        </div>
      ))}
      <div className="form-actions">
        <button type="button" className="primary" onClick={() => setEdit('new')}>＋ Свой показатель</button>
      </div>
      <button type="button" className="text-button" onClick={() => setShowArchived(v => !v)} style={{ marginTop: 10 }}>
        {showArchived ? 'Показать действующие' : `Архив · ${data.metrics.filter(m => m.archived).length}`}
      </button>
    </TxDialog>
  );
}

function MetricForm({ hx, metric, onClose }: { hx: Hx; metric: HxMetric | null; onClose: () => void }) {
  const [name, setName] = useState(metric?.name ?? '');
  const [kind, setKind] = useState<HxKind>(metric?.kind ?? 'scale');
  const [unit, setUnit] = useState(metric?.unit ?? '');
  const [options, setOptions] = useState((metric?.options ?? []).join(', '));
  const [category, setCategory] = useState<HxCategory>(metric?.category ?? 'wellbeing');
  const [slot, setSlot] = useState<string>(metric?.slot ?? 'evening');
  const [better, setBetter] = useState(metric?.higherIsBetter === true ? 'up' : metric?.higherIsBetter === false ? 'down' : 'none');
  const [min, setMin] = useState(metric?.min !== null && metric?.min !== undefined && kind === 'number' ? String(metric.min) : '');
  const [max, setMax] = useState(metric?.max !== null && metric?.max !== undefined && kind === 'number' ? String(metric.max) : '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const j = await hx.call('POST', 'metrics', {
        id: metric?.id, name, kind, unit: kind === 'number' ? unit : null, category,
        slot: slot === 'none' ? null : slot,
        options: kind === 'choice' ? options.split(',').map(s => s.trim()).filter(Boolean) : null,
        min: kind === 'number' ? (min === '' ? null : min) : null,
        max: kind === 'number' ? (max === '' ? null : max) : null,
        step: kind === 'number' ? (metric?.step ?? 1) : null,
        higherIsBetter: better === 'up' ? true : better === 'down' ? false : null,
        archived: metric?.archived ?? false,
      });
      hx.put('metrics', [j.metric]);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!metric) return;
    setBusy(true); setErr(null);
    try {
      await hx.call('DELETE', 'metrics', undefined, metric.id);
      hx.drop('metrics', r => r.id === metric.id);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <TxDialog title={metric ? 'Показатель' : 'Свой показатель'} onClose={onClose}>
      <label>Название<input value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="Например, отёки" /></label>
      {metric?.kind !== 'bp' && (
        <>
          <span className="field-label">Как записывать</span>
          <Chips label="Тип" value={kind} options={KIND_OPTS} onChange={setKind} />
        </>
      )}
      {kind === 'number' && (
        <div className="pair hx-pair">
          <label>Единица<input value={unit} onChange={e => setUnit(e.target.value)} maxLength={20} placeholder="мг, шт, ч" /></label>
          <label>Мин.<input inputMode="decimal" value={min} onChange={e => setMin(e.target.value)} /></label>
          <label>Макс.<input inputMode="decimal" value={max} onChange={e => setMax(e.target.value)} /></label>
        </div>
      )}
      {kind === 'choice' && <label>Варианты через запятую<input value={options} onChange={e => setOptions(e.target.value)} placeholder="нет, слегка, сильно" /></label>}
      <label>Раздел
        <select value={category} onChange={e => setCategory(e.target.value as HxCategory)}>
          {(Object.keys(CATEGORY_NAMES) as HxCategory[]).map(c => <option key={c} value={c}>{CATEGORY_NAMES[c]}</option>)}
        </select>
      </label>
      {metric?.kind !== 'bp' && (
        <>
          <span className="field-label">Когда спрашивать</span>
          <Chips label="Отметка" value={slot} options={SLOT_OPTS} onChange={setSlot} />
        </>
      )}
      <span className="field-label">Как читать изменения</span>
      <Chips label="Направление" value={better} options={BETTER_OPTS} onChange={setBetter} />
      <ErrorLine text={err} />
      <div className="form-actions">
        <button type="button" className="primary" disabled={busy || !name.trim()} onClick={submit}>Сохранить</button>
        {metric && !metric.builtIn && <button type="button" className="delete" disabled={busy} onClick={remove} aria-label="Удалить показатель">✕</button>}
      </div>
    </TxDialog>
  );
}
