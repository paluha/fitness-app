import { NextResponse } from 'next/server';
import { bad, hxUser } from '@/lib/hx/server';
import { verifiedUser } from '@/lib/hx/sign';
import { buildCsv, buildPdf, loadReport, type Section } from '@/lib/hx/report';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const SECTIONS: Section[] = ['summary', 'bp', 'entries', 'meds', 'fx', 'labs', 'roadmap', 'oura'];
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/hx/report?from&to&sections&format — отчёт раздела «Здоровье».
 * Владельцу сессии или по подписанной ссылке (её выдаёт POST /api/hx/link):
 * на iPhone отчёт открывается в Safari, где сессии приложения нет.
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  let userId = verifiedUser(q);
  if (!userId) {
    const u = await hxUser();
    if (u instanceof NextResponse) return u;
    userId = u.userId;
  }
  const from = q.get('from') ?? '', to = q.get('to') ?? '';
  if (!YMD.test(from) || !YMD.test(to) || from > to) return bad('период: выбери даты по порядку');
  const sections = (q.get('sections') ?? '').split(',').filter((s): s is Section => SECTIONS.includes(s as Section));
  if (!sections.length) return bad('нет разделов отчёта');
  const format = q.get('format') === 'csv' ? 'csv' : 'pdf';
  try {
    const data = await loadReport(userId, from, to);
    const base = `trainx-health-${from}_${to}`;
    if (format === 'csv') {
      return new NextResponse(buildCsv(data, sections), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${base}.csv"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }
    const pdf = await buildPdf(data, sections);
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${base}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (e) {
    console.error('[hx] report', e);
    return bad('отчёт не собрался — попробуй ещё раз', 500);
  }
}
