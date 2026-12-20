'use client';

import { useMemo, useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { HxData, HxMetric, HxSlot } from '@/lib/hx/types';
import { addDays, fmtDay, fmtNum, fmtTime } from '@/lib/hx/stats';
import { ErrorLine, Seg, ValueInput, type Val } from './ui';
import { MetricsDialog } from './MetricsDialog';
import type { Hx } from './useHx';

/**
 * Утренняя и вечерняя отметка — меньше минуты.
 *
 * Пустое поле — «не отвечал», а не ноль: на сервер уходит null, и
 * прежняя запись за этот день стирается. Сон, пульс и HRV подставляются
 * из Oura, если она подключена, — их можно поправить.
 */
export function Checkin({ data, hx, initialSlot, onSaved }: { data: HxData; hx: Hx; initialSlot: HxSlot; onSaved: () => void }) {
  const [slot, setSlot] = useState<HxSlot>(initialSlot);
  const [date, setDate] = useState(data.today);
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Seg label="Отметка" value={slot} onChange={setSlot} options={[['morning', 'Утро'], ['evening', 'Вечер']]} />
      <div className="hx-daypick">
        {[data.today, addDays(data.today, -1)].map((d, i) => (
          <button key={d} type="button" className={date === d ? 'is-on' : undefined} onClick={() => setDate(d)}>{i === 0 ? 'Сегодня' : 'Вчера'}</button>
        ))}
        <input type="date" value={date} max={data.today} onChange={e => e.target.value && setDate(e.target.value)} aria-label="Другой день" />
        <button type="button" className="hx-iconbtn" onClick={() => setEditing(true)} aria-label="Настроить вопросы"><Settings2 /></button>
      </div>
      {/* key: другой день или отметка — форма заполняется заново из записей */}
      <CheckinForm key={`${date}:${slot}`} data={data} hx={hx} slot={slot} date={date} onSaved={onSaved} />
      {editing && <MetricsDialog data={data} hx={hx} onClose={() => setEditing(false)} />}
    </>
  );
}

function CheckinForm({ data, hx, slot, date, onSaved }: { data: HxData; hx: Hx; slot: HxSlot; date: string; onSaved: () => void }) {
  const metrics = useMemo(
    () => data.metrics.filter(m => !m.archived && (m.slot === slot || m.slot === 'both')),
    [data.metrics, slot],
  );
  const oura = data.oura.find(o => o.date === date);
  const workout = data.workouts.find(w => w.date === (slot === 'morning' ? addDays(date, -1) : date));
  const existing = data.checkins.find(c => c.date === date && c.slot === slot);

  /** Подстановка из Oura: только если за день ничего не записано руками. */
  const auto = (m: HxMetric): Val | null => {
    if (!oura) return null;
    if (m.key === 'sleep_hours' && oura.totalSleepMin) return { value: Math.round(oura.totalSleepMin / 30) / 2 };
    return null;
  };
  const [vals, setVals] = useState<Record<string, Val | null>>(() => {
    const init: Record<string, Val | null> = {};
    for (const m of metrics) {
      const e = data.entries.find(x => x.metricId === m.id && x.date === date && x.slot === slot);
      init[m.id] = e ? { value: e.value, value2: e.value2, value3: e.value3 } : (existing ? null : auto(m));
    }
    return init;
  });
  const [note, setNote] = useState(existing?.note ?? '');
  const [showNote, setShowNote] = useState(!!existing?.note);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const filled = metrics.filter(m => vals[m.id]).length;

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const values: Record<string, Val | null> = {};
      for (const m of metrics) values[m.id] = vals[m.id] ?? null;
      const j = await hx.call('POST', 'checkin', { date, slot, values, note: note.trim() || null });
      const ids = new Set<string>(j.cleared);
      hx.patch(d => ({
        ...d,
        entries: [...d.entries.filter(e => !(e.date === date && e.slot === slot && ids.has(e.metricId))), ...j.entries],
        checkins: [...d.checkins.filter(c => !(c.date === date && c.slot === slot)), j.checkin],
      }));
      setSaved(true);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (saved) {
    return (
      <section className="card hx-saved">
        <strong>Отметка сохранена</strong>
        <p className="health-caption">{filled} из {metrics.length} ответов · {fmtDay(date)}</p>
        <button type="button" className="dark-action" onClick={onSaved}>К обзору</button>
        <button type="button" className="text-button" onClick={() => setSaved(false)}>Поправить</button>
      </section>
    );
  }

  return (
    <section className="card hx-checkin">
      {(oura || workout) && (
        <div className="hx-import">
          {oura && (
            <span>
              Oura: {[oura.totalSleepMin ? `сон ${fmtNum(oura.totalSleepMin / 60, 1)} ч` : '', oura.hrvMs ? `HRV ${oura.hrvMs} мс` : '', oura.restingHr ? `пульс покоя ${oura.restingHr}` : '', oura.readinessScore ? `готовность ${oura.readinessScore}` : ''].filter(Boolean).join(' · ')}
            </span>
          )}
          {workout && <span>{slot === 'morning' ? 'Вчера в зале' : 'Сегодня в зале'}: {workout.sets} подходов</span>}
        </div>
      )}
      {existing && <p className="health-caption">Уже отмечено в {fmtTime(existing.completedAt)} — можно поправить.</p>}
      {metrics.length === 0 && <p className="health-caption">В этой отметке нет вопросов. Добавь их через ⚙ справа сверху.</p>}
      {metrics.map(m => (
        <div key={m.id} className="hx-q">
          <div className="hx-qhead">
            <b>{m.name}</b>
            {vals[m.id] && <button type="button" className="hx-clear" onClick={() => setVals(v => ({ ...v, [m.id]: null }))}>очистить</button>}
          </div>
          <ValueInput metric={m} value={vals[m.id] ?? null} onChange={v => setVals(s => ({ ...s, [m.id]: v }))} />
        </div>
      ))}
      {showNote ? (
        <label className="hx-note">
          <span>Заметка</span>
          <textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} rows={2} />
        </label>
      ) : (
        <button type="button" className="text-button quiet" onClick={() => setShowNote(true)}>＋ заметка</button>
      )}
      <ErrorLine text={err} />
      <button type="button" className="primary wide" disabled={busy} onClick={save}>
        {busy ? 'Сохраняю…' : `Сохранить · ${filled} из ${metrics.length}`}
      </button>
    </section>
  );
}
