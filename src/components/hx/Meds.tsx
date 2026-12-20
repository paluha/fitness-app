'use client';

import { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { TxDialog } from '../TxDialog';
import type { HxData, HxDose, HxMed, HxMedKind, HxSchedule, HxSideEffect } from '@/lib/hx/types';
import { MED_KIND_NAMES } from '@/lib/hx/types';
import { addDays, daysBetween, dosesOn, doseText, dueOn, fmtDay, fmtTime, plural, scheduleText } from '@/lib/hx/stats';
import { Chips, Empty, ErrorLine } from './ui';
import type { Hx } from './useHx';

/**
 * Препараты: что принимаю, когда положено, когда принял на самом деле.
 *
 * Дозы приложение не подсказывает и не оценивает: в форме только то, что
 * назначил врач. Смена дозы или схемы сохраняется отдельной записью с
 * датой — на графиках аналитики это вертикальная отметка.
 */

const KIND_DEFAULTS: Record<HxMedKind, { name: string; unit: string; form: string; route: string }> = {
  testosterone: { name: 'Тестостерон', unit: 'мг', form: 'Укол', route: 'в/м' },
  hcg: { name: 'ХГЧ', unit: 'ЕД', form: 'Укол', route: 'п/к' },
  tadalafil: { name: 'Тадалафил', unit: 'мг', form: 'Таблетка', route: 'внутрь' },
  b12: { name: 'B12', unit: 'мкг', form: 'Укол', route: 'в/м' },
  custom: { name: '', unit: 'мг', form: 'Таблетка', route: '' },
};
const SITES = ['Ягодица Л', 'Ягодица П', 'Бедро Л', 'Бедро П', 'Дельта Л', 'Дельта П', 'Живот'];
const EFFECTS = ['Акне', 'Отёки', 'Головная боль', 'Раздражительность', 'Боль в месте укола', 'Приливы', 'Заложенность носа', 'Боль в спине', 'Чувствительность сосков', 'Бессонница'];
const DAYS: [number, string][] = [[1, 'пн'], [2, 'вт'], [3, 'ср'], [4, 'чт'], [5, 'пт'], [6, 'сб'], [7, 'вс']];

const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fromInput = (v: string) => new Date(v).toISOString();
const ago = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 36e5;
  if (h < 1) return 'меньше часа назад';
  if (h < 48) { const n = Math.round(h); return `${n} ${plural(n, 'час', 'часа', 'часов')} назад`; }
  const n = Math.floor(h / 24);
  return `${n} ${plural(n, 'день', 'дня', 'дней')} назад`;
};

function nextDue(med: HxMed, today: string, doses: HxDose[]): string | null {
  if (med.schedule.type === 'asNeeded') return null;
  for (let i = 0; i < 120; i++) {
    const d = addDays(today, i);
    if (dueOn(med, d, doses) && !(i === 0 && dosesOn(med.id, d, doses).length)) return d;
  }
  return null;
}

