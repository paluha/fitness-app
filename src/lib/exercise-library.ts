import { prisma } from './prisma';

/** Добавить или заменить картинки в библиотеке, остальные не трогая. */
export async function mergeExerciseLibrary(userId: string, images: Record<string, string>): Promise<void> {
  const existing = await prisma.fitnessData.findUnique({
    where: { userId },
    select: { exerciseLibrary: true },
  });
  const merged = { ...((existing?.exerciseLibrary as Record<string, string>) || {}), ...images };

  await prisma.fitnessData.upsert({
    where: { userId },
    update: { exerciseLibrary: merged, updatedAt: new Date() },
    create: {
      userId,
      workouts: [],
      dayLogs: {},
      progressHistory: {},
      bodyMeasurements: [],
      favoriteMeals: [],
      plannerEvents: [],
      exerciseLibrary: merged,
      habits: [],
      programArchive: [],
      recipes: [],
      vitals: [],
    },
  });
}

/**
 * Убрать файлы гифок, на которые библиотека больше не ссылается.
 *
 * Картинка к этому моменту уже заменена или удалена, поэтому сбой уборки
 * ответ не портит: останется лишний файл, а не сломанное фото.
 */
export async function dropExerciseMedia(userId: string, names: string[], keepId?: string): Promise<void> {
  try {
    await prisma.exerciseMedia.deleteMany({
      where: { userId, name: { in: names }, ...(keepId ? { id: { not: keepId } } : {}) },
    });
  } catch (error) {
    console.error('exercise media cleanup failed:', error);
  }
}
