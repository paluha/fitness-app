import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { Prisma } from '@prisma/client';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { HX_PRESETS } from './presets';
import type { HxSchedule } from './types';

/**
 * Серверная часть раздела «Здоровье».
 *
 * Приватность: каждый запрос берёт userId ТОЛЬКО из сессии, а все выборки
 * идут с where: { userId }. Идентификатор чужого пользователя в запросе
 * не принимается нигде — поэтому ни тренер, ни другой клиент не могут
 * прочитать эти данные даже по прямой ссылке. Тренерские роуты таблицы
 * Hx* не читают (проверяется тестом стенда).
 */

export type HxUser = { userId: string; timezone: string };

export async function hxUser(): Promise<HxUser | NextResponse> {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  return { userId, timezone: u?.timezone || 'America/New_York' };
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** День по часам человека, а не сервера. */
export function localDate(tz: string, d: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

// ── Проверка ввода ───────────────────────────────────────────────────────
// Неверное значение не «чинится» молча: поле либо проходит, либо запрос
// отклоняется с понятной ошибкой. undefined — «не передано», null — «стереть».

export class HxInputError extends Error {}

export const v = {
  str(x: unknown, max = 200, field = 'текст'): string | null {
    if (x === undefined || x === null || x === '') return null;
    if (typeof x !== 'string') throw new HxInputError(`${field}: ожидается текст`);
    const t = x.trim();
    if (t.length > max) throw new HxInputError(`${field}: не длиннее ${max} символов`);
    return t || null;
  },
  req(x: unknown, max = 200, field = 'текст'): string {
    const t = v.str(x, max, field);
    if (!t) throw new HxInputError(`${field}: обязательное поле`);
    return t;
  },
  num(x: unknown, field = 'число', min = -1e9, max = 1e9): number | null {
    if (x === undefined || x === null || x === '') return null;
    const n = typeof x === 'number' ? x : Number(String(x).replace(',', '.'));
    if (!Number.isFinite(n)) throw new HxInputError(`${field}: ожидается число`);
    if (n < min || n > max) throw new HxInputError(`${field}: от ${min} до ${max}`);
    return n;
  },
  ymd(x: unknown, field = 'дата'): string | null {
    if (x === undefined || x === null || x === '') return null;
    if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) throw new HxInputError(`${field}: формат ГГГГ-ММ-ДД`);
    const d = new Date(`${x}T12:00:00Z`);
    if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== x) throw new HxInputError(`${field}: такой даты нет`);
    return x;
  },
  hhmm(x: unknown, field = 'время'): string | null {
    if (x === undefined || x === null || x === '') return null;
    if (typeof x !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(x)) throw new HxInputError(`${field}: формат ЧЧ:ММ`);
    return x;
  },
  iso(x: unknown, field = 'момент'): Date | null {
    if (x === undefined || x === null || x === '') return null;
    const d = new Date(String(x));
    if (isNaN(d.getTime())) throw new HxInputError(`${field}: неверная дата и время`);
    return d;
  },
  oneOf<T extends string>(x: unknown, list: readonly T[], field = 'значение'): T | null {
    if (x === undefined || x === null || x === '') return null;
    if (!list.includes(x as T)) throw new HxInputError(`${field}: одно из ${list.join(', ')}`);
    return x as T;
  },
  bool(x: unknown): boolean | null {
    if (x === undefined || x === null) return null;
    return x === true || x === 'true' || x === 1;
  },
  schedule(x: unknown): HxSchedule {
    const s = (x ?? { type: 'daily' }) as Record<string, unknown>;
    switch (s.type) {
      case 'daily': return { type: 'daily' };
      case 'asNeeded': return { type: 'asNeeded' };
      case 'weekly': {
        const days = Array.isArray(s.days) ? [...new Set(s.days.map(Number))].filter(d => d >= 1 && d <= 7).sort() : [];
        if (!days.length) throw new HxInputError('схема: выбери хотя бы один день недели');
        return { type: 'weekly', days };
      }
      case 'interval': {
        const n = Number(s.everyDays);
        if (!Number.isInteger(n) || n < 1 || n > 365) throw new HxInputError('схема: раз в 1–365 дней');
        return { type: 'interval', everyDays: n };
      }
      default: throw new HxInputError('схема: неизвестный тип');
    }
  },
};

