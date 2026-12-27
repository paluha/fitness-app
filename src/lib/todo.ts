import { prisma } from './prisma';

// To-Do: темы и пункты. Общее для приложения (/api/todo) и Алисы в Telegram,
// чтобы правила — длины, лимиты, чья запись — были одни.

export const TODO_LIMITS = {
  topicName: 40,
  title: 300,
  topics: 30,
  openItems: 1000,
  // Сделанные храним, но в список отдаём только последние: остальные
  // никому не нужны и раздували бы ответ.
  doneShown: 200,
  habitName: 40,
  habits: 60,
  // Отметки в ответе — за этот срок (календарь листается на год назад);
  // «последний раз» и «всего» по занятию считаются по всем.
  marksDays: 400,
};

export type TodoHabitDto = { id: string; name: string; color: number; lastDay: string | null; total: number };
export type TodoMarkDto = { habitId: string; day: string };

/** Сколько цветов у точек календаря (сами цвета — на экране). */
export const HABIT_COLORS = 8;

export type TodoTopicDto = { id: string; name: string; order: number };
export type TodoItemDto = {
  id: string;
  topicId: string | null;
  title: string;
  done: boolean;
  doneAt: string | null;
  createdAt: string;
  source: string;
};
export type TodoState = { topics: TodoTopicDto[]; items: TodoItemDto[]; habits: TodoHabitDto[]; marks: TodoMarkDto[] };

export class TodoError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Убрать лишние пробелы и обрезать; пустое — ошибка. */
function clean(text: unknown, max: number, what: string): string {
  const s = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (!s) throw new TodoError(`${what}: пусто`);
  return s.slice(0, max);
}

