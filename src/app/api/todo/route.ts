import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import {
  TodoError, addItems, clearDone, createHabit, createTopic, deleteHabit, deleteItem, deleteTopic,
  markByName, moveTopic, renameHabit, renameTopic, setMark, todoState, updateItem,
} from '@/lib/todo';

// To-Do: только свои темы и пункты. Тренер чужие не видит — каждый запрос
// ограничен userId из сессии.

async function userIdOr401(): Promise<string | NextResponse> {
  const session = await getServerSession(authOptions);
  return session?.user?.id ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}

export async function GET() {
  const userId = await userIdOr401();
  if (typeof userId !== 'string') return userId;
  try {
    return NextResponse.json(await todoState(userId), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('todo GET error:', error);
    return NextResponse.json({ error: 'Failed to load' }, { status: 500 });
  }
}

/**
 * Одно действие за запрос: { op, ... }. В ответ — весь список заново:
 * так экран сразу видит и свои правки, и то, что успела добавить Алиса.
 */
export async function POST(request: Request) {
  const userId = await userIdOr401();
  if (typeof userId !== 'string') return userId;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'bad body' }, { status: 400 });

  try {
    switch (body.op) {
      case 'topic.create': await createTopic(userId, body.name); break;
      case 'topic.rename': await renameTopic(userId, body.id, body.name); break;
      case 'topic.move': await moveTopic(userId, body.id, body.dir); break;
      case 'topic.delete': await deleteTopic(userId, body.id); break;
      case 'item.create': await addItems(userId, body.topicId ?? null, [body.title]); break;
      case 'item.update': await updateItem(userId, body.id, { title: body.title, done: body.done, topicId: body.topicId }); break;
      case 'item.delete': await deleteItem(userId, body.id); break;
      case 'items.clearDone': await clearDone(userId, body.topicId ?? null); break;
      // Перенос дел без даты из Планера: пункты создаются здесь, а из
      // Планера их убирает сам телефон — Планер он сохраняет целиком.
      case 'items.import': {
        const titles = Array.isArray(body.titles) ? body.titles.slice(0, 200) : [];
        await addItems(userId, body.topicId ?? null, titles, 'planner');
        break;
      }
      // Календарь «что делал»: занятия и отметки по дням.
      case 'habit.create': await createHabit(userId, body.name); break;
      case 'habit.rename': await renameHabit(userId, body.id, body.name); break;
      case 'habit.delete': await deleteHabit(userId, body.id); break;
      case 'mark.set': await setMark(userId, body.habitId, body.day, body.on === true); break;
      // Новое (или уже заведённое с тем же названием) — и сразу отметка дня.
      case 'mark.add': await markByName(userId, body.name, body.day); break;
      default:
        return NextResponse.json({ error: 'unknown op' }, { status: 400 });
    }
    return NextResponse.json(await todoState(userId));
  } catch (error) {
    if (error instanceof TodoError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('todo POST error:', error);
    return NextResponse.json({ error: 'Failed to save' }, { status: 500 });
  }
}