export function Meds({ data, hx }: { data: HxData; hx: Hx }) {
  const [medEdit, setMedEdit] = useState<HxMed | 'new' | null>(null);
  const [doseEdit, setDoseEdit] = useState<{ med: HxMed; dose?: HxDose } | null>(null);
  const [fxEdit, setFxEdit] = useState<HxSideEffect | 'new' | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [shown, setShown] = useState(25);
  const [err, setErr] = useState<string | null>(null);
  const today = data.today;
  const active = data.meds.filter(m => !m.archived);
  const finished = data.meds.filter(m => m.archived);
  const medName = (id: string | null) => data.meds.find(m => m.id === id)?.name ?? '';

  const quick = async (m: HxMed, skipped = false) => {
    setErr(null);
    try {
      const j = await hx.call('POST', 'doses', { medId: m.id, at: new Date().toISOString(), dose: skipped ? null : m.dose, unit: m.unit, skipped });
      hx.put('doses', [j.dose]);
    } catch (e) { setErr((e as Error).message); }
  };

  /** Лента: приёмы, смены дозы и побочные эффекты одним списком по времени. */
  // Без useMemo: компилятор React запоминает сам
  const timeline = (() => {
    type Item = { key: string; at: string; date: string; kind: 'dose' | 'change' | 'fx'; medId: string | null; text: string; sub: string; ord?: number; onClick?: () => void };
    const items: Item[] = [];
    for (const d of data.doses) {
      const med = data.meds.find(m => m.id === d.medId);
      if (!med) continue;
      items.push({
        key: 'd' + d.id, at: d.at, date: d.date, kind: 'dose', medId: d.medId,
        text: `${med.name}${d.skipped ? ' — пропуск' : d.dose !== null ? ` · ${doseText(d.dose, d.unit)}` : ''}`,
        sub: [fmtTime(d.at), d.site, d.note].filter(Boolean).join(' · '),
        onClick: () => setDoseEdit({ med, dose: d }),
      });
    }
    const byMed = new Map<string, typeof data.medChanges>();
    for (const c of data.medChanges) byMed.set(c.medId, [...(byMed.get(c.medId) ?? []), c]);
    for (const [medId, list] of byMed) {
      list.sort((a, b) => a.date.localeCompare(b.date));
      list.forEach((c, i) => {
        const prev = list[i - 1];
        const what = prev
          ? `${doseText(prev.dose, prev.unit) || '—'} ${scheduleText(prev.schedule)} → ${doseText(c.dose, c.unit) || '—'} ${scheduleText(c.schedule)}`
          : `начало: ${[doseText(c.dose, c.unit), scheduleText(c.schedule)].filter(Boolean).join(', ')}`;
        items.push({ key: 'c' + c.id, at: `${c.date}T12:00:00.000Z`, date: c.date, kind: 'change', medId, ord: i, text: `${medName(medId)}: ${prev ? 'смена схемы' : 'курс начат'}`, sub: [what, c.note && c.note !== 'начало' ? c.note : ''].filter(Boolean).join(' · ') });
      });
    }
    for (const s of data.sideEffects) {
      items.push({
        key: 'f' + s.id, at: s.at, date: s.date, kind: 'fx', medId: s.medId,
        text: `${s.effect}${s.severity ? ` · ${['', 'лёгкий', 'умеренный', 'сильный'][s.severity]}` : ''}`,
        sub: [fmtTime(s.at), s.medId ? medName(s.medId) : '', s.note].filter(Boolean).join(' · '),
        onClick: () => setFxEdit(s),
      });
    }
    return items.filter(i => filter === 'all' || i.medId === filter || (filter === 'fx' && i.kind === 'fx')).sort((a, b) =>
      // Новое сверху; смена схемы — начало своего дня, поэтому под приёмами того же дня
      b.date.localeCompare(a.date)
      || (a.kind === 'change' ? 1 : 0) - (b.kind === 'change' ? 1 : 0)
      || (a.kind === 'change' && b.kind === 'change' ? (b.ord ?? 0) - (a.ord ?? 0) : b.at.localeCompare(a.at)));
  })();

  return (
    <>
      <section className="card">
        <div className="section-title">
          <h2>Что принимаю</h2>
          <button type="button" className="text-button" onClick={() => setMedEdit('new')}>＋ Добавить</button>
        </div>
        {active.length === 0 && (
          <Empty title="Список пуст" text="Тестостерон, ХГЧ, тадалафил, B12 или любой свой препарат — с дозой и схемой из назначения." action={<button type="button" className="dark-action" onClick={() => setMedEdit('new')}>Добавить препарат</button>} />
        )}
        {active.map(m => {
          const mine = data.doses.filter(d => d.medId === m.id && !d.skipped);
          const last = mine[mine.length - 1];
          const todayDoses = dosesOn(m.id, today, data.doses);
          const due = dueOn(m, today, data.doses);
          const next = nextDue(m, today, data.doses);
          return (
            <article key={m.id} className="health-med hx-med">
              <div>
                <span className="health-type">{MED_KIND_NAMES[m.kind]}{m.form ? ` · ${m.form}` : ''}{m.route ? ` · ${m.route}` : ''}</span>
                <b>{m.name}{m.dose !== null ? ` · ${doseText(m.dose, m.unit)}` : ''}</b>
                <small>{scheduleText(m.schedule)}{m.remindAt ? ` · напомню в ${m.remindAt}` : ''}</small>
                <small className={last ? 'is-logged' : undefined}>
                  {last ? `последний приём: ${fmtDay(last.date)}, ${fmtTime(last.at)} · ${ago(last.at)}` : 'приёмов ещё нет'}
                </small>
                {next && <small>{todayDoses.length && due ? 'сегодня принято · ' : ''}{next === today ? 'сегодня по схеме' : `следующий: ${fmtDay(next)}${daysBetween(today, next) <= 7 ? ` (через ${daysBetween(today, next)} ${plural(daysBetween(today, next), 'день', 'дня', 'дней')})` : ''}`}</small>}
              </div>
              <div className="health-med-actions">
                <button type="button" onClick={() => setDoseEdit({ med: m })}>Записать</button>
                <button type="button" onClick={() => setMedEdit(m)} aria-label={`Изменить ${m.name}`}><MoreHorizontal /></button>
              </div>
              {due && !todayDoses.length && (
                <div className="hx-medquick">
                  <button type="button" className="secondary" onClick={() => quick(m)}>Принял сейчас{m.dose !== null ? ` · ${doseText(m.dose, m.unit)}` : ''}</button>
                  <button type="button" className="text-button quiet" onClick={() => quick(m, true)}>пропустил</button>
                </div>
              )}
            </article>
          );
        })}
        {finished.length > 0 && (
          <details className="health-finished">
            <summary>Завершённые · {finished.length}</summary>
            {finished.map(m => (
              <article key={m.id} className="health-med is-paused">
                <div>
                  <span className="health-type">{MED_KIND_NAMES[m.kind]}</span>
                  <b>{m.name}</b>
                  <small>{[doseText(m.dose, m.unit), scheduleText(m.schedule)].filter(Boolean).join(' · ')}{m.endedAt ? ` · до ${fmtDay(m.endedAt)}` : ''}</small>
                </div>
                <div className="health-med-actions">
                  <button type="button" onClick={() => setMedEdit(m)} aria-label={`Изменить ${m.name}`}><MoreHorizontal /></button>
                </div>
              </article>
            ))}
          </details>
        )}
        <ErrorLine text={err} />
        <p className="health-caption hx-disclaimer">Дозы — из назначения врача. Приложение их не подсказывает и не оценивает.</p>
      </section>

      <section className="card">
        <div className="section-title">
          <h2>Побочные эффекты</h2>
          <button type="button" className="text-button" onClick={() => setFxEdit('new')}>＋ Записать</button>
        </div>
        {data.sideEffects.length === 0
          ? <p className="health-caption">Пока ничего не записано. Акне, отёки, головная боль — с силой и препаратом, если связан.</p>
          : <p className="health-caption">{data.sideEffects.length} {plural(data.sideEffects.length, 'запись', 'записи', 'записей')} · последняя {fmtDay(data.sideEffects[data.sideEffects.length - 1].date)}. Все — в истории ниже.</p>}
      </section>

      <section className="card">
        <div className="section-title"><h2>История</h2><span className="count">{timeline.length}</span></div>
        <Chips label="Фильтр" value={filter} onChange={setFilter} options={[['all', 'Всё'], ...data.meds.map(m => [m.id, m.name] as [string, string]), ['fx', 'Побочные']]} />
        {timeline.length === 0 && <p className="health-caption" style={{ marginTop: 12 }}>Записей пока нет.</p>}
        <div className="hx-timeline">
          {timeline.slice(0, shown).map((it, i, arr) => (
            <div key={it.key}>
              {(i === 0 || arr[i - 1].date !== it.date) && <span className="hx-tday">{it.date === today ? 'Сегодня' : fmtDay(it.date, true)}</span>}
              <button type="button" className={`hx-titem is-${it.kind}`} onClick={it.onClick} disabled={!it.onClick}>
                <i />
                <span><b>{it.text}</b><small>{it.sub}</small></span>
              </button>
            </div>
          ))}
        </div>
        {timeline.length > shown && <button type="button" className="text-button" onClick={() => setShown(s => s + 25)}>Показать ещё</button>}
      </section>

      {medEdit && <MedDialog data={data} hx={hx} med={medEdit === 'new' ? null : medEdit} onClose={() => setMedEdit(null)} />}
      {doseEdit && <DoseDialog hx={hx} med={doseEdit.med} dose={doseEdit.dose} onClose={() => setDoseEdit(null)} />}
      {fxEdit && <SideEffectDialog data={data} hx={hx} fx={fxEdit === 'new' ? null : fxEdit} onClose={() => setFxEdit(null)} />}
    </>
  );
}

