import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import Anthropic from '@anthropic-ai/sdk';
import { trainxSystem } from '@/lib/trainx-ai';
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit';

// ИИ-генерация новой программы тренировок на основе текущей программы,
// статистики (веса, частота), цели пользователя и его пожеланий.
// Старая программа при принятии уходит в programArchive на клиенте.

// 15.12.2026: сборка программы (Opus, рассуждение включено по умолчанию, ~6000
// токенов выхода) перестала укладываться в 60 с — Vercel обрывал её с 504
// («Task timed out after 60 seconds»), а экран писал «Сеть недоступна».
// План Vercel — Pro (крон каждую минуту), до 300 с можно.
export const maxDuration = 300;

const GOAL_LABELS: Record<string, string> = {
  lose: 'похудение (дефицит калорий, сохранить мышцы)',
  maintain: 'поддержание формы',
  gain: 'набор мышечной массы',
  recomp: 'рекомпозиция — атлетическое телосложение (рост мышц + сжигание жира)',
};

const PROGRAM_SCHEMA = {
  type: 'object' as const,
  properties: {
    rationale: {
      type: 'string' as const,
      description: 'Короткое объяснение (3-5 предложений): что за сплит, чем отличается от старой программы и почему это качественный следующий шаг',
    },
    weeks: {
      type: 'integer' as const,
      description: 'Сколько недель делать программу, прежде чем менять: обычно 6-8; новичку или после перерыва — 8-12. Целое число от 3 до 16.',
    },
    workouts: {
      type: 'array' as const,
      description: 'Тренировки новой программы, по числу дней в неделю',
      items: {
        type: 'object' as const,
        properties: {
          focus: { type: 'string' as const, description: 'Фокус дня кратко: «Грудь + трицепс», «Ноги», «Спина + бицепс»…' },
          exercises: {
            type: 'array' as const,
            items: {
              type: 'object' as const,
              properties: {
                name: { type: 'string' as const, description: 'Название упражнения по-русски, как принято в зале' },
                plannedSets: { type: 'string' as const, description: 'План: вес и подходы, например «40кг 3x10-12» или «3x15», для упражнений на время — «3x45-60 сек»; вес опирайся на текущие рабочие веса пользователя' },
                restTime: { type: 'string' as const, description: 'Отдых, например «2-3 мин»' },
                notes: { type: 'string' as const, description: 'Короткая приписка: группа мышц или техника' },
                supersetId: {
                  type: 'string' as const,
                  description: 'Только в продвинутом режиме. Метка суперсета: у упражнений одной связки одинаковая метка («A», «B»…). Они идут подряд и выполняются без отдыха между собой. Обычное упражнение — пустая строка.',
                },
                toFailure: {
                  type: 'boolean' as const,
                  description: 'Только в продвинутом режиме. true — последний подход выполняется до отказа.',
                },
                dropSet: {
                  type: 'boolean' as const,
                  description: 'Только в продвинутом режиме. true — последний подход делается дропсетом (сбросы веса без отдыха).',
                },
              },
              required: ['name', 'plannedSets', 'restTime', 'notes', 'supersetId', 'toFailure', 'dropSet'],
              additionalProperties: false,
            },
          },
        },
        required: ['focus', 'exercises'],
        additionalProperties: false,
      },
    },
  },
  required: ['rationale', 'weeks', 'workouts'],
  additionalProperties: false,
};

