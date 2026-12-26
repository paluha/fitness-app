import Anthropic from '@anthropic-ai/sdk';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { TodoError, addItems, createTopic, deleteItem, deleteTopic, renameTopic, updateItem } from './todo';

// Алиса — помощник в Telegram. Ведёт To-Do (темы и пункты) и Планер
// (события с датой, напоминания, идеи).
//
// Одним ответом модель отдаёт список действий и текст ответа. Ссылки на
// пункты короткие (i3, k2, e5), их сервер переводит в настоящие id: длинные
// id модель путала бы, а короткие ещё и дешевле.

export const ALISA_MODEL = 'claude-opus-5-5';
const TZ = 'America/New_York';

export type PlannerEvent = {
  id: string;
  date: string;
  time: string;
  title: string;
  description: string;
  category: string;
  done: boolean;
  reminder: boolean;
  type: 'event' | 'todo' | 'idea';
  priority?: string;
  reminderOffsets?: string[];
  remindersSent?: string[];
  archived?: boolean;
  programEnd?: unknown;
};

const CATEGORIES = ['health', 'business', 'personal', 'finance', 'fitness', 'travel', 'other'] as const;

const OPS = [
  'add_item', 'complete_item', 'reopen_item', 'edit_item', 'move_item', 'delete_item',
  'add_topic', 'rename_topic', 'delete_topic',
  'add_event', 'edit_event', 'complete_event', 'delete_event', 'add_idea',
] as const;
type OpName = (typeof OPS)[number];

export type AlisaOp = { op: OpName; ref: string; topic: string; title: string; date: string; time: string; category: string };
export type AlisaPlan = { operations: AlisaOp[]; reply: string };

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['operations', 'reply'],
  properties: {
    operations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['op', 'ref', 'topic', 'title', 'date', 'time', 'category'],
        properties: {
          op: { type: 'string', enum: [...OPS] },
          ref: { type: 'string' },
          topic: { type: 'string' },
          title: { type: 'string' },
          date: { type: 'string' },
          time: { type: 'string' },
          category: { type: 'string', enum: ['', ...CATEGORIES] },
        },
      },
    },
    reply: { type: 'string' },
  },
};

const SYSTEM = `Ты — Алиса, личный помощник в Telegram. Пишешь по-русски, коротко и по-человечески, на «ты».

Ты ведёшь два списка пользователя:
1. To-Do — темы, которые он завёл сам (например «Дела», «Здоровье», «Купить», «Хочу»), в темах пункты с галочкой.
2. Планер — события с датой и временем (по ним приходят напоминания) и идеи.

Каждый раз тебе приходит актуальное состояние: темы с пунктами (ссылки k1, i1…), события Планера (e1…), текущая дата и время. Отвечай одним JSON: список действий operations и текст ответа reply.

Действия (поля, которые не нужны, — пустые строки):
- add_item: topic = ссылка темы (k…) или "" если подходящей темы нет; title = текст пункта.
- complete_item / reopen_item / delete_item: ref = i…
- edit_item: ref = i…, title = новый текст.
- move_item: ref = i…, topic = k… (или "" — «Без темы»).
- add_topic: title = название новой темы. Новые темы этого ответа можно сразу использовать в add_item как n1, n2… по порядку создания.
- rename_topic: topic = k…, title = новое название. delete_topic: topic = k… (удаляет и пункты в ней).
- add_event: title, date (ГГГГ-ММ-ДД), time (ЧЧ:ММ или ""), category.
- edit_event: ref = e…, меняемые поля (title / date / time), остальные "".
- complete_event / delete_event: ref = e…
- add_idea: title.

Как решать:
- В одном сообщении может быть несколько дел: «купить молоко, хлеб и яйца» — это три add_item. Каждый пункт — коротко, как его написал бы человек в списке; без «купить» в начале, если он и так в теме «Купить».
- Тему выбирай по смыслу из тех, что есть. Если пользователь сам назвал тему («в здоровье», «в дела») — клади туда. Если ни одна тема не подходит — topic "", пункт попадёт в «Без темы», под ответом появятся кнопки тем; в reply одной фразой скажи, что положила без темы.
- Новые темы создавай только когда тебя прямо попросили («создай тему…», «заведи тему…»).
- Есть дата или время, или «напомни …» — это событие Планера (add_event), а не пункт To-Do. Без времени — time "". «Завтра», «в пятницу», «через неделю» переводи в дату от текущей. Если время уже прошло сегодня и день не назван — значит, завтра.
- «Идея: …» — в тему для идей, если такая есть (например «Идеи» или «Хочу»), иначе add_idea.
- Отметить, удалить, изменить: ищи пункт по смыслу, а не по точному тексту. «Это», «последнее», «его» — то, о чём шла речь в последних сообщениях разговора. Если подходят два разных пункта и неясно какой — ничего не делай и спроси, перечислив варианты. Удаление темы — только по прямой просьбе.
- Вопросы («что купить?», «что по здоровью?», «что на сегодня?», «что на неделе?», «сколько дел?») — без действий, ответ собери из состояния.
- Добавление никогда не переспрашивай: что непонятно — запиши как есть.
- Ничего не выдумывай: в ответе называй только то, что есть в состоянии или что ты сейчас сделала.

Ответ reply:
- Обычный текст без Markdown: звёздочки и подчёркивания Telegram покажет как есть.
- На действия — одна-две строки: что сделала и куда («Добавила в «Купить»: молоко, хлеб, яйца»).
- Списки — построчно с «•», по темам, без лишних слов. Пустую тему так и называй — пусто.
- Не пересказывай правила и не задавай лишних вопросов.`;

const fmtDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ });
const shortDay = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { timeZone: TZ, day: 'numeric', month: 'numeric' });

export type AlisaRefs = {
  items: Map<string, string>;
  topics: Map<string, string>;
  events: Map<string, string>;
};

/** Состояние для модели: темы с пунктами, Планер, дата. И таблица ссылок. */
export async function buildState(userId: string, events: PlannerEvent[]): Promise<{ text: string; refs: AlisaRefs; topicNames: Map<string, string> }> {
  const [topics, open, done] = await Promise.all([
    prisma.todoTopic.findMany({ where: { userId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.todoItem.findMany({ where: { userId, done: false }, orderBy: { createdAt: 'asc' }, take: 400 }),
    prisma.todoItem.findMany({ where: { userId, done: true }, orderBy: { doneAt: 'desc' }, take: 15 }),
  ]);
  const refs: AlisaRefs = { items: new Map(), topics: new Map(), events: new Map() };
  const topicNames = new Map<string, string>();
  const itemRef = new Map<string, string>();
  [...open, ...done].forEach((it, k) => { refs.items.set('i' + (k + 1), it.id); itemRef.set(it.id, 'i' + (k + 1)); });

  const now = new Date();
  const lines: string[] = [];
  const weekday = now.toLocaleDateString('ru-RU', { timeZone: TZ, weekday: 'long' });
  const nowText = now.toLocaleString('ru-RU', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  lines.push(`Сейчас: ${weekday}, ${nowText} (Нью-Йорк). Сегодня ${fmtDay(now)}.`);

  const itemLine = (it: { id: string; title: string; createdAt: Date }) => `  ${itemRef.get(it.id)} ${it.title} (добавлено ${shortDay(it.createdAt.toISOString())})`;
  lines.push('', 'TO-DO, ТЕМЫ:');
  if (topics.length === 0) lines.push('  (тем пока нет)');
  topics.forEach((t, k) => {
    const ref = 'k' + (k + 1);
    refs.topics.set(ref, t.id);
    topicNames.set(t.id, t.name);
    const its = open.filter(i => i.topicId === t.id);
    lines.push(`${ref} «${t.name}»${its.length ? ':' : ': пусто'}`);
    its.forEach(i => lines.push(itemLine(i)));
  });
  const unsorted = open.filter(i => !i.topicId);
  if (unsorted.length) {
    lines.push('Без темы:');
    unsorted.forEach(i => lines.push(itemLine(i)));
  }
  if (done.length) {
    lines.push('Недавно сделано:');
    done.forEach(i => lines.push(`  ${itemRef.get(i.id)} ${i.title} (сделано ${shortDay((i.doneAt ?? i.updatedAt).toISOString())}${i.topicId && topicNames.get(i.topicId) ? ', «' + topicNames.get(i.topicId) + '»' : ''})`));
  }

  // Планер: события от недели назад и дальше; старые несделанные — тоже,
  // о них могут спросить («что я пропустил»).
  const today = fmtDay(now);
  const weekAgo = fmtDay(new Date(now.getTime() - 7 * 864e5));
  let n = 0;
  const evRef = (e: PlannerEvent) => { const r = 'e' + ++n; refs.events.set(r, e.id); return r; };
  const live = events.filter(e => !e.archived && !e.programEnd);
  const dated = live.filter(e => e.type !== 'idea' && e.date && (!e.done || e.date >= weekAgo)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  lines.push('', 'ПЛАНЕР, СОБЫТИЯ:');
  if (dated.length === 0) lines.push('  (нет)');
  dated.slice(-120).forEach(e => lines.push(`  ${evRef(e)} ${e.date}${e.time ? ' ' + e.time : ''} ${e.title}${e.done ? ' (сделано)' : e.date < today ? ' (прошло, не отмечено)' : ''}`));
  const legacy = live.filter(e => e.type !== 'idea' && !e.date && !e.done);
  if (legacy.length) {
    lines.push('ПЛАНЕР, ДЕЛА БЕЗ ДАТЫ (старый список, до To-Do):');
    legacy.slice(0, 60).forEach(e => lines.push(`  ${evRef(e)} ${e.title}`));
  }
  const ideas = live.filter(e => e.type === 'idea' && !e.done);
  if (ideas.length) {
    lines.push('ПЛАНЕР, ИДЕИ:');
    ideas.slice(0, 40).forEach(e => lines.push(`  ${evRef(e)} ${e.title}`));
  }
  return { text: lines.join('\n'), refs, topicNames };
}

export class AlisaModelError extends Error {}

/** Спросить модель. history — прошлые реплики разговора по порядку. */
export async function askAlisa(history: { role: 'user' | 'assistant'; text: string }[], message: string, state: string): Promise<AlisaPlan> {
  const client = new Anthropic();
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const h of history) {
    if (messages.length === 0 && h.role !== 'user') continue;
    messages.push({ role: h.role, content: h.text });
  }
  messages.push({ role: 'user', content: message });
  // Состояние списков — служебным сообщением после реплики: это данные от
  // сервера, а не слова пользователя, и история разговора от него не меняется.
  messages.push({ role: 'system', content: 'Актуальное состояние списков:\n' + state });

  const response = await client.beta.messages.create({
    model: ALISA_MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages,
  });
  if (response.stop_reason === 'refusal') throw new AlisaModelError('refusal');
  if (response.stop_reason === 'max_tokens') throw new AlisaModelError('max_tokens');
  const text = response.content.map(b => (b.type === 'text' ? b.text : '')).join('');
  let plan: AlisaPlan;
  try { plan = JSON.parse(text) as AlisaPlan; } catch { throw new AlisaModelError('bad json'); }
  if (!plan || !Array.isArray(plan.operations) || typeof plan.reply !== 'string') throw new AlisaModelError('bad shape');
  return plan;
}

export type ApplyResult = {
  notes: string[];
  // Пункт, положенный без темы: под ответом — кнопки тем.
  unsorted: { id: string; title: string }[];
  plannerChanged: boolean;
};

/** Выполнить действия. Ошибочная ссылка не роняет остальные действия. */
export async function applyPlan(userId: string, plan: AlisaPlan, refs: AlisaRefs, events: PlannerEvent[]): Promise<ApplyResult> {
  const res: ApplyResult = { notes: [], unsorted: [], plannerChanged: false };
  const newTopics: string[] = [];
  const topicId = (ref: string): string | null | undefined => {
    if (!ref) return null;
    if (/^n\d+$/.test(ref)) return newTopics[Number(ref.slice(1)) - 1];
    return refs.topics.get(ref);
  };
  const eventIdx = (ref: string) => {
    const id = refs.events.get(ref);
    return id ? events.findIndex(e => e.id === id) : -1;
  };

  for (const op of plan.operations.slice(0, 50)) {
    try {
      switch (op.op) {
        case 'add_topic': {
          try {
            const t = await createTopic(userId, op.title);
            newTopics.push(t.id);
          } catch (e) {
            // Такая тема уже есть — берём её, а не падаем.
            const existing = await prisma.todoTopic.findFirst({ where: { userId, name: { equals: op.title.trim(), mode: 'insensitive' } } });
            if (!existing) throw e;
            newTopics.push(existing.id);
          }
          break;
        }
        case 'add_item': {
          const tid = topicId(op.topic);
          if (tid === undefined) { res.notes.push(`не нашла тему для «${op.title}», положила без темы`); }
          const [item] = await addItems(userId, tid ?? null, [op.title], 'telegram');
          if (item && !item.topicId) res.unsorted.push({ id: item.id, title: item.title });
          break;
        }
        case 'complete_item':
        case 'reopen_item':
        case 'edit_item':
        case 'move_item':
        case 'delete_item': {
          const id = refs.items.get(op.ref);
          if (!id) { res.notes.push(`не нашла пункт ${op.ref}`); break; }
          if (op.op === 'delete_item') await deleteItem(userId, id);
          else if (op.op === 'edit_item') await updateItem(userId, id, { title: op.title });
          else if (op.op === 'move_item') {
            const tid = topicId(op.topic);
            if (tid === undefined) { res.notes.push('не нашла тему'); break; }
            await updateItem(userId, id, { topicId: tid });
          } else await updateItem(userId, id, { done: op.op === 'complete_item' });
          break;
        }
        case 'rename_topic':
        case 'delete_topic': {
          const tid = topicId(op.topic);
          if (!tid) { res.notes.push('не нашла тему'); break; }
          if (op.op === 'rename_topic') await renameTopic(userId, tid, op.title);
          else await deleteTopic(userId, tid);
          break;
        }
        case 'add_event':
        case 'add_idea': {
          const type = op.op === 'add_event' ? 'event' : 'idea';
          const date = type === 'event' && /^\d{4}-\d{2}-\d{2}$/.test(op.date) ? op.date : '';
          const time = date && /^\d{2}:\d{2}$/.test(op.time) ? op.time : '';
          const title = op.title.replace(/\s+/g, ' ').trim().slice(0, 300);
          if (!title) break;
          // Событие без даты — это обычное дело: ему место в To-Do.
          if (type === 'event' && !date) {
            const [item] = await addItems(userId, null, [title], 'telegram');
            if (item) res.unsorted.push({ id: item.id, title: item.title });
            break;
          }
          events.push({
            id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            date, time, title, description: '',
            category: (CATEGORIES as readonly string[]).includes(op.category) ? op.category : 'other',
            done: false,
            reminder: type === 'event',
            type,
            priority: 'medium',
            reminderOffsets: date && time ? ['1h'] : [],
          });
          res.plannerChanged = true;
          break;
        }
        case 'edit_event':
        case 'complete_event':
        case 'delete_event': {
          const i = eventIdx(op.ref);
          if (i < 0) { res.notes.push(`не нашла событие ${op.ref}`); break; }
          if (op.op === 'delete_event') events.splice(i, 1);
          else if (op.op === 'complete_event') events[i].done = true;
          else {
            const e = events[i];
            if (op.title.trim()) e.title = op.title.trim().slice(0, 300);
            if (/^\d{4}-\d{2}-\d{2}$/.test(op.date)) e.date = op.date;
            if (/^\d{2}:\d{2}$/.test(op.time)) e.time = op.time;
            // Перенесли — напоминание должно прийти снова, по новому времени.
            if (op.date || op.time) {
              e.remindersSent = [];
              if (e.date && e.time && !(e.reminderOffsets?.length)) e.reminderOffsets = ['1h'];
            }
          }
          res.plannerChanged = true;
          break;
        }
      }
    } catch (error) {
      if (error instanceof TodoError) res.notes.push(error.message);
      else throw error;
    }
  }
  return res;
}

export async function readPlanner(userId: string): Promise<PlannerEvent[]> {
  const data = await prisma.fitnessData.findUnique({ where: { userId }, select: { plannerEvents: true } });
  return (data?.plannerEvents as unknown as PlannerEvent[]) || [];
}

export async function savePlanner(userId: string, events: PlannerEvent[]) {
  await prisma.fitnessData.update({
    where: { userId },
    data: { plannerEvents: events as unknown as Prisma.InputJsonValue, updatedAt: new Date() },
  });
}

/** Тот же To-Do текстом — для /todo, без модели. */
export async function todoText(userId: string): Promise<string> {
  const [topics, open] = await Promise.all([
    prisma.todoTopic.findMany({ where: { userId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.todoItem.findMany({ where: { userId, done: false }, orderBy: { createdAt: 'asc' } }),
  ]);
  if (topics.length === 0 && open.length === 0) return 'To-Do пока пуст. Заведи темы в приложении или напиши мне «создай тему Купить».';
  const parts: string[] = [];
  const unsorted = open.filter(i => !i.topicId);
  if (unsorted.length) parts.push(['Без темы:', ...unsorted.map(i => '• ' + i.title)].join('\n'));
  for (const t of topics) {
    const its = open.filter(i => i.topicId === t.id);
    parts.push([`${t.name}:`, ...(its.length ? its.map(i => '• ' + i.title) : ['пусто'])].join('\n'));
  }
  return parts.join('\n\n');
}