function ScheduleEditor({ value, onChange }: { value: HxSchedule; onChange: (s: HxSchedule) => void }) {
  return (
    <>
      <span className="field-label">Схема</span>
      <Chips label="Схема" value={value.type} onChange={t => onChange(
        t === 'weekly' ? { type: 'weekly', days: value.type === 'weekly' ? value.days : [1] }
          : t === 'interval' ? { type: 'interval', everyDays: value.type === 'interval' ? value.everyDays : 3 }
            : { type: t } as HxSchedule,
      )} options={[['daily', 'Каждый день'], ['weekly', 'По дням недели'], ['interval', 'Раз в N дней'], ['asNeeded', 'По необходимости']]} />
      {value.type === 'weekly' && (
        <div className="hx-chips hx-days">
          {DAYS.map(([d, n]) => (
            <button key={d} type="button" className={value.days.includes(d) ? 'is-on' : undefined}
              onClick={() => onChange({ type: 'weekly', days: value.days.includes(d) ? value.days.filter(x => x !== d) : [...value.days, d].sort() })}>{n}</button>
          ))}
        </div>
      )}
      {value.type === 'interval' && (
        <label>Через сколько дней
          <input inputMode="numeric" value={value.everyDays} onChange={e => onChange({ type: 'interval', everyDays: Math.max(1, Math.min(365, Number(e.target.value) || 1)) })} />
        </label>
      )}
    </>
  );
}

