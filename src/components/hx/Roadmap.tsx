'use client';

import { useMemo, useState } from 'react';
import { CalendarClock, Check, ChevronDown, Circle } from 'lucide-react';
import { TxDialog } from '../TxDialog';
import { PRIORITY_NAMES, TASK_CATEGORY_NAMES, TASK_STATUS_NAMES, type HxData, type HxPriority, type HxReview, type HxTask, type HxTaskStatus } from '@/lib/hx/types';
import { addDays, daysBetween, fmtDay, fmtTime, plural, windowMean } from '@/lib/hx/stats';
import { allSeries, fmtSeries, isFlat } from './series';
import { Chips, Empty, ErrorLine } from './ui';
import type { Hx } from './useHx';

/**
 * План обследований: что назначил врач, когда запись, что вышло, что дальше.
 * Плюс обзоры на 30, 60 и 90 день от начала плана — свои заметки и средние
 * показателей «до» и «сейчас». Никаких назначений от приложения.
 */

/** Частые названия — только чтобы не печатать. Добавлять то, что назначил врач. */
const COMMON: Record<string, string[]> = {
  cardio: ['ЭКГ', 'ЭхоКГ (УЗИ сердца)', 'Холтер ЭКГ', 'Суточный мониторинг давления', 'Нагрузочный тест', 'Консультация кардиолога'],
  hormonal: ['Тестостерон общий и свободный', 'Эстрадиол', 'Гематокрит и гемоглобин', 'ПСА', 'ЛГ и ФСГ', 'Пролактин', 'ГСПГ', 'Консультация эндокринолога'],
  sleep: ['Исследование сна (апноэ)', 'Консультация сомнолога'],
  sexual: ['Консультация уролога-андролога', 'УЗИ простаты', 'Допплер сосудов'],
  blood: ['Общий анализ крови', 'Биохимия крови', 'Липидный профиль', 'Глюкоза и HbA1c', 'Витамин D', 'Ферритин и B12', 'ТТГ'],
  general: ['Терапевт', 'Стоматолог'],
};
const CATS = Object.keys(TASK_CATEGORY_NAMES);
const REVIEW_DAYS = [30, 60, 90] as const;
const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const localYmd = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const when = (t: HxTask) => (t.appointmentAt ? localYmd(t.appointmentAt) : t.dueDate);

