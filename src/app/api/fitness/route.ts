import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createSnapshotForUser } from '@/lib/fitness-snapshots';
import { getMergedDayLogs } from '@/lib/fitness-merge';
import { isLibraryImage, isMediaLink } from '@/lib/exercise-image';

// GET - Fetch fitness data
export async function GET() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.id;

    // Get user data with program
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        program: {
          select: {
            nutritionRecommendations: true
          }
        }
      }
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Get user's fitness data (day logs, progress)
    //
    // exerciseLibrary и programArchive сюда НЕ берём: у активного
    // пользователя это мегабайты base64 и прошлых программ, которые на
    // старте приложения не нужны. Их отдают отдельные роуты с ETag:
    // /api/fitness/exercise-library и /api/fitness/program-archive.
    const fitnessData = await prisma.fitnessData.findUnique({
      where: { userId },
      select: {
        workouts: true,
        dayLogs: true,
        progressHistory: true,
        bodyMeasurements: true,
        favoriteMeals: true,
        plannerEvents: true,
        habits: true,
        nutritionProfile: true,
        recipes: true,
        vitals: true,
        checkinFields: true,
        checkinEntries: true,
        medCourses: true,
        medLogs: true,
        updatedAt: true,
      },
    });

    // Для срезания дублей картинок нужны только КЛЮЧИ библиотеки, не сами
    // base64-строки. Тянем их запросом в БД, иначе мегабайт картинок
    // приехал бы в функцию ради одной проверки «есть такая картинка?».
    const libKeyRows = await prisma.$queryRaw<{ k: string }[]>`
      SELECT jsonb_object_keys(COALESCE("exerciseLibrary", '{}')::jsonb) AS k
      FROM "FitnessData" WHERE "userId" = ${userId}
    `.catch(() => [] as { k: string }[]);
    const libKeys = libKeyRows.map(r => r.k);

    // Merge the legacy dayLogs JSON with per-row WorkoutLogEntry and DayLogEntry
    // so any client gets a consistent snapshot of day state on the very first
    // request, without having to wait for the client-side Dexie hydration loop.
    const mergedDayLogs = await getMergedDayLogs(prisma, userId);

    // Облегчаем ответ: base64-картинки, вшитые в шаблоны тренировок, дублируют
    // exerciseLibrary и раздували GET до мегабайт (медленная загрузка → «пустой»
    // календарь на телефоне первые секунды). Срезаем imageUrl только если та же
    // картинка гарантированно есть в библиотеке — клиент подставит её оттуда.
    // То же фаззи-правило, что на клиенте (findLibImage): точное имя или самый
    // длинный ключ, совпадающий по началу — иначе переименованные ИИ-программой
    // упражнения не срезаются и блоб снова раздувается.
    const libKeySet = new Set(libKeys);
    const hasLibImage = (rawName: string): boolean => {
      const name = rawName.toLowerCase().trim();
      if (libKeySet.has(name)) return true;
      for (const key of libKeys) {
        if (key.length < 8) continue;
        if (name.startsWith(key) || key.startsWith(name)) return true;
      }
      return false;
    };
    const workoutsOut = fitnessData?.workouts as Array<{ exercises?: Array<Record<string, unknown>> }> | null;
    if (Array.isArray(workoutsOut)) {
      for (const w of workoutsOut) {
        for (const e of (w?.exercises ?? [])) {
          // Ссылку на гифку срезаем всегда: после замены файла она мёртвая.
          if (isMediaLink(e.imageUrl) || (isLibraryImage(e.imageUrl) && hasLibImage(String(e.name ?? '')))) {
            delete e.imageUrl;
          }
        }
      }
    }

    return NextResponse.json({
      workouts: fitnessData?.workouts || null,
      dayLogs: mergedDayLogs,
      progressHistory: fitnessData?.progressHistory || null,
      bodyMeasurements: fitnessData?.bodyMeasurements || null,
      favoriteMeals: fitnessData?.favoriteMeals || null,
      plannerEvents: fitnessData?.plannerEvents || null,
      // exerciseLibrary и programArchive клиент забирает отдельными
      // запросами с ETag — здесь отдаём только признак, что они есть,
      // чтобы клиент знал, нужно ли за ними идти.
      hasExerciseLibrary: libKeys.length > 0,
      habits: fitnessData?.habits || null,
      nutritionProfile: fitnessData?.nutritionProfile || null,
      recipes: fitnessData?.recipes || null,
      vitals: fitnessData?.vitals || null,
      checkinFields: fitnessData?.checkinFields || null,
      checkinEntries: fitnessData?.checkinEntries || null,
      medCourses: fitnessData?.medCourses || null,
      medLogs: fitnessData?.medLogs || null,
      nutritionRecommendations: user.program?.nutritionRecommendations || null,
      settings: {
        language: user.language || 'ru',
        timezone: user.timezone || 'Europe/Moscow',
        theme: user.theme || 'auto',
        goalType: user.goalType || 'maintain',
        name: user.name,
        email: user.email,
        // Per-user daily nutrition goal. The page's initial load hits this
        // route (not /api/settings), so without this field the user's saved
        // goal would be invisible until they navigate to Profile and the
        // GoalEditor refetches it. That's the source of the "goals reset on
        // sign-out / sign-in" bug.
        goal: {
          protein: user.goalProtein ?? 200,
          fat: user.goalFat ?? 90,
          carbs: user.goalCarbs ?? 200,
          calories: user.goalCalories ?? 2410,
        },
      }
    });
  } catch (error) {
    console.error('Error fetching fitness data:', error);
    return NextResponse.json({
      workouts: null,
      dayLogs: null,
      progressHistory: null,
      bodyMeasurements: null,
      favoriteMeals: null,
      nutritionRecommendations: null,
      settings: {
        language: 'ru',
        timezone: 'Europe/Moscow',
        theme: 'auto',
        goal: { protein: 200, fat: 90, carbs: 200, calories: 2410 },
      }
    });
  }
}

