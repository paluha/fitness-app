'use client';

import { useState } from 'react';
import { TxDialog } from '../TxDialog';
import type { HxEntry, HxMetric } from '@/lib/hx/types';
import { Chips, ErrorLine, ValueInput, type Val } from './ui';
import type { Hx } from './useHx';

/** Запись одного показателя «по случаю»: давление, HRV, качество эрекции… */

const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function EntryDialog({ hx, metric, entry, tags, title, onClose, onSaved }: {
  hx: Hx; metric: HxMetric; entry?: HxEntry | null; tags?: string[]; title?: string; onClose: () => void; onSaved?: (e: HxEntry) => void;
}) {
  const [val, setVal] = useState<Val | null>(entry ? { value: entry.value, value2: entry.value2, value3: entry.value3 } : null);
  const [at, setAt] = useState(localInput(entry?.at ?? new Date().toISOString()));
  const [note, setNote] = useState(entry?.note ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const when = new Date(at);
      const pad2 = (n: number) => String(n).padStart(2, '0');
      const date = `${when.getFullYear()}-${pad2(when.getMonth() + 1)}-${pad2(when.getDate())}`;
      const j = await hx.call('POST', 'entries', { id: entry?.id, metricId: metric.id, at: when.toISOString(), date, slot: entry?.slot ?? null, ...val, note: note.trim() || null });
      hx.put('entries', [j.entry]);
      onSaved?.(j.entry);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!entry) return;
    setBusy(true);
    try {
      await hx.call('DELETE', 'entries', undefined, entry.id);
      hx.drop('entries', r => r.id === entry.id);
      onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  const toggleTag = (t: string) => {
    const parts = note.split(',').map(s => s.trim()).filter(Boolean);
    setNote((parts.includes(t) ? parts.filter(p => p !== t) : [...parts, t]).join(', '));
  };

  return (
    <TxDialog title={title ?? metric.name} onClose={onClose}>
      <ValueInput metric={metric} value={val} onChange={setVal} />
      <label>Когда<input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} /></label>
      {tags && <Chips label="Метки" multi value={note.split(',').map(s => s.trim())} onChange={toggleTag} options={tags.map(t => [t, t] as [string, string])} />}
      <label>Заметка<input value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></label>
      <ErrorLine text={err} />
      <div className="form-actions">
        <button type="button" className="primary" disabled={busy || !val} onClick={submit}>Сохранить</button>
        {entry && <button type="button" className="delete" disabled={busy} onClick={remove} aria-label="Удалить запись">✕</button>}
      </div>
    </TxDialog>
  );
}
