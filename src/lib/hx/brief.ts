import { prisma } from '@/lib/prisma';
import { ensureHxSetup, localDate } from './server';
import { toDose, toEntry, toMed, toMedChange, toMetric, toSideEffect } from './map';
import { addDays, doseText, dueOn, scheduleText, valueText } from './stats';
import type { HxMed, MedPlanRow } from './types';

/**
 * Раздел «Здоровье» для других частей приложения: напоминания в Telegram,
 * Планер и ИИ-ассистент самого человека. Всё — только по своему userId.
 */

const hm = (tz: string, d: Date) => {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  } catch {
    return d.toISOString().slice(11, 16);
  }
};

/** Перенос старых записей, если человек ещё ни разу не открывал раздел. Ошибка не мешает вызывающему. */
async function setup(userId: string, tz: string) {
  try {
    await ensureHxSetup(userId, tz);
  } catch (e) {
    console.error('[hx] setup', e);
  }
}


/** Ближайшие дни приёма по схеме (с напоминанием) и отмечен ли приём сегодня. */
export async function medPlan(userId: string, tz: string, days = 8): Promise<MedPlanRow[]> {
  await setup(userId, tz);
  const today = localDate(tz);
  const meds = (await prisma.hxMed.findMany({ where: { userId, archived: false, remindAt: { not: null } } })).map(toMed);
  if (!meds.length) return [];
  const doses = (await prisma.hxDose.findMany({
    where: { userId, medId: { in: meds.map(m => m.id) }, date: { gte: addDays(today, -120) } },
    orderBy: { at: 'asc' },
  })).map(toDose);
  return meds.map(m => {
    const dates: string[] = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(today, i);
      if (dueOn(m, d, doses)) dates.push(d);
    }
    return {
      id: m.id, name: m.name, dose: doseText(m.dose, m.unit), remindAt: m.remindAt!, dates,
      takenToday: doses.some(d => d.medId === m.id && d.date === today),
    };
  });
}

/**
 * Самонаблюдение и препараты для ИИ-ассистента человека. Пропуски не
 * заполняются: дня без записи в тексте просто нет.
 */
export async function hxAiContext(userId: string, tz: string): Promise<{ observe: string; meds: string }> {
  await setup(userId, tz);
  const today = localDate(tz);
  const [metricRows, entryRows, medRows, doseRows, changeRows, fxRows] = await Promise.all([
    prisma.hxMetric.findMany({ where: { userId }, orderBy: { sortOrder: 'asc' } }),
    prisma.hxEntry.findMany({ where: { userId, date: { gte: addDays(today, -20) } }, orderBy: { at: 'asc' }, take: 600 }),
    prisma.hxMed.findMany({ where: { userId }, orderBy: [{ archived: 'asc' }, { sortOrder: 'asc' }] }),
    prisma.hxDose.findMany({ where: { userId, date: { gte: addDays(today, -90) } }, orderBy: { at: 'asc' } }),
    prisma.hxMedChange.findMany({ where: { userId, date: { gte: addDays(today, -120) } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    prisma.hxSideEffect.findMany({ where: { userId, date: { gte: addDays(today, -60) } }, orderBy: { at: 'desc' }, take: 12 }),
  ]);
  const metrics = metricRows.map(toMetric);
  const byId = new Map(metrics.map(m => [m.id, m]));

  // ── Самонаблюдение по дням ──
  const days = new Map<string, string[]>();
  for (const e of entryRows.map(toEntry)) {
    const m = byId.get(e.metricId);
    if (!m) continue;
    const val = valueText(m, e);
    if (!val && !e.text) continue;
    const when = m.slot === 'both' && e.slot ? (e.slot === 'morning' ? ' утром' : ' вечером') : '';
    const list = days.get(e.date) ?? [];
    list.push(`${m.name}${when}: ${val || e.text}${m.kind === 'bp' ? ` (в ${hm(tz, new Date(e.at))})` : ''}`);
    days.set(e.date, list);
  }
  const dayLines = [...days].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([d, l]) => `  ${d}: ${l.join(', ')}`);
  const tracked = metrics.filter(m => !m.archived && m.slot).map(m => m.name).join(', ');
  const observe = dayLines.length
    ? `Отмечает в разделе «Здоровье»: ${tracked || '—'}. Дни без записей — пропуски, не нули.\n${dayLines.join('\n')}`
    : 'За последние недели записей самонаблюдения нет. Не выдумывай эти данные.';

  // ── Препараты ──
  const meds = medRows.map(toMed);
  if (!meds.length) {
    return { observe, meds: 'Список препаратов пуст. Если для ответа важно, что человек принимает, — спроси, не домысливай.' };
  }
  const doses = doseRows.map(toDose);
  const changes = changeRows.map(toMedChange);
  const fmt = (m: HxMed) => {
    const mine = doses.filter(d => d.medId === m.id);
    const taken = mine.filter(d => !d.skipped);
    const last = taken[taken.length - 1];
    const last30 = mine.filter(d => d.date > addDays(today, -30));
    const head = [m.name, doseText(m.dose, m.unit), m.form, m.route, scheduleText(m.schedule)].filter(Boolean).join(' · ');
    const tail = m.archived || (m.endedAt && m.endedAt < today)
      ? `курс окончен${m.endedAt ? ' ' + m.endedAt : ''}`
      : last
        ? `последний приём ${last.date} в ${hm(tz, new Date(last.at))}${last.dose !== null ? ` (${doseText(last.dose, last.unit)})` : ''}; за 30 дней приёмов ${last30.filter(d => !d.skipped).length}, пропусков ${last30.filter(d => d.skipped).length}`
        : 'отметок приёма нет';
    const ch = changes.filter(c => c.medId === m.id && c.note !== 'начало').slice(-3)
      .map(c => `    изменение с ${c.date}: ${[doseText(c.dose, c.unit), scheduleText(c.schedule)].filter(Boolean).join(', ')}${c.note ? ` (${c.note})` : ''}`);
    return [`  ${head} — ${m.startedAt ? `с ${m.startedAt}; ` : ''}${tail}${m.note ? ` · ${m.note.replace(/\n+/g, '; ')}` : ''}`, ...ch].join('\n');
  };
  const active = meds.filter(m => !m.archived && !(m.endedAt && m.endedAt < today));
  const done = meds.filter(m => !active.includes(m));
  const medNames = new Map(meds.map(m => [m.id, m.name]));
  const fx = fxRows.map(toSideEffect).map(s => `  ${s.date}: ${s.effect}${s.severity ? ` (сила ${s.severity} из 3)` : ''}${s.medId ? ` · связывает с ${medNames.get(s.medId) ?? 'препаратом'}` : ''}`);
  const out: string[] = [];
  if (active.length) out.push('Принимает сейчас:', ...active.map(fmt));
  if (done.length) out.push('Завершённые курсы:', ...done.map(fmt));
  if (fx.length) out.push('Побочные эффекты (из записей):', ...fx);
  out.push('Дозы и схемы — из назначения врача: не предлагай их менять, при вопросе о дозе советуй обсудить с врачом.');
  return { observe, meds: out.join('\n') };
}