export async function todoState(userId: string): Promise<TodoState> {
  const since = utcDay(Date.now() - TODO_LIMITS.marksDays * 864e5);
  const [topics, open, done, habits, marks, stats] = await Promise.all([
    prisma.todoTopic.findMany({ where: { userId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.todoItem.findMany({ where: { userId, done: false }, orderBy: { createdAt: 'asc' } }),
    prisma.todoItem.findMany({ where: { userId, done: true }, orderBy: { doneAt: 'desc' }, take: TODO_LIMITS.doneShown }),
    prisma.todoHabit.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
    prisma.todoMark.findMany({ where: { userId, day: { gte: since } }, orderBy: { day: 'asc' }, select: { habitId: true, day: true } }),
    prisma.todoMark.groupBy({ by: ['habitId'], where: { userId }, _max: { day: true }, _count: { _all: true } }),
  ]);
  const stat = new Map(stats.map(s => [s.habitId, s]));
  return {
    habits: habits.map(h => ({
      id: h.id, name: h.name, color: h.color,
      lastDay: stat.get(h.id)?._max.day ?? null,
      total: stat.get(h.id)?._count._all ?? 0,
    })),
    marks,
    topics: topics.map(t => ({ id: t.id, name: t.name, order: t.order })),
    items: [...open, ...done].map(i => ({
      id: i.id,
      topicId: i.topicId,
      title: i.title,
      done: i.done,
      doneAt: i.doneAt ? i.doneAt.toISOString() : null,
      createdAt: i.createdAt.toISOString(),
      source: i.source,
    })),
  };
}

async function ownTopic(userId: string, topicId: string | null | undefined): Promise<string | null> {
  if (!topicId) return null;
  const t = await prisma.todoTopic.findFirst({ where: { id: topicId, userId }, select: { id: true } });
  if (!t) throw new TodoError('тема не найдена', 404);
  return t.id;
}

async function ownItem(userId: string, id: unknown) {
  const item = typeof id === 'string' ? await prisma.todoItem.findFirst({ where: { id, userId } }) : null;
  if (!item) throw new TodoError('пункт не найден', 404);
  return item;
}

export async function createTopic(userId: string, rawName: unknown) {
  const name = clean(rawName, TODO_LIMITS.topicName, 'название темы');
  const existing = await prisma.todoTopic.findMany({ where: { userId }, select: { name: true, order: true } });
  if (existing.length >= TODO_LIMITS.topics) throw new TodoError('слишком много тем');
  // Та же тема второй раз не нужна: «Купить» и «купить» — одно и то же.
  if (existing.some(t => t.name.toLowerCase() === name.toLowerCase())) throw new TodoError('такая тема уже есть', 409);
  const order = existing.reduce((m, t) => Math.max(m, t.order), -1) + 1;
  return prisma.todoTopic.create({ data: { userId, name, order } });
}

export async function renameTopic(userId: string, id: unknown, rawName: unknown) {
  const topicId = await ownTopic(userId, typeof id === 'string' ? id : null);
  if (!topicId) throw new TodoError('тема не найдена', 404);
  const name = clean(rawName, TODO_LIMITS.topicName, 'название темы');
  return prisma.todoTopic.update({ where: { id: topicId }, data: { name } });
}

/** Сдвинуть тему выше или ниже соседней. */
export async function moveTopic(userId: string, id: unknown, dir: unknown) {
  const topics = await prisma.todoTopic.findMany({ where: { userId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
  const i = topics.findIndex(t => t.id === id);
  if (i < 0) throw new TodoError('тема не найдена', 404);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (j < 0 || j >= topics.length) return;
  const list = [...topics];
  [list[i], list[j]] = [list[j], list[i]];
  await prisma.$transaction(list.map((t, k) => prisma.todoTopic.update({ where: { id: t.id }, data: { order: k } })));
}

/** Тема удаляется вместе со своими пунктами. */
export async function deleteTopic(userId: string, id: unknown) {
  const topicId = await ownTopic(userId, typeof id === 'string' ? id : null);
  if (!topicId) throw new TodoError('тема не найдена', 404);
  await prisma.todoTopic.delete({ where: { id: topicId } });
}

export async function addItems(userId: string, topicId: string | null, rawTitles: unknown[], source = 'app') {
  const tid = await ownTopic(userId, topicId);
  const titles = rawTitles.map(t => clean(t, TODO_LIMITS.title, 'текст пункта'));
  if (titles.length === 0) return [];
  const open = await prisma.todoItem.count({ where: { userId, done: false } });
  if (open + titles.length > TODO_LIMITS.openItems) throw new TodoError('слишком много открытых пунктов');
  // Время создания — по порядку: пункты в теме идут так, как их вписали.
  const base = Date.now();
  return prisma.$transaction(titles.map((title, k) =>
    prisma.todoItem.create({ data: { userId, topicId: tid, title, source, createdAt: new Date(base + k) } }),
  ));
}

export async function updateItem(userId: string, id: unknown, patch: { title?: unknown; done?: unknown; topicId?: unknown }) {
  const item = await ownItem(userId, id);
  const data: { title?: string; done?: boolean; doneAt?: Date | null; topicId?: string | null } = {};
  if (patch.title !== undefined) data.title = clean(patch.title, TODO_LIMITS.title, 'текст пункта');
  if (patch.done !== undefined) {
    data.done = patch.done === true;
    data.doneAt = data.done ? (item.done ? item.doneAt : new Date()) : null;
  }
  if (patch.topicId !== undefined) data.topicId = await ownTopic(userId, typeof patch.topicId === 'string' ? patch.topicId : null);
  return prisma.todoItem.update({ where: { id: item.id }, data });
}

export async function deleteItem(userId: string, id: unknown) {
  const item = await ownItem(userId, id);
  await prisma.todoItem.delete({ where: { id: item.id } });
  return item;
}

/** Убрать сделанные из темы (null — из «Без темы»). */
export async function clearDone(userId: string, topicId: unknown) {
  const tid = await ownTopic(userId, typeof topicId === 'string' ? topicId : null);
  await prisma.todoItem.deleteMany({ where: { userId, topicId: tid, done: true } });
}

// ── Отметки: «что делал в какой день» ─────────────────────────────────

/** ГГГГ-ММ-ДД по UTC — для границ, где час-другой роли не играет. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Настоящий день вида ГГГГ-ММ-ДД, не из будущего. День берём с телефона
 *  человека, поэтому «будущее» считаем с запасом на самый восточный пояс. */
function cleanDay(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  // «2026-13-01» Date не разберёт вовсе, «2026-02-30» превратит в 2 марта.
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + 'T00:00:00Z') : NaN;
  if (!Number.isFinite(ms) || utcDay(ms) !== s) throw new TodoError('день: нужен ГГГГ-ММ-ДД');
  if (s > utcDay(Date.now() + 14 * 3600e3)) throw new TodoError('этот день ещё не наступил');
  if (s < '2000-01-01') throw new TodoError('слишком давний день');
  return s;
}

async function ownHabit(userId: string, id: unknown) {
  const h = typeof id === 'string' ? await prisma.todoHabit.findFirst({ where: { id, userId } }) : null;
  if (!h) throw new TodoError('занятие не найдено', 404);
  return h;
}

export async function createHabit(userId: string, rawName: unknown) {
  const name = clean(rawName, TODO_LIMITS.habitName, 'название');
  const existing = await prisma.todoHabit.findMany({ where: { userId }, select: { name: true, color: true } });
  if (existing.length >= TODO_LIMITS.habits) throw new TodoError('слишком много занятий');
  if (existing.some(h => sameName(h.name, name))) throw new TodoError('такое уже есть', 409);
  // Цвет — первый свободный, чтобы точки разных занятий не путались.
  const used = new Set(existing.map(h => h.color));
  let color = 0;
  while (used.has(color) && color < HABIT_COLORS) color++;
  if (color >= HABIT_COLORS) color = existing.length % HABIT_COLORS;
  return prisma.todoHabit.create({ data: { userId, name, color } });
}

// Регистр сравниваем здесь, а не в базе: «БАНЯ» = «баня» в базе зависит от
// её настроек языка (на копии для проверок кириллица так не совпадала).
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Занятие с таким названием (без учёта регистра) или новое. */
export async function findOrCreateHabit(userId: string, rawName: unknown) {
  const name = clean(rawName, TODO_LIMITS.habitName, 'название');
  const all = await prisma.todoHabit.findMany({ where: { userId } });
  return all.find(h => sameName(h.name, name)) ?? createHabit(userId, name);
}

export async function renameHabit(userId: string, id: unknown, rawName: unknown) {
  const h = await ownHabit(userId, id);
  const name = clean(rawName, TODO_LIMITS.habitName, 'название');
  const others = await prisma.todoHabit.findMany({ where: { userId, id: { not: h.id } }, select: { name: true } });
  if (others.some(o => sameName(o.name, name))) throw new TodoError('такое уже есть', 409);
  return prisma.todoHabit.update({ where: { id: h.id }, data: { name } });
}

/** Занятие удаляется вместе со всеми своими отметками. */
export async function deleteHabit(userId: string, id: unknown) {
  const h = await ownHabit(userId, id);
  await prisma.todoHabit.delete({ where: { id: h.id } });
}

/** Поставить или снять отметку. Повтор того же — без ошибки. */
export async function setMark(userId: string, habitId: unknown, rawDay: unknown, on: boolean, source = 'app') {
  const h = await ownHabit(userId, habitId);
  const day = cleanDay(rawDay);
  if (on) {
    await prisma.todoMark.upsert({
      where: { habitId_day: { habitId: h.id, day } },
      create: { userId, habitId: h.id, day, source },
      update: {},
    });
  } else {
    await prisma.todoMark.deleteMany({ where: { userId, habitId: h.id, day } });
  }
  return { habit: h, day };
}

/** Отметить день по названию занятия: найдёт заведённое или заведёт новое.
 *  День проверяется до создания — неверная дата не оставит пустое занятие. */
export async function markByName(userId: string, rawName: unknown, rawDay: unknown, source = 'app') {
  cleanDay(rawDay);
  const h = await findOrCreateHabit(userId, rawName);
  return setMark(userId, h.id, rawDay, true, source);
}
