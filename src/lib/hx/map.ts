import type {
  HxCheckin, HxDose, HxEntry, HxLab, HxLabMarker, HxMed, HxMedChange, HxMetric, HxReview, HxSchedule, HxSideEffect, HxTask,
} from './types';

/** Строки базы → то, что уходит на экран: даты строками, JSON — типами. */

type Row = Record<string, unknown>;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);

export const toMetric = (m: Row): HxMetric => ({
  id: m.id as string, key: m.key as string, name: m.name as string, unit: (m.unit as string) ?? null,
  kind: m.kind as HxMetric['kind'], category: m.category as HxMetric['category'],
  min: (m.min as number) ?? null, max: (m.max as number) ?? null, step: (m.step as number) ?? null,
  options: Array.isArray(m.options) ? (m.options as string[]) : null,
  slot: (m.slot as HxMetric['slot']) ?? null, higherIsBetter: (m.higherIsBetter as boolean) ?? null,
  sortOrder: (m.sortOrder as number) ?? 0, archived: !!m.archived, builtIn: !!m.builtIn,
});

export const toEntry = (e: Row): HxEntry => ({
  id: e.id as string, metricId: e.metricId as string, date: e.date as string, at: iso(e.at)!,
  slot: (e.slot as HxEntry['slot']) ?? null, value: (e.value as number) ?? null, value2: (e.value2 as number) ?? null,
  value3: (e.value3 as number) ?? null, text: (e.text as string) ?? null, source: (e.source as string) ?? 'manual',
  note: e.note ? String(e.note).replace(/\s*\[legacy:[^\]]+\]/g, '') || null : null,
});

export const toCheckin = (c: Row): HxCheckin => ({
  id: c.id as string, date: c.date as string, slot: c.slot as HxCheckin['slot'], completedAt: iso(c.completedAt)!, note: (c.note as string) ?? null,
});

export const toMed = (m: Row): HxMed => ({
  id: m.id as string, name: m.name as string, kind: m.kind as HxMed['kind'], form: (m.form as string) ?? null,
  route: (m.route as string) ?? null, dose: (m.dose as number) ?? null, unit: (m.unit as string) ?? null,
  schedule: (m.schedule as HxSchedule) ?? { type: 'daily' }, remindAt: (m.remindAt as string) ?? null,
  startedAt: (m.startedAt as string) ?? null, endedAt: (m.endedAt as string) ?? null, note: (m.note as string) ?? null,
  archived: !!m.archived, sortOrder: (m.sortOrder as number) ?? 0,
});

export const toMedChange = (c: Row): HxMedChange => ({
  id: c.id as string, medId: c.medId as string, date: c.date as string, dose: (c.dose as number) ?? null,
  unit: (c.unit as string) ?? null, schedule: (c.schedule as HxSchedule) ?? { type: 'daily' }, note: (c.note as string) ?? null,
});

export const toDose = (d: Row): HxDose => ({
  id: d.id as string, medId: d.medId as string, at: iso(d.at)!, date: d.date as string, dose: (d.dose as number) ?? null,
  unit: (d.unit as string) ?? null, site: (d.site as string) ?? null, skipped: !!d.skipped, note: (d.note as string) ?? null,
});

export const toSideEffect = (s: Row): HxSideEffect => ({
  id: s.id as string, medId: (s.medId as string) ?? null, at: iso(s.at)!, date: s.date as string, effect: s.effect as string,
  severity: (s.severity as number) ?? null, note: s.note ? String(s.note).replace(/\s*\[legacy:[^\]]+\]/g, '') || null : null,
});

export const toTask = (t: Row): HxTask => ({
  id: t.id as string, title: t.title as string, category: t.category as string, priority: t.priority as HxTask['priority'],
  status: t.status as HxTask['status'], dueDate: (t.dueDate as string) ?? null, appointmentAt: iso(t.appointmentAt),
  doctor: (t.doctor as string) ?? null, place: (t.place as string) ?? null, result: (t.result as string) ?? null,
  followUp: (t.followUp as string) ?? null, completedAt: iso(t.completedAt), sortOrder: (t.sortOrder as number) ?? 0,
});

export const toReview = (r: Row): HxReview => ({ id: r.id as string, day: r.day as number, notes: r.notes as string, updatedAt: iso(r.updatedAt)! });

export const toLab = (l: Row): HxLab => ({
  id: l.id as string, panelName: (l.panelName as string) ?? null, lab: (l.lab as string) ?? null, collectedAt: iso(l.collectedAt)!,
  markers: Array.isArray(l.markers) ? (l.markers as HxLabMarker[]) : [], notes: (l.notes as string) ?? null,
  timingHours: (l.timingHours as number) ?? null, timingNote: (l.timingNote as string) ?? null,
  files: Array.isArray(l.files) ? (l.files as HxLab['files']) : [],
});