export function Roadmap({ data, hx }: { data: HxData; hx: Hx }) {
  const [cat, setCat] = useState<string>('all');
  const [edit, setEdit] = useState<HxTask | 'new' | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const today = data.today;

  const tasks = data.tasks.filter(t => cat === 'all' || t.category === cat);
  const active = tasks.filter(t => t.status === 'todo' || t.status === 'scheduled')
    .sort((a, b) => (when(a) ?? '9999').localeCompare(when(b) ?? '9999') || ['high', 'medium', 'low'].indexOf(a.priority) - ['high', 'medium', 'low'].indexOf(b.priority));
  const closed = tasks.filter(t => t.status === 'done' || t.status === 'skipped')
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  const usedCats = CATS.filter(c => data.tasks.some(t => t.category === c));

  const quickDone = async (t: HxTask) => {
    setErr(null);
    try {
      const j = await hx.call('POST', 'tasks', { ...t, status: 'done' });
      hx.put('tasks', [j.task]);
      setEdit(j.task);
    } catch (e) { setErr((e as Error).message); }
  };

  const row = (t: HxTask) => {
    const w = when(t);
    const late = (t.status === 'todo' || t.status === 'scheduled') && w && w < today;
    return (
      <div key={t.id} className={['hx-taskrow', 'hx-task', t.status === 'done' ? 'is-done' : '', t.status === 'skipped' ? 'is-skipped' : ''].filter(Boolean).join(' ')}>
        <button type="button" className="hx-taskcheck" onClick={() => (t.status === 'done' ? setEdit(t) : quickDone(t))} aria-label={t.status === 'done' ? `${t.title}: сделано` : `Отметить сделанным: ${t.title}`}>
          {t.status === 'done' ? <Check /> : <Circle />}
        </button>
        <button type="button" className="row-copy hx-taskopen" onClick={() => setEdit(t)}>
          <strong>{t.title}</strong>
          <small>
            {[
              cat === 'all' ? TASK_CATEGORY_NAMES[t.category] ?? t.category : null,
              t.status === 'done' ? `сделано${t.completedAt ? ' ' + fmtDay(localYmd(t.completedAt)) : ''}` : t.status === 'skipped' ? 'не нужно' : null,
              t.status !== 'done' && t.status !== 'skipped' && t.appointmentAt ? `запись ${fmtDay(localYmd(t.appointmentAt))} в ${fmtTime(t.appointmentAt)}` : null,
              t.status !== 'done' && t.status !== 'skipped' && !t.appointmentAt && t.dueDate ? `${late ? 'срок прошёл' : 'срок'} ${fmtDay(t.dueDate)}` : null,
              t.doctor, t.priority === 'high' && t.status !== 'done' ? 'важно' : null,
            ].filter(Boolean).join(' · ')}
          </small>
          {t.status === 'done' && t.result && <small className="hx-result">{t.result}</small>}
        </button>
        {late && <span className="hx-late" aria-label="срок прошёл"><CalendarClock /></span>}
      </div>
    );
  };

  return (
    <>
      <StartCard data={data} hx={hx} />

      <section className="card">
        <div className="section-title">
          <h2>Обследования</h2>
          <button type="button" className="text-button" onClick={() => setEdit('new')}>＋ Добавить</button>
        </div>
        {usedCats.length > 1 && (
          <Chips label="Раздел" value={cat} onChange={setCat} options={[['all', 'Все'], ...usedCats.map(c => [c, TASK_CATEGORY_NAMES[c]] as [string, string])]} />
        )}
        {data.tasks.length === 0 ? (
          <Empty title="План пуст" text="Добавь обследования и визиты, которые назначил врач: срок, запись, результат и что дальше." action={<button type="button" className="primary wide" onClick={() => setEdit('new')}>Добавить обследование</button>} />
        ) : (
          <>
            {active.length === 0 && <p className="health-caption">Всё запланированное сделано.</p>}
            {active.map(row)}
            {closed.length > 0 && (
              <>
                <button type="button" className="hx-more" aria-expanded={showDone} onClick={() => setShowDone(v => !v)}>
                  Сделано и не нужно: {closed.length} <ChevronDown className="hx-chev" aria-hidden="true" />
                </button>
                {showDone && closed.map(row)}
              </>
            )}
          </>
        )}
        <ErrorLine text={err} />
      </section>

      <Reviews data={data} hx={hx} />

      {edit && <TaskDialog hx={hx} task={edit === 'new' ? null : edit} defaultCat={cat === 'all' ? 'general' : cat} onClose={() => setEdit(null)} />}
    </>
  );
}

function StartCard({ data, hx }: { data: HxData; hx: Hx }) {
  const start = data.settings.roadmapStart;
  const [editing, setEditing] = useState(!start);
  const [val, setVal] = useState(start ?? data.today);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (v: string | null) => {
    setBusy(true); setErr(null);
    try {
      const j = await hx.call('POST', 'settings', { roadmapStart: v });
      hx.patch(d => ({ ...d, settings: j.settings }));
      setEditing(false);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const day = start ? daysBetween(start, data.today) + 1 : null;

  return (
    <section className="card">
      <div className="section-title">
        <h2>Начало плана</h2>
        {start && !editing && <button type="button" className="text-button" onClick={() => { setVal(start); setEditing(true); }}>Изменить</button>}
      </div>
      {!editing && start && (
        <p className="hx-startline"><b>{fmtDay(start, true)}</b> · {day! > 0 ? `сегодня ${day}-й день` : `через ${1 - day!} ${plural(1 - day!, 'день', 'дня', 'дней')}`}</p>
      )}
      {editing && (
        <>
          <p className="health-caption">С этой даты считаются обзоры на 30, 60 и 90 день — например, день начала терапии или первого визита.</p>
          <div className="hx-daypick">
            <input type="date" value={val} onChange={e => setVal(e.target.value)} aria-label="Дата начала плана" />
            <button type="button" className="primary hx-mini" disabled={busy || !val} onClick={() => save(val)}>Сохранить</button>
            {start && <button type="button" className="secondary hx-mini" onClick={() => setEditing(false)}>Отмена</button>}
          </div>
          {start && <button type="button" className="text-button quiet" disabled={busy} onClick={() => save(null)}>Убрать дату начала</button>}
        </>
      )}
      <ErrorLine text={err} />
    </section>
  );
}

function Reviews({ data, hx }: { data: HxData; hx: Hx }) {
  const start = data.settings.roadmapStart;
  const series = useMemo(() => allSeries(data).filter(s => !s.id.startsWith('lab:') && !s.id.startsWith('med:') && s.category !== 'meds'), [data]);
  const [open, setOpen] = useState<number | null>(() => {
    if (!start) return null;
    const day = daysBetween(start, data.today);
    return REVIEW_DAYS.find(d => day <= d + 7) ?? 90;
  });
  if (!start) return null;

  return (
    <section className="card">
      <div className="section-title"><h2>Обзоры 30 · 60 · 90</h2></div>
      <p className="health-caption">Средние за 14 дней до начала и за 14 дней перед днём обзора. Это твои записи, а не выводы.</p>
      {REVIEW_DAYS.map(day => {
        const date = addDays(start, day);
        const left = daysBetween(data.today, date);
        const review = data.reviews.find(r => r.day === day);
        const isOpen = open === day;
        return (
          <div key={day} className={['hx-lab', isOpen ? 'is-open' : ''].filter(Boolean).join(' ')}>
            <button type="button" className="hx-labhead" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : day)}>
              <span className="row-copy">
                <strong>{day}-й день · {fmtDay(date)}</strong>
                <small>{left > 0 ? `через ${left} ${plural(left, 'день', 'дня', 'дней')}` : left === 0 ? 'сегодня' : 'прошёл'}{review?.notes ? ' · есть заметки' : ''}</small>
              </span>
              <ChevronDown className="hx-chev" aria-hidden="true" />
            </button>
            {isOpen && <ReviewBody key={day} data={data} hx={hx} day={day} date={date} start={start} review={review} series={series} />}
          </div>
        );
      })}
    </section>
  );
}

