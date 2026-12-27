import { NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { isBillingError } from '@/lib/ai-errors';
import { AlisaModelError, applyPlan, askAlisa, buildState, readPlanner, savePlanner, todoText } from '@/lib/alisa';
import { updateItem } from '@/lib/todo';

// Алиса — бот в Telegram для одного владельца (TELEGRAM_PLANNER_CHAT_ID).
// Понимает свободный текст: раскладывает пункты по темам To-Do, ставит
// события в Планер, отмечает, переносит, отвечает на вопросы о списках.

// Модель думает несколько секунд; Telegram ждёт ответа на вебхук дольше.
export const maxDuration = 60;

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN_PLANNER;
const ALLOWED_CHAT_ID = process.env.TELEGRAM_PLANNER_CHAT_ID;
// Адрес Telegram можно подменить только для проверки на локальном стенде.
const TG = `${process.env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${BOT_TOKEN}`;
const OWNER_EMAIL = 'paveloshmanski@gmail.com';

// Сколько прошлых реплик помнить и как давно: «а ещё яйца» через час
// ещё относится к покупкам, через сутки — уже нет.
const HISTORY_TURNS = 12;
const HISTORY_HOURS = 6;

type InlineKeyboard = { text: string; callback_data: string }[][];

async function tg(method: string, payload: Record<string, unknown>) {
  try {
    const r = await fetch(`${TG}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!r.ok) console.error(`[telegram] ${method} ${r.status}`, (await r.text()).slice(0, 300));
    return r.ok;
  } catch (error) {
    console.error(`[telegram] ${method} failed`, error);
    return false;
  }
}

// Текст ответа — обычный, без Markdown: в названиях пунктов бывают «_» и
// «*», и с разметкой Telegram отказывался отправлять такое сообщение.
const send = (chatId: number | string, text: string, keyboard?: InlineKeyboard) =>
  tg('sendMessage', { chat_id: chatId, text: text.slice(0, 4000), ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}) });

const START_TEXT = [
  'Привет! Я Алиса. Пиши как обычно — я разберусь:',
  '',
  '• «купить молоко, хлеб и яйца» — в To-Do, в тему «Купить»',
  '• «в здоровье: записаться к кардиологу» — в нужную тему',
  '• «завтра в 14:00 стоматолог» — в Планер, напомню за час',
  '• «готово молоко», «удали хлеб», «перенеси стоматолога на пятницу»',
  '• «что купить?», «что на неделе?» — расскажу',
  '• «создай тему Подарки» — новая тема',
  '• «сегодня катался на велике» — отмечу в календаре To-Do',
  '• «когда я последний раз был в бане?» — скажу',
  '',
  '/todo — весь To-Do списком',
].join('\n');

async function ownerId(): Promise<string | null> {
  const user = await prisma.user.findFirst({ where: { email: OWNER_EMAIL }, select: { id: true } });
  return user?.id ?? null;
}

/** Нажатие кнопки темы под ответом: переложить пункт «Без темы». */
async function onCallback(cb: {
  id: string;
  data?: string;
  message?: { chat?: { id: number }; message_id: number; text?: string };
}) {
  const chatId = cb.message?.chat?.id;
  if (!ALLOWED_CHAT_ID || String(chatId) !== ALLOWED_CHAT_ID) {
    await tg('answerCallbackQuery', { callback_query_id: cb.id });
    return;
  }
  const m = /^mv:([^:]+):([^:]+)$/.exec(cb.data || '');
  const userId = await ownerId();
  if (!m || !userId) {
    await tg('answerCallbackQuery', { callback_query_id: cb.id });
    return;
  }
  try {
    await updateItem(userId, m[1], { topicId: m[2] });
    const topic = await prisma.todoTopic.findFirst({ where: { id: m[2], userId }, select: { name: true } });
    const label = `→ «${topic?.name ?? 'тема'}»`;
    await tg('answerCallbackQuery', { callback_query_id: cb.id, text: label.slice(2) });
    await tg('editMessageText', {
      chat_id: chatId,
      message_id: cb.message!.message_id,
      text: `${cb.message?.text ?? ''}\n${label}`.slice(0, 4000),
    });
  } catch {
    // Пункт уже удалили или тему убрали — кнопка просто гаснет.
    await tg('answerCallbackQuery', { callback_query_id: cb.id, text: 'Этого пункта уже нет' });
    await tg('editMessageReplyMarkup', { chat_id: chatId, message_id: cb.message!.message_id, reply_markup: { inline_keyboard: [] } });
  }
}

export async function POST(request: Request) {
  let chatId: number | string = 0;
  try {
    const body = await request.json();

    if (body.callback_query) {
      await onCallback(body.callback_query);
      return NextResponse.json({ ok: true });
    }

    const message = body.message;
    if (!message?.chat?.id) return NextResponse.json({ ok: true });
    chatId = message.chat.id;

    // Fail-closed: без заданного ALLOWED_CHAT_ID раньше проверка
    // пропускалась целиком, и любой запрос правил планер владельца.
    if (!ALLOWED_CHAT_ID) {
      console.error('[telegram] TELEGRAM_PLANNER_CHAT_ID не задан — запрос отклонён');
      return NextResponse.json({ ok: true });
    }
    if (String(chatId) !== ALLOWED_CHAT_ID) {
      await send(chatId, '⛔ Доступ запрещён.');
      return NextResponse.json({ ok: true });
    }

    const text: string = (message.text || message.caption || '').trim();
    if (!text) {
      await send(chatId, message.voice || message.audio
        ? 'Голосовые я пока не слушаю — напиши текстом (можно надиктовать клавиатурой).'
        : 'Я понимаю только текст — напиши словами.');
      return NextResponse.json({ ok: true });
    }

    if (text === '/start' || text === '/help') {
      await send(chatId, START_TEXT);
      return NextResponse.json({ ok: true });
    }

    const userId = await ownerId();
    if (!userId) {
      await send(chatId, '❌ Пользователь не найден в базе.');
      return NextResponse.json({ ok: true });
    }

    if (text === '/todo') {
      await send(chatId, await todoText(userId));
      return NextResponse.json({ ok: true });
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      await send(chatId, 'ИИ не настроен на сервере.');
      return NextResponse.json({ ok: true });
    }

    // Telegram повторяет обновление, если ответ задержался. Номер
    // обновления уникален: второй раз то же сообщение не выполняем.
    const since = new Date(Date.now() - HISTORY_HOURS * 3600e3);
    const history = (await prisma.botTurn.findMany({
      where: { userId, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: HISTORY_TURNS,
    })).reverse();
    try {
      await prisma.botTurn.create({
        data: { userId, role: 'user', text: text.slice(0, 2000), updateId: typeof body.update_id === 'number' ? BigInt(body.update_id) : null },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return NextResponse.json({ ok: true });
      throw error;
    }

    await tg('sendChatAction', { chat_id: chatId, action: 'typing' });

    const events = await readPlanner(userId);
    const state = await buildState(userId, events);
    const plan = await askAlisa(history.map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', text: h.text })), text, state.text);
    const result = await applyPlan(userId, plan, state.refs, events);
    if (result.plannerChanged) await savePlanner(userId, events);

    let reply = plan.reply.trim() || 'Готово.';
    if (result.notes.length) reply += '\n\n⚠️ ' + result.notes.join('; ');

    // Один пункт без темы — под ответом кнопки тем, чтобы переложить в одно касание.
    let keyboard: InlineKeyboard | undefined;
    if (result.unsorted.length === 1) {
      const topics = await prisma.todoTopic.findMany({ where: { userId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], take: 12 });
      if (topics.length) {
        const buttons = topics.map(t => ({ text: t.name, callback_data: `mv:${result.unsorted[0].id}:${t.id}` }));
        keyboard = [];
        for (let i = 0; i < buttons.length; i += 3) keyboard.push(buttons.slice(i, i + 3));
      }
    }
    await send(chatId, reply, keyboard);
    await prisma.botTurn.create({ data: { userId, role: 'assistant', text: reply.slice(0, 2000) } });

    // Память не копим: всё старше недели больше не нужно.
    await prisma.botTurn.deleteMany({ where: { userId, createdAt: { lt: new Date(Date.now() - 7 * 864e5) } } }).catch(() => {});

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Telegram webhook error:', error);
    // Текст ошибки наружу не отдаём: сообщения Prisma содержат имена
    // таблиц и колонок, иногда адрес базы. Подробности — только в логах.
    if (chatId && String(chatId) === ALLOWED_CHAT_ID) {
      const text = isBillingError(error)
        ? '⚠️ ИИ сейчас недоступен: закончился баланс сервиса ИИ. Записать смогу, как только его пополнят.'
        : error instanceof Anthropic.RateLimitError
          ? '⚠️ ИИ перегружен — повтори через минуту.'
          : error instanceof AlisaModelError
            ? '⚠️ Не разобрала ответ — сформулируй чуть иначе.'
            : '⚠️ Не получилось обработать — попробуй ещё раз.';
      await send(chatId, text);
    }
    return NextResponse.json({ ok: true });
  }
}

export async function GET() {
  return NextResponse.json({ status: 'Telegram webhook active' });
}
