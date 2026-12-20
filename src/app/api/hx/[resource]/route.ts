import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { HxInputError, bad, hxRoute, localDate, v } from '@/lib/hx/server';
import { toCheckin, toDose, toEntry, toLab, toMed, toMedChange, toMetric, toReview, toSideEffect, toTask } from '@/lib/hx/map';
import type { HxMetric } from '@/lib/hx/types';
import { medPlan } from '@/lib/hx/brief';
import { signParams } from '@/lib/hx/sign';

const REPORT_SECTIONS = ['summary', 'bp', 'entries', 'meds', 'fx', 'labs', 'roadmap', 'oura'] as const;

export const dynamic = 'force-dynamic';

/**
 * Запись в раздел «Здоровье»: POST создаёт или меняет, DELETE ?id= удаляет.
 *
 * Каждая запись ищется с where: { id, userId } — чужой id просто «не
 * найден», даже если существует.
 */

const KINDS = ['scale', 'number', 'yesno', 'choice', 'bp'] as const;
const CATEGORIES = ['wellbeing', 'sexual', 'cardio', 'sleep', 'nicotine', 'hormonal', 'body', 'other'] as const;
const SLOTS = ['morning', 'evening'] as const;
const METRIC_SLOTS = ['morning', 'evening', 'both'] as const;
const MED_KINDS = ['testosterone', 'hcg', 'tadalafil', 'b12', 'custom'] as const;
const STATUSES = ['todo', 'scheduled', 'done', 'skipped'] as const;
const PRIORITIES = ['high', 'medium', 'low'] as const;

type Body = Record<string, unknown>;
type Value = { value: number | null; value2: number | null; value3: number | null; text: string | null };

/** Значение по правилам показателя. Пусто — null: пропуск, а не ноль. */
function checkValue(m: HxMetric, raw: Body): Value | null {
  const text = v.str(raw.text, 500, m.name);
  if (m.kind === 'bp') {
    const sys = v.num(raw.value, 'верхнее давление', 50, 260);
    const dia = v.num(raw.value2, 'нижнее давление', 30, 180);
    const pulse = v.num(raw.value3, 'пульс', 25, 250);
    if (sys === null && dia === null && pulse === null) return null;
    if (sys === null || dia === null) throw new HxInputError('давление: нужны оба числа');
    if (dia >= sys) throw new HxInputError('давление: нижнее должно быть меньше верхнего');
    return { value: sys, value2: dia, value3: pulse, text };
  }
  if (m.kind === 'yesno') {
    if (raw.value === null || raw.value === undefined || raw.value === '') return text ? { value: null, value2: null, value3: null, text } : null;
    const n = v.num(raw.value, m.name, 0, 1);
    return { value: n, value2: null, value3: null, text };
  }
  const lo = m.min ?? (m.kind === 'number' ? -1e6 : 0);
  const hi = m.max ?? (m.kind === 'number' ? 1e6 : m.kind === 'choice' ? Math.max(0, (m.options?.length ?? 1) - 1) : 10);
  const n = v.num(raw.value, m.name, lo, hi);
  if (n === null) return text ? { value: null, value2: null, value3: null, text } : null;
  if ((m.kind === 'scale' || m.kind === 'choice') && !Number.isInteger(n)) throw new HxInputError(`${m.name}: целое число`);
  return { value: n, value2: null, value3: null, text };
}

async function metricOf(userId: string, id: unknown): Promise<HxMetric> {
  const m = await prisma.hxMetric.findFirst({ where: { id: String(id ?? ''), userId } });
  if (!m) throw new HxInputError('показатель не найден');
  return toMetric(m);
}

async function medOf(userId: string, id: unknown) {
  if (id === null || id === undefined || id === '') return null;
  const m = await prisma.hxMed.findFirst({ where: { id: String(id), userId }, select: { id: true } });
  if (!m) throw new HxInputError('препарат не найден');
  return m.id;
}