function ReviewBody({ data, hx, day, date, start, review, series }: {
  data: HxData; hx: Hx; day: number; date: string; start: string; review?: HxReview; series: ReturnType<typeof allSeries>;
}) {
  const [notes, setNotes] = useState(review?.notes ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const upTo = date <= data.today ? date : data.today;
  const reached = daysBetween(start, data.today) >= 14;
  const rows = reached ? series.map(s => ({ s, before: windowMean(s.data, addDays(start, -1), 14), now: windowMean(s.data, upTo, 14) }))
    .filter(r => r.before.n > 0 && r.now.n > 0).slice(0, 10) : [];

  const save = async () => {
    setBusy(true); setErr(null); setSaved(false);
    try {
      const j = await hx.call('POST', 'reviews', { day, notes });
      hx.put('reviews', [j.review]);
      setSaved(true);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="hx-labbody">
      {rows.length > 0 ? (
        <>
          <div className="hx-trend hx-trend-head"><span>Показатель</span><span>До начала</span><span>{date <= data.today ? `К ${day}-му дню` : 'Последние 14 дн.'}</span></div>
          {rows.map(({ s, before, now }) => {
            const diff = now.mean! - before.mean!;
            const flat = isFlat(s, diff);
            const good = s.higherIsBetter === null || flat ? null : (diff > 0) === s.higherIsBetter;
            return (
              <div key={s.id} className="hx-trend">
                <span>{s.name}</span>
                <span className="hx-delta"><b>{fmtSeries(s, before.mean)}</b><small>{before.n} дн.</small></span>
                <span className={['hx-delta', flat ? 'is-flat' : good === true ? 'is-good' : good === false ? 'is-bad' : ''].filter(Boolean).join(' ')}>
                  <b>{fmtSeries(s, now.mean)}</b><i>{flat ? '→' : diff > 0 ? '↑' : '↓'}</i><small>{now.n} дн.</small>
                </span>
              </div>
            );
          })}
        </>
      ) : <p className="health-caption">{reached ? 'Нет показателей, записанных и до начала, и после него.' : 'Сравнение появится через 14 дней после начала.'}</p>}
      <label className="hx-note">Заметки обзора
        <textarea value={notes} onChange={e => { setNotes(e.target.value); setSaved(false); }} maxLength={8000} rows={4} placeholder="Что изменилось, что сказал врач, вопросы к следующему визиту" />
      </label>
      <ErrorLine text={err} />
      <div className="hx-actions">
        <button type="button" className="secondary" disabled={busy || notes === (review?.notes ?? '')} onClick={save}>{saved ? 'Сохранено' : 'Сохранить заметки'}</button>
      </div>
    </div>
  );
}

function TaskDialog({ hx, task, defaultCat, onClose }: { hx: Hx; task: HxTask | null; defaultCat: string; onClose: () => void }) {
  const [f, setF] = useState({
    title: task?.title ?? '',
    category: task?.category ?? defaultCat,
    priority: (task?.priority ?? 'medium') as HxPriority,
    status: (task?.status ?? 'todo') as HxTaskStatus,
    dueDate: task?.dueDate ?? '',
    appointmentAt: task?.appointmentAt ? localInput(task.appointmentAt) : '',
    doctor: task?.doctor ?? '',
    place: task?.place ?? '',
    result: task?.result ?? '',
    followUp: task?.followUp ?? '',
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(x => ({ ...x, [k]: v }));
  const common = COMMON[f.category] ?? [];

  const save = async () => {
    if (!f.title.trim()) { setErr('Впиши название.'); return; }
    setBusy(true); setErr(null);
    try {
      const j = await hx.call('POST', 'tasks', {
        id: task?.id, title: f.title.trim(), category: f.category, priority: f.priority, status: f.status,
        dueDate: f.dueDate || null, appointmentAt: f.appointmentAt ? new Date(f.appointmentAt).toISOString() : null,
        doctor: f.doctor.trim() || null, place: f.place.trim() || null, result: f.result.trim() || null, followUp: f.followUp.trim() || null,
      });
      hx.put('tasks', [j.task]);
      onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const remove = async () => {
    if (!task) return;
    setBusy(true);
    try {
      await hx.call('DELETE', 'tasks', undefined, task.id);
      hx.drop('tasks', r => r.id === task.id);
      onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <TxDialog title={task ? 'Обследование' : 'Новое обследование'} onClose={onClose}>
      <span className="field-label">Раздел</span>
      <Chips label="Раздел" value={f.category} onChange={v => set('category', v)} options={CATS.map(c => [c, TASK_CATEGORY_NAMES[c]] as [string, string])} />
      <label>Название<input value={f.title} onChange={e => set('title', e.target.value)} maxLength={160} placeholder="что назначил врач" /></label>
      {!task && common.length > 0 && (
        <div className="hx-common">
          <small>Частые — чтобы не печатать:</small>
          <Chips label="Частые обследования" value={f.title} onChange={v => set('title', v)} options={common.map(c => [c, c] as [string, string])} />
        </div>
      )}
      <span className="field-label">Статус</span>
      <Chips label="Статус" value={f.status} onChange={v => set('status', v)} options={(Object.keys(TASK_STATUS_NAMES) as HxTaskStatus[]).map(s => [s, TASK_STATUS_NAMES[s]] as [HxTaskStatus, string])} />
      <span className="field-label">Важность</span>
      <Chips label="Важность" value={f.priority} onChange={v => set('priority', v)} options={(Object.keys(PRIORITY_NAMES) as HxPriority[]).map(p => [p, PRIORITY_NAMES[p]] as [HxPriority, string])} />
      <div className="hx-pair">
        <label>Сделать до<input type="date" value={f.dueDate} onChange={e => set('dueDate', e.target.value)} /></label>
        <label>Запись<input type="datetime-local" value={f.appointmentAt} onChange={e => set('appointmentAt', e.target.value)} /></label>
      </div>
      <div className="hx-pair">
        <label>Врач<input value={f.doctor} onChange={e => set('doctor', e.target.value)} maxLength={120} /></label>
        <label>Где<input value={f.place} onChange={e => set('place', e.target.value)} maxLength={160} /></label>
      </div>
      <label>Результат<textarea value={f.result} onChange={e => set('result', e.target.value)} maxLength={4000} rows={3} placeholder="что показало обследование — своими словами или из заключения" /></label>
      <label>Что дальше<textarea value={f.followUp} onChange={e => set('followUp', e.target.value)} maxLength={4000} rows={2} placeholder="что сказал врач: повторить через…, следующий визит…" /></label>
      <ErrorLine text={err} />
      {!confirm ? (
        <div className="form-actions">
          <button type="button" className="primary" disabled={busy} onClick={save}>Сохранить</button>
          {task && <button type="button" className="delete" disabled={busy} onClick={() => setConfirm(true)} aria-label="Удалить обследование">✕</button>}
        </div>
      ) : (
        <div className="hx-confirm">
          <p className="hx-dlgtext">Удалить «{task?.title}» вместе с результатом?</p>
          <div className="form-actions">
            <button type="button" className="primary hx-danger" disabled={busy} onClick={remove}>Удалить</button>
            <button type="button" className="secondary" onClick={() => setConfirm(false)}>Отмена</button>
          </div>
        </div>
      )}
    </TxDialog>
  );
}
