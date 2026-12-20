import type { HxCategory, HxData } from '@/lib/hx/types';
import { fmtNum, labDay, metricSeries, type Series } from '@/lib/hx/stats';

/**
 * Все ряды, которые можно смотреть и сравнивать: показатели, данные Oura,
 * тренировки, анализы, препараты. У каждого — откуда он взялся.
 *
 * Сон, пульс покоя и HRV сводятся из двух источников: записанное руками
 * важнее Oura за тот же день, остальные дни берутся из Oura.
 */
export interface HxSeries {
  id: string;
  name: string;
  unit: string | null;
  category: HxCategory | 'labs' | 'meds' | 'training';
  data: Series;
  higherIsBetter: boolean | null;
  source: string;
  digits: number;
  /** Подписи вариантов: среднее показываем ближайшим словом, а не номером. */
  labels?: string[];
  /** Да/нет: среднее — доля дней с «да». */
  percent?: boolean;
}

/** Значение ряда словами: варианты — ближайшим словом, да/нет — долей дней. */
export function fmtSeries(s: HxSeries, v: number | null): string {
  if (v === null) return '—';
  if (s.percent) return `${Math.round(v * 100)}%`;
  if (s.labels?.length) {
    const i = Math.max(0, Math.min(s.labels.length - 1, Math.round(v)));
    return Math.abs(v - i) < 0.05 ? s.labels[i] : `≈ ${s.labels[i]}`;
  }
  return fmtNum(v, s.digits);
}

/** Разница, которую уже не видно при округлении, — «без изменений». */
export function isFlat(s: HxSeries, diff: number): boolean {
  if (s.percent) return Math.abs(diff) < 0.005;
  if (s.labels?.length) return Math.abs(diff) < 0.05;
  return Math.abs(diff) < 0.5 * 10 ** -s.digits;
}

const merge = (manual: Series, auto: Series) => {
  const out = new Map(auto);
  for (const [d, v] of manual) out.set(d, v);
  return new Map([...out].sort((a, b) => a[0].localeCompare(b[0])));
};

export const labKey = (name: string) => 'lab:' + name.trim().toLowerCase().replace(/\s+/g, ' ');