function MedDialog({ data, hx, med, onClose }: { data: HxData; hx: Hx; med: HxMed | null; onClose: () => void }) {
  const [kind, setKind] = useState<HxMedKind>(med?.kind ?? 'custom');
  const [name, setName] = useState(med?.name ?? '');
  const [dose, setDose] = useState(med?.dose !== null && med?.dose !== undefined ? String(med.dose).replace('.', ',') : '');
  const [unit, setUnit] = useState(med?.unit ?? 'мг');
  const [form, setForm] = useState(med?.form ?? '');
  const [route, setRoute] = useState(med?.route ?? '');
  const [schedule, setSchedule] = useState<HxSchedule>(med?.schedule ?? { type: 'daily' });
  const [remindAt, setRemindAt] = useState(med?.remindAt ?? '');
  const [startedAt, setStartedAt] = useState(med?.startedAt ?? data.today);
  const [endedAt, setEndedAt] = useState(med?.endedAt ?? '');
  const [note, setNote] = useState(med?.note ?? '');
  const [changeFrom, setChangeFrom] = useState(data.today);
  const [changeNote, setChangeNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  const doseNum = dose.trim() === '' ? null : Number(dose.replace(',', '.'));
  const changed = !!med && (med.dose !== doseNum || (med.unit ?? '') !== unit || JSON.stringify(med.schedule) !== JSON.stringify(schedule));

  const pickKind = (k: HxMedKind) => {
    setKind(k);
    const d = KIND_DEFAULTS[k];
    if (!med) {
      if (!name.trim() || Object.values(KIND_DEFAULTS).some(x => x.name === name)) setName(d.name);
      setUnit(d.unit); setForm(d.form); setRoute(d.route);
    }
  };

  const submit = async (extra: Partial<HxMed> = {}) => {
    setBusy(true); setErr(null);
    try {
      if (dose.trim() && !Number.isFinite(doseNum)) throw new Error('Доза: нужно число');
      const j = await hx.call('POST', 'meds', {
        id: med?.id, name, kind, dose: doseNum, unit: unit || null, form: form || null, route: route || null, schedule,
        remindAt: remindAt || null, startedAt: startedAt || null, endedAt: endedAt || null, note: note || null,
        archived: !!endedAt, changeFrom, changeNote: changeNote || null, ...extra,
      });
      hx.put('meds', [j.med]);
      if (j.change) hx.put('medChanges', [j.change]);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!med) return;
    setBusy(true); setErr(null);
    try {
      await hx.call('DELETE', 'meds', undefined, med.id);
      hx.patch(d => ({ ...d, meds: d.meds.filter(m => m.id !== med.id), doses: d.doses.filter(x => x.medId !== med.id), medChanges: d.medChanges.filter(x => x.medId !== med.id) }));
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <TxDialog title={med ? med.name : 'Новый препарат'} onClose={onClose}>
      <span className="field-label">Что это</span>
      <Chips label="Вид" value={kind} onChange={pickKind} options={(Object.keys(MED_KIND_NAMES) as HxMedKind[]).map(k => [k, MED_KIND_NAMES[k]])} />
      <label>Название<input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Как в назначении" /></label>
      <div className="pair hx-pair">
        <label>Доза<input inputMode="decimal" value={dose} onChange={e => setDose(e.target.value)} placeholder="из назначения" /></label>
        <label>Единица<input value={unit} onChange={e => setUnit(e.target.value)} maxLength={20} /></label>
      </div>
      <div className="pair hx-pair">
        <label>Форма<input value={form} onChange={e => setForm(e.target.value)} maxLength={40} placeholder="укол, таблетка" /></label>
        <label>Способ<input value={route} onChange={e => setRoute(e.target.value)} maxLength={40} placeholder="в/м, п/к, внутрь" /></label>
      </div>
      <ScheduleEditor value={schedule} onChange={setSchedule} />
      <div className="pair hx-pair">
        <label>Напоминание<input type="time" value={remindAt} onChange={e => setRemindAt(e.target.value)} /></label>
        <label>Начало<input type="date" value={startedAt} onChange={e => setStartedAt(e.target.value)} /></label>
      </div>
      {changed && (
        <div className="hx-change">
          <b>Доза или схема меняется</b>
          <div className="pair hx-pair">
            <label>С какого дня<input type="date" value={changeFrom} onChange={e => setChangeFrom(e.target.value)} /></label>
            <label>Почему (необязательно)<input value={changeNote} onChange={e => setChangeNote(e.target.value)} maxLength={300} placeholder="по анализам, по назначению" /></label>
          </div>
        </div>
      )}
      {med && <label>Курс окончен<input type="date" value={endedAt} onChange={e => setEndedAt(e.target.value)} /></label>}
      <label>Заметка<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={2000} rows={2} /></label>
      <ErrorLine text={err} />
      <div className="form-actions">
        <button type="button" className="primary" disabled={busy || !name.trim()} onClick={() => submit()}>Сохранить</button>
        {med && <button type="button" className="delete" disabled={busy} onClick={() => setConfirmDel(true)} aria-label="Удалить препарат">✕</button>}
      </div>
      {confirmDel && (
        <div className="hx-confirm">
          <p>Удалить «{med?.name}» вместе со всеми приёмами? Если курс просто закончился, лучше укажи дату окончания — история останется.</p>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setConfirmDel(false)}>Не удалять</button>
            <button type="button" className="primary hx-danger" disabled={busy} onClick={remove}>Удалить всё</button>
          </div>
        </div>
      )}
    </TxDialog>
  );
}

function DoseDialog({ hx, med, dose, onClose }: { hx: Hx; med: HxMed; dose?: HxDose; onClose: () => void }) {
  const [at, setAt] = useState(localInput(dose?.at ?? new Date().toISOString()));
  const [amount, setAmount] = useState(dose ? (dose.dose !== null ? String(dose.dose).replace('.', ',') : '') : med.dose !== null ? String(med.dose).replace('.', ',') : '');
  const [unit, setUnit] = useState(dose?.unit ?? med.unit ?? '');
  const [site, setSite] = useState(dose?.site ?? '');
  const [skipped, setSkipped] = useState(dose?.skipped ?? false);
  const [note, setNote] = useState(dose?.note ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const injection = /укол|инъек|в\/м|п\/к/i.test(`${med.form} ${med.route}`) || ['testosterone', 'hcg', 'b12'].includes(med.kind);

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const n = amount.trim() === '' ? null : Number(amount.replace(',', '.'));
      if (amount.trim() && !Number.isFinite(n)) throw new Error('Доза: нужно число');
      const j = await hx.call('POST', 'doses', { id: dose?.id, medId: med.id, at: fromInput(at), dose: skipped ? null : n, unit: unit || null, site: injection ? site || null : null, skipped, note: note || null });
      hx.put('doses', [j.dose]);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!dose) return;
    setBusy(true);
    try {
      await hx.call('DELETE', 'doses', undefined, dose.id);
      hx.drop('doses', r => r.id === dose.id);
      onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <TxDialog title={`${med.name}: приём`} onClose={onClose}>
      <label>Когда на самом деле<input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} /></label>
      <Chips label="Статус" value={skipped ? 'skip' : 'take'} onChange={v => setSkipped(v === 'skip')} options={[['take', 'Принял'], ['skip', 'Пропустил']]} />
      {!skipped && (
        <div className="pair hx-pair">
          <label>Доза<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <label>Единица<input value={unit} onChange={e => setUnit(e.target.value)} maxLength={20} /></label>
        </div>
      )}
      {!skipped && injection && (
        <>
          <span className="field-label">Место укола</span>
          <Chips label="Место" value={site} onChange={s => setSite(site === s ? '' : s)} options={SITES.map(s => [s, s] as [string, string])} />
        </>
      )}
      <label>Заметка<input value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></label>
      <ErrorLine text={err} />
      <div className="form-actions">
        <button type="button" className="primary" disabled={busy} onClick={submit}>Сохранить</button>
        {dose && <button type="button" className="delete" disabled={busy} onClick={remove} aria-label="Удалить приём">✕</button>}
      </div>
    </TxDialog>
  );
}

