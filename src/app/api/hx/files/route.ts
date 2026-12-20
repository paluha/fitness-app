import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { HxInputError, bad, hxRoute, hxUser } from '@/lib/hx/server';
import { verifiedUser } from '@/lib/hx/sign';

export const dynamic = 'force-dynamic';

/**
 * Файлы анализов (PDF, фото бланка) — в таблице HxLabFile.
 *
 * GET  ?id=         — файл владельцу сессии или по подписанной ссылке
 *                     (в приложении на iPhone файл открывается в Safari);
 * POST multipart    — labId + file, до 4 МБ (лимит тела запроса Vercel 4,5 МБ);
 * DELETE ?id=       — удалить.
 */

const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  if (!id) return bad('нет id');
  let userId = verifiedUser(url.searchParams);
  if (!userId) {
    const u = await hxUser();
    if (u instanceof NextResponse) return u;
    userId = u.userId;
  }
  const f = await prisma.hxLabFile.findFirst({ where: { id, userId } });
  if (!f) return bad('файл не найден', 404);
  const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  return new NextResponse(new Uint8Array(f.data), {
    headers: {
      'Content-Type': f.mimeType,
      'Content-Length': String(f.size),
      'Content-Disposition': `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'private, no-store',
    },
  });
}

export async function POST(request: Request) {
  return hxRoute(async ({ userId }) => {
    let form: FormData;
    try { form = await request.formData(); } catch { throw new HxInputError('файл не дошёл — попробуй ещё раз'); }
    const file = form.get('file');
    const labId = String(form.get('labId') ?? '');
    if (!(file instanceof File)) throw new HxInputError('выбери файл');
    if (file.size > MAX_BYTES) throw new HxInputError('файл больше 4 МБ — сожми PDF или сфотографируй страницы по отдельности');
    const type = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : '');
    if (!TYPES.has(type)) throw new HxInputError('подходят PDF и фото (JPG, PNG, HEIC)');
    const lab = await prisma.labResult.findFirst({ where: { id: labId, userId }, select: { id: true } });
    if (!lab) throw new HxInputError('анализ не найден');
    const data = Buffer.from(await file.arrayBuffer());
    const row = await prisma.hxLabFile.create({
      data: { userId, labResultId: lab.id, name: (file.name || 'файл').slice(0, 160), mimeType: type, size: data.length, data },
      select: { id: true, name: true, mimeType: true, size: true },
    });
    return NextResponse.json({ file: row });
  });
}

export async function DELETE(request: Request) {
  return hxRoute(async ({ userId }) => {
    const id = new URL(request.url).searchParams.get('id') ?? '';
    const f = await prisma.hxLabFile.findFirst({ where: { id, userId }, select: { id: true } });
    if (!f) throw new HxInputError('файл не найден');
    await prisma.hxLabFile.delete({ where: { id: f.id } });
    return NextResponse.json({ ok: true });
  });
}
