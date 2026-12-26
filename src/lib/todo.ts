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
};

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
export type TodoState = { topics: TodoTopicDto[]; items: TodoItemDto[] };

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
  const [topics, open, done] = await Promise.all([
    prisma.todoTopic.findMany({ where: { userId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.todoItem.findMany({ where: { userId, done: false }, orderBy: { createdAt: 'asc' } }),
    prisma.todoItem.findMany({ where: { userId, done: true }, orderBy: { doneAt: 'desc' }, take: TODO_LIMITS.doneShown }),
  ]);
  return {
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