/** Обёртка роута: ошибки ввода — 400 с текстом, остальное — 500 в журнал. */
export async function hxRoute(fn: (u: HxUser) => Promise<NextResponse>): Promise<NextResponse> {
  const u = await hxUser();
  if (u instanceof NextResponse) return u;
  try {
    return await fn(u);
  } catch (e) {
    if (e instanceof HxInputError) return bad(e.message);
    if (e instanceof SyntaxError) return bad('неверный запрос');
    console.error('[hx]', e);
    return bad('Не удалось сохранить. Попробуй ещё раз.', 500);
  }
}

// ── Первое открытие: встроенные показатели и перенос старого раздела ─────

export async function ensureHxSetup(userId: string, tz: string) {
  const settings = await prisma.hxSettings.upsert({ where: { userId }, create: { userId }, update: {} });
  if (!settings.presetsAt) {
    const have = new Set((await prisma.hxMetric.findMany({ where: { userId }, select: { key: true } })).map(m => m.key));
    const rows = HX_PRESETS.filter(p => !have.has(p.key)).map((p, i) => ({
      userId, key: p.key, name: p.name, kind: p.kind, category: p.category,
      unit: p.unit ?? null, min: p.min ?? null, max: p.max ?? null, step: p.step ?? null,
      options: p.options ?? Prisma.JsonNull, slot: p.slot, higherIsBetter: p.higherIsBetter ?? null,
      sortOrder: i * 10, builtIn: true,
    }));
    if (rows.length) await prisma.hxMetric.createMany({ data: rows, skipDuplicates: true });
    await prisma.hxSettings.update({ where: { userId }, data: { presetsAt: new Date() } });
  }
  if (!settings.migratedAt) {
    // Занимаем перенос одной строкой: два одновременных первых открытия
    // (телефон и компьютер) не должны переносить старые записи дважды.
    const claimed = await prisma.hxSettings.updateMany({ where: { userId, migratedAt: null }, data: { migratedAt: new Date() } });
    if (claimed.count === 1) {
      try {
        await migrateLegacy(userId, tz);
      } catch (e) {
        // Не вышло — снимаем отметку, при следующем открытии перенос повторится
        // (он пропускает уже перенесённое по старым id).
        await prisma.hxSettings.update({ where: { userId }, data: { migratedAt: null } });
        throw e;
      }
    }
  }
}

type LegacyVital = { id?: string; at?: string; systolic?: number; diastolic?: number; pulse?: number; spo2?: number; fatPct?: number; symptom?: string; customName?: string; customValue?: number; customUnit?: string; tags?: string[]; note?: string };
type LegacyField = { id: string; name: string; kind: 'scale' | 'number' | 'yesno'; unit?: string; labels?: string[]; archived?: boolean };
type LegacyCheckin = { id: string; date: string; values: Record<string, number | string>; note?: string };
type LegacyCourse = { id: string; name: string; dose?: string; form?: string; schedule?: string; days?: number[]; remindAt?: string; startedAt?: string; endedAt?: string; note?: string };
type LegacyLog = { id: string; courseId: string; at: string; dose?: string; note?: string };

/** Вид препарата по названию: от него зависят подсказки (место укола, время после укола). */
export function medKindOf(name: string): 'testosterone' | 'hcg' | 'tadalafil' | 'b12' | 'custom' {
  const n = name.toLowerCase();
  if (/тестостерон|testosterone|энантат|ципионат|cypionate|enanthate|сустанон|trt/.test(n)) return 'testosterone';
  if (/хгч|hcg|прегнил|pregnyl|гонадотроп/.test(n)) return 'hcg';
  if (/тадалафил|tadalafil|сиалис|cialis/.test(n)) return 'tadalafil';
  if (/b12|б12|в12|цианокобаламин|cyanocobalamin|метилкобаламин/.test(n)) return 'b12';
  return 'custom';
}

/** «250 мг» → 250 и «мг». Не разобралось — число пустое, текст уходит в заметку. */
export function splitDose(text?: string): { dose: number | null; unit: string | null } {
  const m = (text ?? '').match(/(\d+(?:[.,]\d+)?)\s*([a-zа-яё%µμ/]+)?/i);
  if (!m) return { dose: null, unit: null };
  return { dose: Number(m[1].replace(',', '.')), unit: m[2] ?? null };
}