export function allSeries(data: HxData): HxSeries[] {
  const out: HxSeries[] = [];
  const oura = (pick: (o: HxData['oura'][number]) => number | null) =>
    new Map(data.oura.map(o => [o.date, pick(o)] as const).filter((x): x is [string, number] => x[1] !== null && x[1] !== undefined));
  const ouraSleep = oura(o => (o.totalSleepMin !== null ? o.totalSleepMin / 60 : null));
  const ouraRhr = oura(o => o.restingHr);
  const ouraHrv = oura(o => o.hrvMs);
  const used = new Set<string>();

  for (const m of data.metrics) {
    const hasData = data.entries.some(e => e.metricId === m.id);
    if (m.archived && !hasData) continue;
    if (m.kind === 'bp') {
      out.push({ id: 'bp.sys', name: 'Давление верхнее', unit: 'мм рт. ст.', category: 'cardio', data: metricSeries(m, data.entries, 'value'), higherIsBetter: false, source: 'записи', digits: 0 });
      out.push({ id: 'bp.dia', name: 'Давление нижнее', unit: 'мм рт. ст.', category: 'cardio', data: metricSeries(m, data.entries, 'value2'), higherIsBetter: false, source: 'записи', digits: 0 });
      out.push({ id: 'bp.pulse', name: 'Пульс при замере давления', unit: 'уд/мин', category: 'cardio', data: metricSeries(m, data.entries, 'value3'), higherIsBetter: null, source: 'записи', digits: 0 });
      continue;
    }
    let s = metricSeries(m, data.entries);
    let source = 'записи';
    if (m.key === 'sleep_hours' && ouraSleep.size) { s = merge(s, ouraSleep); source = 'записи и Oura'; used.add('sleep'); }
    if (m.key === 'resting_hr' && ouraRhr.size) { s = merge(s, ouraRhr); source = 'записи и Oura'; used.add('rhr'); }
    if (m.key === 'hrv' && ouraHrv.size) { s = merge(s, ouraHrv); source = 'записи и Oura'; used.add('hrv'); }
    out.push({
      id: 'm:' + m.key, name: m.name, unit: m.kind === 'scale' ? `из ${m.max ?? 5}` : m.unit, category: m.category, data: s,
      higherIsBetter: m.higherIsBetter, source, digits: m.kind === 'number' && (m.step ?? 1) < 1 ? 1 : m.kind === 'number' ? 0 : 1,
      ...(m.kind === 'choice' && m.options?.length ? { labels: m.options } : m.kind === 'yesno' ? { percent: true } : {}),
    });
  }
  if (ouraSleep.size && !used.has('sleep')) out.push({ id: 'oura.sleep', name: 'Сон (Oura)', unit: 'ч', category: 'sleep', data: ouraSleep, higherIsBetter: true, source: 'Oura', digits: 1 });
  if (ouraRhr.size && !used.has('rhr')) out.push({ id: 'oura.rhr', name: 'Пульс покоя (Oura)', unit: 'уд/мин', category: 'cardio', data: ouraRhr, higherIsBetter: false, source: 'Oura', digits: 0 });
  if (ouraHrv.size && !used.has('hrv')) out.push({ id: 'oura.hrv', name: 'HRV (Oura)', unit: 'мс', category: 'cardio', data: ouraHrv, higherIsBetter: true, source: 'Oura', digits: 0 });
  const readiness = oura(o => o.readinessScore);
  if (readiness.size) out.push({ id: 'oura.readiness', name: 'Готовность (Oura)', unit: 'из 100', category: 'sleep', data: readiness, higherIsBetter: true, source: 'Oura', digits: 0 });
  const sleepScore = oura(o => o.sleepScore);
  if (sleepScore.size) out.push({ id: 'oura.sleepScore', name: 'Оценка сна (Oura)', unit: 'из 100', category: 'sleep', data: sleepScore, higherIsBetter: true, source: 'Oura', digits: 0 });
  const steps = oura(o => o.steps);
  if (steps.size) out.push({ id: 'oura.steps', name: 'Шаги (Oura)', unit: 'шагов', category: 'other', data: steps, higherIsBetter: true, source: 'Oura', digits: 0 });

  if (data.workouts.length) {
    out.push({ id: 'workout.sets', name: 'Подходы в зале', unit: 'подходов', category: 'training', data: new Map(data.workouts.map(w => [w.date, w.sets])), higherIsBetter: null, source: 'тренировки', digits: 0 });
  }

  for (const med of data.meds) {
    const per = new Map<string, number>();
    for (const d of data.doses) {
      if (d.medId !== med.id || d.skipped || d.dose === null) continue;
      per.set(d.date, (per.get(d.date) ?? 0) + d.dose);
    }
    if (per.size) out.push({ id: 'med:' + med.id, name: `${med.name}, доза`, unit: med.unit, category: 'meds', data: per, higherIsBetter: null, source: 'журнал приёма', digits: 2 });
  }
  const sfx = new Map<string, number>();
  for (const s of data.sideEffects) sfx.set(s.date, (sfx.get(s.date) ?? 0) + 1);
  if (sfx.size) out.push({ id: 'sidefx', name: 'Побочные эффекты, случаев', unit: 'шт', category: 'meds', data: sfx, higherIsBetter: false, source: 'журнал', digits: 0 });

  const labs = new Map<string, HxSeries>();
  for (const l of data.labs) {
    const date = labDay(l.collectedAt);
    for (const mk of l.markers) {
      const v = typeof mk.value === 'number' ? mk.value : Number(String(mk.value ?? '').replace(',', '.'));
      if (!mk.name || !Number.isFinite(v)) continue;
      const id = labKey(mk.name);
      const s = labs.get(id) ?? { id, name: mk.name, unit: mk.unit ?? null, category: 'labs' as const, data: new Map(), higherIsBetter: null, source: 'анализы', digits: 2 };
      s.data.set(date, v);
      labs.set(id, s);
    }
  }
  out.push(...[...labs.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru')));
  return out;
}

export const SERIES_GROUPS: [HxSeries['category'], string][] = [
  ['wellbeing', 'Самочувствие'], ['sexual', 'Сексуальное здоровье'], ['cardio', 'Сердце и сосуды'], ['sleep', 'Сон'],
  ['nicotine', 'Никотин'], ['hormonal', 'Гормоны'], ['meds', 'Препараты'], ['labs', 'Анализы'], ['training', 'Тренировки'],
  ['body', 'Тело'], ['other', 'Другое'],
];
