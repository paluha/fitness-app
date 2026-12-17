import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { EXERCISE_MEDIA_PATH, MAX_ANIMATION_BYTES, animationMime } from '@/lib/exercise-image';
import { dropExerciseMedia, mergeExerciseLibrary } from '@/lib/exercise-library';

/**
 * Загрузить гифку упражнения: ?name=<упражнение>, в теле — сам файл.
 *
 * Не base64 в JSON, как у фото: кодирование прибавляет треть объёма и
 * съедало бы её от лимита Vercel на тело запроса.
 */
export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = session.user.id;

    const name = new URL(request.url).searchParams.get('name')?.toLowerCase().trim();
    if (!name) {
      return NextResponse.json({ error: 'name required' }, { status: 400 });
    }

    const data = Buffer.from(await request.arrayBuffer());
    if (data.length > MAX_ANIMATION_BYTES) {
      return NextResponse.json({ error: 'file too large' }, { status: 413 });
    }
    // Тип берём из самого файла: его же потом отдаём браузеру.
    const mimeType = animationMime(data);
    if (!mimeType) {
      return NextResponse.json({ error: 'not an animation' }, { status: 415 });
    }

    const media = await prisma.exerciseMedia.create({
      data: { userId, name, mimeType, size: data.length, data },
      select: { id: true },
    });
    const url = EXERCISE_MEDIA_PATH + media.id;
    await mergeExerciseLibrary(userId, { [name]: url });
    await dropExerciseMedia(userId, [name], media.id);

    return NextResponse.json({ url });
  } catch (error) {
    console.error('exercise-media POST error:', error);
    return NextResponse.json({ error: 'Failed to save' }, { status: 500 });
  }
}