/**
 * Перенос из старого раздела «Здоровье» (JSON в FitnessData).
 *
 * Только копирование: старые записи остаются на месте как резерв. Каждая
 * перенесённая строка помнит свой старый id, поэтому повторный запуск
 * ничего не задваивает.
 */
export async function migrateLegacy(userId: string, tz: string) {
  const fd = await prisma.fitnessData.findUnique({
    where: { userId },
    select: { vitals: true, checkinFields: true, checkinEntries: true, medCourses: true, medLogs: true },
  });
  if (!fd) return;
  const metrics = await prisma.hxMetric.findMany({ where: { userId } });
  const byKey = new Map(metrics.map(m => [m.key, m]));
  const metricFor = async (key: string, def: { name: string; kind: string; category: string; unit?: string | null; options?: string[]; slot?: string | null; min?: number; max?: number }) => {
    const have = byKey.get(key);
    if (have) return have;
    const m = await prisma.hxMetric.create({
      data: {
        userId, key, name: def.name, kind: def.kind, category: def.category, unit: def.unit ?? null,
        options: def.options ?? Prisma.JsonNull, slot: def.slot ?? null, min: def.min ?? null, max: def.max ?? null,
        sortOrder: 1000 + byKey.size,
      },
    });
    byKey.set(key, m);
    return m;
  };
  const legacyOf = (note: string | null) => (note ?? '').match(/\[legacy:([^\]]+)\]/)?.[1];
  const done = new Set((await prisma.hxEntry.findMany({ where: { userId, source: 'import' }, select: { note: true } })).map(e => legacyOf(e.note)).filter(Boolean));
  const fxDone = new Set((await prisma.hxSideEffect.findMany({ where: { userId, note: { contains: '[legacy:' } }, select: { note: true } })).map(e => legacyOf(e.note)).filter(Boolean));
  const entries: Prisma.HxEntryCreateManyInput[] = [];
  const mark = (id: string | undefined, note?: string | null) => [note, id ? `[legacy:${id}]` : ''].filter(Boolean).join(' ') || null;

  for (const raw of (Array.isArray(fd.vitals) ? fd.vitals : []) as LegacyVital[]) {
    if (!raw?.at) continue;
    const entryDone = !!raw.id && done.has(raw.id);
    const at = new Date(raw.at);
    if (isNaN(at.getTime())) continue;
    const date = localDate(tz, at);
    const note = mark(raw.id, [raw.tags?.join(', '), raw.note].filter(Boolean).join(' · '));
    const base = { userId, date, at, source: 'import', note };
    if (entryDone) {
      // давление, пульс и прочее уже перенесены прошлым запуском
    } else if (raw.systolic && raw.diastolic) {
      entries.push({ ...base, metricId: (await metricFor('bp', { name: 'Давление', kind: 'bp', category: 'cardio' })).id, value: raw.systolic, value2: raw.diastolic, value3: raw.pulse ?? null });
    } else if (raw.pulse) {
      // «в покое» — это пульс покоя из старой формы «Показатель»
      const rest = raw.tags?.includes('в покое');
      entries.push({ ...base, metricId: (await metricFor(rest ? 'resting_hr' : 'pulse', { name: rest ? 'Пульс покоя' : 'Пульс', kind: 'number', category: 'cardio', unit: 'уд/мин' })).id, value: raw.pulse });
    }
    if (!entryDone && raw.spo2) entries.push({ ...base, metricId: (await metricFor('spo2', { name: 'SpO₂', kind: 'number', category: 'cardio', unit: '%' })).id, value: raw.spo2 });
    if (!entryDone && raw.fatPct) entries.push({ ...base, metricId: (await metricFor('fat_pct', { name: 'Жир', kind: 'number', category: 'body', unit: '%' })).id, value: raw.fatPct });
    if (!entryDone && raw.customName && raw.customValue !== undefined && raw.customValue !== null) {
      // Старая запись «Сон» — те же часы сна, что и в новой отметке
      const key = raw.customName === 'Сон' ? 'sleep_hours' : 'legacy_' + raw.customName.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '_').slice(0, 40);
      entries.push({ ...base, metricId: (await metricFor(key, { name: raw.customName, kind: 'number', category: 'other', unit: raw.customUnit })).id, value: raw.customValue });
    }
    if (raw.symptom && !(raw.id && fxDone.has(raw.id))) {
      await prisma.hxSideEffect.create({ data: { userId, at, date, effect: raw.symptom, note: mark(raw.id, raw.note) } });
    }
  }

  const fields = (Array.isArray(fd.checkinFields) ? fd.checkinFields : []) as LegacyField[];
  const fieldMetric = new Map<string, string>();
  for (const f of fields) {
    if (!f?.id || !f.name) continue;
    const scale = f.kind === 'scale';
    const m = await metricFor('c_' + f.id, {
      name: f.name,
      kind: scale ? 'choice' : f.kind,
      category: 'wellbeing',
      unit: f.unit,
      options: scale ? (f.labels?.length ? f.labels : ['нет', 'слегка', 'заметно', 'сильно']) : undefined,
      min: scale ? 0 : undefined,
      max: scale ? 3 : undefined,
      slot: f.archived ? null : 'evening',
    });
    if (f.archived && !m.archived) await prisma.hxMetric.update({ where: { id: m.id }, data: { archived: true } });
    fieldMetric.set(f.id, m.id);
  }
  for (const c of (Array.isArray(fd.checkinEntries) ? fd.checkinEntries : []) as LegacyCheckin[]) {
    if (!c?.date || done.has(c.id)) continue;
    for (const [fid, val] of Object.entries(c.values ?? {})) {
      const metricId = fieldMetric.get(fid);
      if (!metricId || val === '' || val === null || val === undefined) continue;
      const n = typeof val === 'number' ? val : Number(val);
      entries.push({
        userId, metricId, date: c.date, at: new Date(`${c.date}T20:00:00Z`), slot: 'evening', source: 'import',
        value: Number.isFinite(n) ? n : null, text: Number.isFinite(n) ? null : String(val), note: mark(c.id, c.note),
      });
    }
  }
  if (entries.length) await prisma.hxEntry.createMany({ data: entries });

  const courses = (Array.isArray(fd.medCourses) ? fd.medCourses : []) as LegacyCourse[];
  const known = new Map((await prisma.hxMed.findMany({ where: { userId, legacyId: { not: null } }, select: { id: true, legacyId: true } })).map(m => [m.legacyId!, m.id]));
  for (const c of courses) {
    if (!c?.id || !c.name || known.has(c.id)) continue;
    const { dose, unit } = splitDose(c.dose);
    const schedule: HxSchedule = c.days?.length ? { type: 'weekly', days: c.days } : { type: 'daily' };
    const note = [c.dose && dose === null ? `Доза: ${c.dose}` : '', c.schedule ? `Схема: ${c.schedule}` : '', c.note].filter(Boolean).join('\n') || null;
    const med = await prisma.hxMed.create({
      data: {
        userId, name: c.name, kind: medKindOf(c.name), form: c.form || null, dose, unit, schedule,
        remindAt: c.remindAt || null, startedAt: c.startedAt || null, endedAt: c.endedAt || null,
        note, archived: !!c.endedAt, legacyId: c.id,
      },
    });
    await prisma.hxMedChange.create({ data: { userId, medId: med.id, date: c.startedAt || localDate(tz), dose, unit, schedule, note: 'начало' } });
    known.set(c.id, med.id);
  }
  const logged = new Set((await prisma.hxDose.findMany({ where: { userId, legacyId: { not: null } }, select: { legacyId: true } })).map(d => d.legacyId));
  const doses: Prisma.HxDoseCreateManyInput[] = [];
  for (const l of (Array.isArray(fd.medLogs) ? fd.medLogs : []) as LegacyLog[]) {
    const medId = known.get(l?.courseId);
    if (!medId || logged.has(l.id)) continue;
    const at = new Date(l.at);
    if (isNaN(at.getTime())) continue;
    const { dose, unit } = splitDose(l.dose);
    doses.push({ userId, medId, at, date: localDate(tz, at), dose, unit, note: l.note || null, legacyId: l.id });
  }
  if (doses.length) await prisma.hxDose.createMany({ data: doses });
}
