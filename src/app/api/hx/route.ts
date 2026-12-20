import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ensureHxSetup, hxRoute, localDate } from '@/lib/hx/server';
import { toCheckin, toDose, toEntry, toLab, toMed, toMedChange, toMetric, toReview, toSideEffect, toTask } from '@/lib/hx/map';
import type { HxData } from '@/lib/hx/types';

export const dynamic = 'force-dynamic';

/** Сколько дней истории отдаём экрану: хватает на фильтр «365 дней» с запасом. */
const HISTORY_DAYS = 400;

/**
 * GET /api/hx — весь раздел «Здоровье» одним ответом.
 *
 * Только данные владельца сессии. При первом открытии заводит встроенные
 * показатели (описания, без значений) и переносит старый раздел.
 */
export async function GET() {
  return hxRoute(async ({ userId, timezone }) => {
    await ensureHxSetup(userId, timezone);
    const today = localDate(timezone);
    const from = new Date(Date.now() - HISTORY_DAYS * 864e5);
    const fromDate = localDate(timezone, from);

    const [metrics, entries, checkins, meds, medChanges, doses, sideEffects, tasks, reviews, labs, oura, ouraConn, workoutRows, settings] = await Promise.all([
      prisma.hxMetric.findMany({ where: { userId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      prisma.hxEntry.findMany({ where: { userId, date: { gte: fromDate } }, orderBy: { at: 'asc' } }),
      prisma.hxCheckin.findMany({ where: { userId, date: { gte: fromDate } } }),
      prisma.hxMed.findMany({ where: { userId }, orderBy: [{ archived: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      prisma.hxMedChange.findMany({ where: { userId }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
      prisma.hxDose.findMany({ where: { userId, at: { gte: from } }, orderBy: { at: 'asc' } }),
      prisma.hxSideEffect.findMany({ where: { userId, at: { gte: from } }, orderBy: { at: 'asc' } }),
      prisma.hxTask.findMany({ where: { userId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      prisma.hxReview.findMany({ where: { userId } }),
      prisma.labResult.findMany({
        where: { userId }, orderBy: { collectedAt: 'asc' },
        include: { files: { select: { id: true, name: true, mimeType: true, size: true } } },
      }),
      prisma.ouraDaily.findMany({ where: { userId, date: { gte: fromDate } }, orderBy: { date: 'asc' } }),
      prisma.ouraConnection.findUnique({ where: { userId }, select: { id: true } }),
      prisma.workoutLogEntry.findMany({ where: { userId, date: { gte: fromDate }, deletedAt: null }, select: { date: true, completed: true, actualSets: true } }),
      prisma.hxSettings.findUnique({ where: { userId } }),
    ]);

    // Тренировки: число отмеченных подходов за день. Отмеченное упражнение
    // без подходов (старые записи) считаем одним подходом — было же.
    const sets = new Map<string, number>();
    for (const r of workoutRows) {
      const list = Array.isArray(r.actualSets) ? (r.actualSets as { completed?: boolean }[]) : [];
      const n = list.filter(s => s?.completed).length || (r.completed ? 1 : 0);
      if (n) sets.set(r.date, (sets.get(r.date) ?? 0) + n);
    }

    const data: HxData = {
      today,
      timezone,
      metrics: metrics.map(toMetric),
      entries: entries.map(toEntry),
      checkins: checkins.map(toCheckin),
      meds: meds.map(toMed),
      medChanges: medChanges.map(toMedChange),
      doses: doses.map(toDose),
      sideEffects: sideEffects.map(toSideEffect),
      tasks: tasks.map(toTask),
      reviews: reviews.map(toReview),
      labs: labs.map(l => toLab(l as unknown as Record<string, unknown>)),
      oura: oura.map(o => ({
        date: o.date, sleepScore: o.sleepScore, totalSleepMin: o.totalSleepMin, sleepEfficiency: o.sleepEfficiency,
        readinessScore: o.readinessScore, restingHr: o.restingHr, hrvMs: o.hrvMs, steps: o.steps,
      })),
      ouraConnected: !!ouraConn,
      workouts: [...sets].map(([date, n]) => ({ date, sets: n })).sort((a, b) => a.date.localeCompare(b.date)),
      settings: { roadmapStart: settings?.roadmapStart ?? null, migratedAt: settings?.migratedAt?.toISOString() ?? null },
    };
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  });
}
