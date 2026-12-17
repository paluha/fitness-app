import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

/** Файл гифки. Видит его только тот, кто загрузил. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const media = await prisma.exerciseMedia.findFirst({
      where: { id, userId: session.user.id },
      select: { data: true, mimeType: true },
    });
    if (!media) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(media.data), {
      headers: {
        'Content-Type': media.mimeType,
        // Файл под этим адресом не меняется: замена получает новый id.
        // Телефон качает гифку один раз, дальше берёт из своего кэша.
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  } catch (error) {
    console.error('exercise-media GET error:', error);
    return NextResponse.json({ error: 'Failed to load' }, { status: 500 });
  }
}