async function owned(model: 'hxEntry' | 'hxDose' | 'hxSideEffect' | 'hxTask' | 'hxMed' | 'hxMetric', userId: string, id: unknown) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const row = await (prisma[model] as any).findFirst({ where: { id: String(id ?? ''), userId }, select: { id: true } });
  if (!row) throw new HxInputError('запись не найдена');
  return row.id as string;
}

const sameSchedule = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Чтение по частям: сейчас только ближайшие приёмы для Планера. */
export async function GET(_request: Request, { params }: { params: Promise<{ resource: string }> }) {
  const { resource } = await params;
  return hxRoute(async ({ userId, timezone }) => {
    if (resource !== 'med-plan') return bad('неизвестный раздел', 404);
    const res = NextResponse.json({ plan: await medPlan(userId, timezone, 8) });
    res.headers.set('Cache-Control', 'no-store');
    return res;
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ resource: string }> }) {
  const { resource } = await params;
  return hxRoute(async ({ userId, timezone }) => {
    const b = (await request.json()) as Body;
    if (!b || typeof b !== 'object') return bad('неверный запрос');
    const today = localDate(timezone);

    switch (resource) {
      case 'metrics': {
        const kind = v.oneOf(b.kind, KINDS, 'тип') ?? 'number';
        const options = Array.isArray(b.options) ? b.options.map(o => v.req(o, 40, 'вариант')).slice(0, 10) : null;
        if (kind === 'choice' && (!options || options.length < 2)) throw new HxInputError('варианты: нужно хотя бы два');
        const min = v.num(b.min, 'минимум'), max = v.num(b.max, 'максимум');
        if (min !== null && max !== null && min >= max) throw new HxInputError('минимум должен быть меньше максимума');
        const data = {
          name: v.req(b.name, 60, 'название'),
          unit: v.str(b.unit, 20, 'единица'),
          kind,
          category: v.oneOf(b.category, CATEGORIES, 'раздел') ?? 'other',
          slot: v.oneOf(b.slot, METRIC_SLOTS, 'отметка'),
          min: kind === 'scale' ? (min ?? 1) : kind === 'choice' ? 0 : min,
          max: kind === 'scale' ? (max ?? 5) : kind === 'choice' ? options!.length - 1 : max,
          step: kind === 'number' ? (v.num(b.step, 'шаг', 0.001, 1000) ?? 1) : 1,
          options: kind === 'choice' ? options! : Prisma.JsonNull,
          higherIsBetter: v.bool(b.higherIsBetter),
          archived: v.bool(b.archived) ?? false,
          ...(b.sortOrder !== undefined ? { sortOrder: v.num(b.sortOrder, 'порядок', -1e6, 1e6) ?? 0 } : {}),
        };
        if (b.id) {
          const id = await owned('hxMetric', userId, b.id);
          const cur = await prisma.hxMetric.findUnique({ where: { id } });
          if (cur && cur.kind !== kind && (await prisma.hxEntry.count({ where: { metricId: id } }))) {
            throw new HxInputError('тип нельзя менять, когда уже есть записи — заведи новый показатель');
          }
          return NextResponse.json({ metric: toMetric(await prisma.hxMetric.update({ where: { id }, data })) });
        }
        const last = await prisma.hxMetric.aggregate({ where: { userId }, _max: { sortOrder: true } });
        const key = 'c_' + Math.random().toString(36).slice(2, 10);
        return NextResponse.json({ metric: toMetric(await prisma.hxMetric.create({ data: { ...data, userId, key, sortOrder: (last._max.sortOrder ?? 0) + 10 } })) });
      }

      case 'entries': {
        const m = await metricOf(userId, b.metricId);
        const val = checkValue(m, b);
        if (!val) throw new HxInputError('нечего сохранять: значение пустое');
        const at = v.iso(b.at, 'время') ?? new Date();
        const date = v.ymd(b.date, 'дата') ?? localDate(timezone, at);
        if (date > today) throw new HxInputError('дата в будущем');
        const data = { metricId: m.id, date, at, slot: v.oneOf(b.slot, SLOTS, 'отметка'), ...val, note: v.str(b.note, 1000, 'заметка'), source: 'manual' };
        if (b.id) {
          const id = await owned('hxEntry', userId, b.id);
          return NextResponse.json({ entry: toEntry(await prisma.hxEntry.update({ where: { id }, data })) });
        }
        return NextResponse.json({ entry: toEntry(await prisma.hxEntry.create({ data: { ...data, userId } })) });
      }

      case 'checkin': {
        const date = v.ymd(b.date, 'дата') ?? today;
        if (date > today) throw new HxInputError('дата в будущем');
        const slot = v.oneOf(b.slot, SLOTS, 'отметка');
        if (!slot) throw new HxInputError('отметка: утро или вечер');
        const values = (b.values ?? {}) as Record<string, Body | null>;
        const ids = Object.keys(values);
        const metrics = new Map((await prisma.hxMetric.findMany({ where: { userId, id: { in: ids } } })).map(m => [m.id, toMetric(m)]));
        const at = date === today ? new Date() : new Date(`${date}T${slot === 'morning' ? '08' : '21'}:00:00Z`);
        const creates: Prisma.HxEntryCreateManyInput[] = [];
        for (const id of ids) {
          const m = metrics.get(id);
          if (!m) throw new HxInputError('показатель не найден');
          const val = values[id] ? checkValue(m, values[id]!) : null;
          if (val) creates.push({ userId, metricId: id, date, at, slot, ...val, source: 'manual' });
        }
        const note = v.str(b.note, 1000, 'заметка');
        const [, , checkin] = await prisma.$transaction([
          prisma.hxEntry.deleteMany({ where: { userId, date, slot, metricId: { in: ids } } }),
          prisma.hxEntry.createMany({ data: creates }),
          prisma.hxCheckin.upsert({
            where: { userId_date_slot: { userId, date, slot } },
            create: { userId, date, slot, note },
            update: { note, completedAt: new Date() },
          }),
        ]);
        const entries = await prisma.hxEntry.findMany({ where: { userId, date, slot, metricId: { in: ids } } });
        return NextResponse.json({ checkin: toCheckin(checkin), entries: entries.map(toEntry), cleared: ids });
      }

      case 'meds': {
        const dose = v.num(b.dose, 'доза', 0, 100000);
        const unit = v.str(b.unit, 20, 'единица');
        const schedule = v.schedule(b.schedule);
        const startedAt = v.ymd(b.startedAt, 'начало');
        const endedAt = v.ymd(b.endedAt, 'окончание');
        if (startedAt && endedAt && endedAt < startedAt) throw new HxInputError('окончание раньше начала');
        const data = {
          name: v.req(b.name, 80, 'название'),
          kind: v.oneOf(b.kind, MED_KINDS, 'вид') ?? 'custom',
          form: v.str(b.form, 40, 'форма'),
          route: v.str(b.route, 40, 'способ'),
          dose, unit, schedule,
          remindAt: v.hhmm(b.remindAt, 'напоминание'),
          startedAt, endedAt,
          note: v.str(b.note, 2000, 'заметка'),
          archived: v.bool(b.archived) ?? !!endedAt,
        };
        const changeDate = v.ymd(b.changeFrom, 'с какого дня') ?? today;
        const changeNote = v.str(b.changeNote, 300, 'причина');
        if (b.id) {
          const id = await owned('hxMed', userId, b.id);
          const cur = await prisma.hxMed.findUnique({ where: { id } });
          const med = await prisma.hxMed.update({ where: { id }, data });
          let change = null;
          if (cur && (cur.dose !== dose || (cur.unit ?? null) !== unit || !sameSchedule(cur.schedule, schedule))) {
            change = await prisma.hxMedChange.create({ data: { userId, medId: id, date: changeDate, dose, unit, schedule, note: changeNote } });
          }
          return NextResponse.json({ med: toMed(med), change: change ? toMedChange(change) : null });
        }
        const med = await prisma.hxMed.create({ data: { ...data, userId } });
        const change = await prisma.hxMedChange.create({ data: { userId, medId: med.id, date: startedAt ?? today, dose, unit, schedule, note: changeNote ?? 'начало' } });
        return NextResponse.json({ med: toMed(med), change: toMedChange(change) });
      }

      case 'doses': {
        const medId = await medOf(userId, b.medId);
        if (!medId) throw new HxInputError('выбери препарат');
        const at = v.iso(b.at, 'время приёма') ?? new Date();
        if (at.getTime() > Date.now() + 5 * 60e3) throw new HxInputError('время приёма в будущем');
        const data = {
          medId, at, date: localDate(timezone, at),
          dose: v.num(b.dose, 'доза', 0, 100000), unit: v.str(b.unit, 20, 'единица'),
          site: v.str(b.site, 60, 'место'), skipped: v.bool(b.skipped) ?? false, note: v.str(b.note, 500, 'заметка'),
        };
        if (b.id) {
          const id = await owned('hxDose', userId, b.id);
          return NextResponse.json({ dose: toDose(await prisma.hxDose.update({ where: { id }, data })) });
        }
        return NextResponse.json({ dose: toDose(await prisma.hxDose.create({ data: { ...data, userId } })) });
      }

      case 'side-effects': {
        const at = v.iso(b.at, 'время') ?? new Date();
        const data = {
          medId: await medOf(userId, b.medId), at, date: localDate(timezone, at),
          effect: v.req(b.effect, 120, 'что случилось'), severity: v.num(b.severity, 'сила', 1, 3), note: v.str(b.note, 1000, 'заметка'),
        };
        if (b.id) {
          const id = await owned('hxSideEffect', userId, b.id);
          return NextResponse.json({ sideEffect: toSideEffect(await prisma.hxSideEffect.update({ where: { id }, data })) });
        }
        return NextResponse.json({ sideEffect: toSideEffect(await prisma.hxSideEffect.create({ data: { ...data, userId } })) });
      }

      case 'tasks': {
        const status = v.oneOf(b.status, STATUSES, 'статус') ?? 'todo';
        const data = {
          title: v.req(b.title, 160, 'название'),
          category: v.str(b.category, 40, 'раздел') ?? 'general',
          priority: v.oneOf(b.priority, PRIORITIES, 'важность') ?? 'medium',
          status,
          dueDate: v.ymd(b.dueDate, 'срок'),
          appointmentAt: v.iso(b.appointmentAt, 'запись'),
          doctor: v.str(b.doctor, 120, 'врач'),
          place: v.str(b.place, 160, 'где'),
          result: v.str(b.result, 4000, 'результат'),
          followUp: v.str(b.followUp, 4000, 'что дальше'),
          ...(b.sortOrder !== undefined ? { sortOrder: v.num(b.sortOrder, 'порядок', -1e6, 1e6) ?? 0 } : {}),
        };
        if (b.id) {
          const id = await owned('hxTask', userId, b.id);
          const cur = await prisma.hxTask.findUnique({ where: { id }, select: { status: true, completedAt: true } });
          const completedAt = status === 'done' ? (cur?.status === 'done' ? cur.completedAt : new Date()) : null;
          return NextResponse.json({ task: toTask(await prisma.hxTask.update({ where: { id }, data: { ...data, completedAt } })) });
        }
        const last = await prisma.hxTask.aggregate({ where: { userId }, _max: { sortOrder: true } });
        return NextResponse.json({ task: toTask(await prisma.hxTask.create({
          data: { ...data, userId, completedAt: status === 'done' ? new Date() : null, sortOrder: data.sortOrder ?? (last._max.sortOrder ?? 0) + 10 },
        })) });
      }

      case 'reviews': {
        const day = v.num(b.day, 'день', 1, 1000);
        if (day === null || ![30, 60, 90].includes(day)) throw new HxInputError('обзор: 30, 60 или 90 день');
        const notes = v.str(b.notes, 8000, 'текст') ?? '';
        const review = await prisma.hxReview.upsert({ where: { userId_day: { userId, day } }, create: { userId, day, notes }, update: { notes } });
        return NextResponse.json({ review: toReview(review) });
      }

      case 'settings': {
        const roadmapStart = v.ymd(b.roadmapStart, 'начало плана');
        const s = await prisma.hxSettings.upsert({ where: { userId }, create: { userId, roadmapStart }, update: { roadmapStart } });
        return NextResponse.json({ settings: { roadmapStart: s.roadmapStart, migratedAt: s.migratedAt?.toISOString() ?? null } });
      }

      case 'lab-timing': {
        const lab = await prisma.labResult.findFirst({ where: { id: String(b.labId ?? ''), userId }, select: { id: true } });
        if (!lab) throw new HxInputError('анализ не найден');
        const updated = await prisma.labResult.update({
          where: { id: lab.id },
          data: { timingHours: v.num(b.timingHours, 'часы после укола', 0, 24 * 60), timingNote: v.str(b.timingNote, 200, 'заметка') },
          include: { files: { select: { id: true, name: true, mimeType: true, size: true } } },
        });
        return NextResponse.json({ lab: toLab(updated as unknown as Record<string, unknown>) });
      }

      case 'link': {
        // Подписанная ссылка на 10 минут: файл анализа или отчёт открываются
        // в Safari (на iPhone) без входа в приложение.
        if (b.kind === 'file') {
          const file = await prisma.hxLabFile.findFirst({ where: { id: String(b.id ?? ''), userId }, select: { id: true } });
          if (!file) throw new HxInputError('файл не найден');
          return NextResponse.json({ url: `/api/hx/files?${signParams({ id: file.id, u: userId })}` });
        }
        if (b.kind === 'report') {
          const from = v.ymd(b.from, 'с'), to = v.ymd(b.to, 'по');
          if (!from || !to || from > to) throw new HxInputError('период: выбери даты по порядку');
          const format = v.oneOf(b.format, ['pdf', 'csv'] as const, 'формат') ?? 'pdf';
          const sections = Array.isArray(b.sections) ? b.sections.filter((x): x is string => REPORT_SECTIONS.includes(x as never)) : [];
          if (!sections.length) throw new HxInputError('отметь хотя бы один раздел отчёта');
          return NextResponse.json({ url: `/api/hx/report?${signParams({ u: userId, from, to, format, sections: sections.join(',') })}` });
        }
        throw new HxInputError('неизвестная ссылка');
      }

      default:
        return bad('неизвестный раздел', 404);
    }
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ resource: string }> }) {
  const { resource } = await params;
  return hxRoute(async ({ userId }) => {
    const id = new URL(request.url).searchParams.get('id');
    if (!id) return bad('нет id');
    switch (resource) {
      case 'metrics': {
        const mid = await owned('hxMetric', userId, id);
        if (await prisma.hxEntry.count({ where: { metricId: mid } })) {
          throw new HxInputError('у показателя есть записи — убери его в архив, чтобы история осталась');
        }
        await prisma.hxMetric.delete({ where: { id: mid } });
        break;
      }
      case 'entries': await prisma.hxEntry.delete({ where: { id: await owned('hxEntry', userId, id) } }); break;
      case 'meds': await prisma.hxMed.delete({ where: { id: await owned('hxMed', userId, id) } }); break;
      case 'doses': await prisma.hxDose.delete({ where: { id: await owned('hxDose', userId, id) } }); break;
      case 'side-effects': await prisma.hxSideEffect.delete({ where: { id: await owned('hxSideEffect', userId, id) } }); break;
      case 'tasks': await prisma.hxTask.delete({ where: { id: await owned('hxTask', userId, id) } }); break;
      case 'checkin': {
        // id здесь — «дата:слот»: отметку снимают вместе с её значениями
        const [date, slot] = id.split(':');
        if (!v.ymd(date) || !SLOTS.includes(slot as never)) return bad('неверная отметка');
        await prisma.$transaction([
          prisma.hxEntry.deleteMany({ where: { userId, date, slot } }),
          prisma.hxCheckin.deleteMany({ where: { userId, date, slot } }),
        ]);
        break;
      }
      default: return bad('неизвестный раздел', 404);
    }
    return NextResponse.json({ ok: true });
  });
}