// POST - Save fitness data (workouts, dayLogs, progressHistory, bodyMeasurements, favoriteMeals)
export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = session.user.id;
    // Handle both JSON and text/plain (sendBeacon) content types
    let body;
    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      body = await request.json();
    } else {
      const text = await request.text();
      body = JSON.parse(text);
    }

    // Safety: reject empty data — prevents accidental wipe from race conditions
    if (body.dayLogs !== undefined && typeof body.dayLogs === 'object' && Object.keys(body.dayLogs).length === 0) {
      delete body.dayLogs;
    }
    if (body.progressHistory !== undefined && typeof body.progressHistory === 'object' && Object.keys(body.progressHistory).length === 0) {
      delete body.progressHistory;
    }
    if (body.workouts !== undefined && Array.isArray(body.workouts) && body.workouts.length === 0) {
      delete body.workouts;
    }
    if (body.bodyMeasurements !== undefined && Array.isArray(body.bodyMeasurements) && body.bodyMeasurements.length === 0) {
      delete body.bodyMeasurements;
    }
    // plannerEvents: trust client — deletions must persist, empty array = user cleared all

    // Fetch existing data once for merge operations.
    //
    // exerciseLibrary читаем ТОЛЬКО если клиент его прислал. Обычный
    // автосейв его не присылает (библиотека ходит своим роутом), а
    // безусловный select тянул из базы мегабайт base64 на каждую
    // отметку подхода в зале.
    const needLib = body.exerciseLibrary !== undefined;
    const existing = await prisma.fitnessData.findUnique({
      where: { userId },
      select: { dayLogs: true, progressHistory: true, plannerEvents: true, exerciseLibrary: needLib }
    });

    // Merge dayLogs: client keys take priority, existing keys preserved
    let mergedDayLogs: Record<string, unknown> | undefined;
    if (body.dayLogs !== undefined) {
      const existingLogs = (existing?.dayLogs as Record<string, unknown>) || {};
      mergedDayLogs = { ...existingLogs, ...body.dayLogs };
    }

    // Merge progressHistory: same merge strategy as dayLogs
    let mergedProgress: Record<string, unknown> | undefined;
    if (body.progressHistory !== undefined) {
      const existingProgress = (existing?.progressHistory as Record<string, unknown>) || {};
      mergedProgress = { ...existingProgress, ...body.progressHistory };
    }

    // Build update object - only include fields that were explicitly passed
    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (body.workouts !== undefined) updateData.workouts = body.workouts;
    if (mergedDayLogs !== undefined) updateData.dayLogs = mergedDayLogs;
    if (mergedProgress !== undefined) updateData.progressHistory = mergedProgress;
    if (body.bodyMeasurements !== undefined) updateData.bodyMeasurements = body.bodyMeasurements;
    if (body.favoriteMeals !== undefined) updateData.favoriteMeals = body.favoriteMeals;
    // plannerEvents: client is source of truth (bot events load on page refresh)
    if (body.plannerEvents !== undefined) {
      updateData.plannerEvents = body.plannerEvents;
    }
    if (body.habits !== undefined) updateData.habits = body.habits;
    // История программ тренировок — клиент шлёт полный массив при смене программы
    if (body.programArchive !== undefined && Array.isArray(body.programArchive)) {
      updateData.programArchive = body.programArchive;
    }
    // Анкета питания/здоровья — на ней строятся ИИ-рекомендации по еде
    if (body.nutritionProfile !== undefined && typeof body.nutritionProfile === 'object') {
      updateData.nutritionProfile = body.nutritionProfile;
    }
    // Рецепты — клиент шлёт полный массив при изменении
    if (body.recipes !== undefined && Array.isArray(body.recipes)) {
      updateData.recipes = body.recipes;
    }
    // Показатели здоровья (давление, SpO2, пульс)
    if (body.vitals !== undefined && Array.isArray(body.vitals)) {
      updateData.vitals = body.vitals;
    }
    // Самонаблюдение: свои поля и значения по дням
    if (body.checkinFields !== undefined && Array.isArray(body.checkinFields)) {
      updateData.checkinFields = body.checkinFields;
    }
    if (body.checkinEntries !== undefined && Array.isArray(body.checkinEntries)) {
      updateData.checkinEntries = body.checkinEntries;
    }
    // Курсы препаратов и отметки приёма
    if (body.medCourses !== undefined && Array.isArray(body.medCourses)) {
      updateData.medCourses = body.medCourses;
    }
    if (body.medLogs !== undefined && Array.isArray(body.medLogs)) {
      updateData.medLogs = body.medLogs;
    }
    // exerciseLibrary: merge — new images added, existing preserved
    if (body.exerciseLibrary !== undefined) {
      const existingLib = (existing?.exerciseLibrary as Record<string, string>) || {};
      updateData.exerciseLibrary = { ...existingLib, ...body.exerciseLibrary };
    }

    const fitnessData = await prisma.fitnessData.upsert({
      where: { userId },
      // Без select upsert возвращает всю строку, включая мегабайт
      // exerciseLibrary. Нужны только поля для снапшота и updatedAt.
      select: {
        workouts: true, dayLogs: true, progressHistory: true,
        bodyMeasurements: true, favoriteMeals: true, plannerEvents: true,
        habits: true, updatedAt: true,
      },
      update: updateData,
      create: {
        userId,
        workouts: body.workouts || [],
        dayLogs: body.dayLogs || {},
        progressHistory: body.progressHistory || {},
        bodyMeasurements: body.bodyMeasurements || [],
        favoriteMeals: body.favoriteMeals || [],
        plannerEvents: body.plannerEvents || [],
        exerciseLibrary: body.exerciseLibrary || {},
        habits: body.habits || [],
        programArchive: body.programArchive || [],
        nutritionProfile: body.nutritionProfile || null,
        recipes: body.recipes || [],
        vitals: body.vitals || [],
        checkinFields: body.checkinFields || [],
        checkinEntries: body.checkinEntries || [],
        medCourses: body.medCourses || [],
        medLogs: body.medLogs || [],
      }
    });

    // Rolling backup of the post-write state. Сам снапшот не чаще раза в
    // 15 минут и без exerciseLibrary — см. комментарии в fitness-snapshots.
    await createSnapshotForUser(userId, {
      workouts: fitnessData.workouts,
      dayLogs: fitnessData.dayLogs,
      progressHistory: fitnessData.progressHistory,
      bodyMeasurements: fitnessData.bodyMeasurements,
      favoriteMeals: fitnessData.favoriteMeals,
      plannerEvents: fitnessData.plannerEvents,
      habits: fitnessData.habits,
    });

    return NextResponse.json({ success: true, updatedAt: fitnessData.updatedAt });
  } catch (error) {
    console.error('Error saving fitness data:', error);
    return NextResponse.json({ error: 'Failed to save fitness data' }, { status: 500 });
  }
}