export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Самый дорогой роут в приложении (Opus, ~6000 токенов выхода).
    const limit = await rateLimit(session.user.id, 'program');
    if (!limit.ok) return rateLimitResponse(limit);

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 503 });
    }

    const body = await request.json().catch(() => ({}));
    const goal: string = typeof body.goal === 'string' ? body.goal : 'maintain';
    const wishes: string = typeof body.wishes === 'string' ? body.wishes.slice(0, 1500) : '';
    const daysPerWeek: number = Math.min(7, Math.max(2, Number(body.daysPerWeek) || 4));
    // Продвинутый режим: суперсеты, дропсеты, работа до отказа. Выбор
    // делает пользователь перед генерацией — молча их не добавляем.
    const advanced: boolean = body.advanced === true;
    const currentProgram = Array.isArray(body.currentProgram) ? body.currentProgram : [];
    const stats: string[] = Array.isArray(body.stats)
      ? (body.stats as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 80)
      : [];

    const programText = currentProgram.map((w: { name?: string; exercises?: { name?: string; plannedSets?: string }[] }, i: number) =>
      `${w.name || 'Тренировка ' + (i + 1)}:\n` +
      (w.exercises || []).map(e => `  - ${e.name} (${e.plannedSets || 'план не указан'})`).join('\n')
    ).join('\n');

    const anthropic = new Anthropic({ apiKey });
    const response = await anthropic.messages.create({
      model: 'claude-opus-5',
      max_tokens: 16000,
      output_config: {
        format: { type: 'json_schema', schema: PROGRAM_SCHEMA },
      },
      system: trainxSystem(
        'Ты — опытный тренер по силовым тренировкам. Составляешь пользователю НОВУЮ программу ' +
        'на замену текущей: качественный следующий шаг, а не случайный набор упражнений. Принципы: ' +
        'прогрессия от текущих рабочих весов (не сбрасывай и не завышай), разумный сплит под число дней, ' +
        'знакомые пользователю движения как база + 30-50% новых для свежего стимула, ' +
        'большие многосуставные в начале тренировки, изоляция после, реалистичный объём (5-8 упражнений на день). ' +
        'ВЕС СТАВЬ ТОЛЬКО ТАМ, ГДЕ ОН ЕСТЬ. Упражнения с весом тела — подъём ног в висе, ' +
        'скручивания на полу, отжимания, подтягивания без отягощения, выпады без веса — пишутся БЕЗ ' +
        'килограммов: «4x12-15», а не «140кг 4x12-15». Вес с тренажёра на упражнение с весом тела ' +
        'переносить нельзя: «перекрёстные скручивания 140кг» физически невозможны и путают пользователя. ' +
        'Планка, вис и другие удержания — НА ВРЕМЯ, секундами: «3x45-60 сек», а не повторами. ' +
        'Если упражнение делается в тренажёре и вес там реален — назови снаряд в названии («скручивания в блоке»). ' +
        'Учитывай пожелания пользователя как приоритет. Названия упражнений — по-русски, как принято в зале.\n\n' +
        (advanced
          ? 'РЕЖИМ: ПРОДВИНУТЫЙ. Пользователь согласился на интенсивные техники — используй их осознанно, ' +
            'а не ради галочки:\n' +
            '- Суперсет (supersetId): два упражнения подряд без отдыха между ними, отдых после связки. ' +
            'Ставь одинаковую метку («A», «B») ровно двум упражнениям, и они должны идти друг за другом. ' +
            'Связывай мышцы-антагонисты (грудь+спина, бицепс+трицепс) или изоляцию — не два тяжёлых базовых.\n' +
            '- Дропсет (dropSet): последний подход со сбросами веса без отдыха. Только на изоляции и в ' +
            'тренажёрах, где сбросить вес безопасно и быстро. Не ставь на свободные веса и присед. ' +
            'ОБЯЗАТЕЛЬНО укажи в notes, на сколько сбрасывать вес и сколько сбросов: без этого ' +
            'пользователь не знает, что делать в зале. Например: «Подход 3: до отказа, сброс 25%, ' +
            'ещё 10-12 до отказа».\n' +
            '- До отказа (toFailure): последний подход на пределе. Уместно на изоляции; на тяжёлой базе ' +
            'отказ дорого стоит для восстановления — ставь редко.\n' +
            'Мера: 1-2 суперсета, 1-2 дропсета и 2-3 упражнения до отказа на тренировку — не больше. ' +
            'Эти техники дают нагрузку, которую надо восстанавливать; перегруз хуже, чем их отсутствие. ' +
            'В notes коротко поясняй, зачем техника именно здесь.'
          : 'РЕЖИМ: СТАНДАРТНЫЙ. Обычные прямые подходы с отдыхом между ними. ' +
            'НЕ используй суперсеты, дропсеты и работу до отказа: supersetId оставляй пустой строкой, ' +
            'toFailure и dropSet — false.')
      ),
      messages: [
        {
          role: 'user',
          content:
            `Цель: ${GOAL_LABELS[goal] || GOAL_LABELS.maintain}\n` +
            `Дней в неделю: ${daysPerWeek}\n` +
            (wishes ? `Пожелания: ${wishes}\n` : '') +
            `\nТЕКУЩАЯ ПРОГРАММА (давно без изменений):\n${programText || '—'}\n` +
            (stats.length ? `\nСТАТИСТИКА (последние рабочие веса и частота):\n${stats.join('\n')}\n` : '') +
            `\nСоставь новую программу на ${daysPerWeek} тренировок в неделю.`,
        },
      ],
    });

    if (response.stop_reason === 'refusal') {
      return NextResponse.json({ error: 'model refused' }, { status: 502 });
    }
    const textBlock = response.content.find(b => b.type === 'text');
    const parsed = textBlock
      ? JSON.parse(textBlock.text) as { rationale: string; weeks?: number; workouts: { focus: string; exercises: { name: string; plannedSets: string; restTime: string; notes: string; supersetId?: string; toFailure?: boolean; dropSet?: boolean }[] }[] }
      : null;
    if (!parsed || !Array.isArray(parsed.workouts) || parsed.workouts.length === 0) {
      return NextResponse.json({ error: 'empty program' }, { status: 502 });
    }

    return NextResponse.json({
      success: true,
      rationale: parsed.rationale || '',
      // Срок программы: модель предлагает, держим в разумных пределах
      weeks: Number.isFinite(parsed.weeks) ? Math.min(16, Math.max(3, Math.round(parsed.weeks as number))) : 8,
      workouts: parsed.workouts.slice(0, 7).map(w => ({
        focus: String(w.focus || '').slice(0, 60),
        exercises: (w.exercises || []).slice(0, 10).map(e => ({
          name: String(e.name || '').slice(0, 120),
          plannedSets: String(e.plannedSets || '').slice(0, 60),
          restTime: String(e.restTime || '2-3 мин').slice(0, 20),
          notes: String(e.notes || '').slice(0, 80),
          // Техники отдаём только в продвинутом режиме: в стандартном
          // модель могла бы их проставить вопреки инструкции.
          supersetId: advanced ? String(e.supersetId || '').slice(0, 4) : '',
          toFailure: advanced ? e.toFailure === true : false,
          dropSet: advanced ? e.dropSet === true : false,
        })),
      })),
    });
  } catch (error) {
    console.error('program generation error:', error);
    return NextResponse.json({ error: 'Failed to generate program' }, { status: 500 });
  }
}