export function SideEffectDialog({ data, hx, fx, onClose }: { data: HxData; hx: Hx; fx: HxSideEffect | null; onClose: () => void }) {
  const [effect, setEffect] = useState(fx?.effect ?? '');
  const [severity, setSeverity] = useState<string>(fx?.severity ? String(fx.severity) : '');
  const [medId, setMedId] = useState(fx?.medId ?? '');
  const [at, setAt] = useState(localInput(fx?.at ?? new Date().toISOString()));
  const [note, setNote] = useState(fx?.note ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const j = await hx.call('POST', 'side-effects', { id: fx?.id, effect, severity: severity ? Number(severity) : null, medId: medId || null, at: fromInput(at), note: note || null });
      hx.put('sideEffects', [j.sideEffect]);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!fx) return;
    setBusy(true);
    try {
      await hx.call('DELETE', 'side-effects', undefined, fx.id);
      hx.drop('sideEffects', r => r.id === fx.id);
      onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <TxDialog title="Побочный эффект" onClose={onClose}>
      <Chips label="Частые" value={effect} onChange={setEffect} options={EFFECTS.map(e => [e, e] as [string, string])} />
      <label>Что случилось<input value={effect} onChange={e => setEffect(e.target.value)} maxLength={120} /></label>
      <span className="field-label">Сила</span>
      <Chips label="Сила" value={severity} onChange={s => setSeverity(severity === s ? '' : s)} options={[['1', 'Лёгкий'], ['2', 'Умеренный'], ['3', 'Сильный']]} />
      <label>Связан с препаратом
        <select value={medId} onChange={e => setMedId(e.target.value)}>
          <option value="">Не знаю / ни с каким</option>
          {data.meds.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <label>Когда<input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} /></label>
      <label>Заметка<input value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></label>
      <ErrorLine text={err} />
      <div className="form-actions">
        <button type="button" className="primary" disabled={busy || !effect.trim()} onClick={submit}>Сохранить</button>
        {fx && <button type="button" className="delete" disabled={busy} onClick={remove} aria-label="Удалить запись">✕</button>}
      </div>
    </TxDialog>
  );
}
