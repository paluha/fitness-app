import type { HxData, HxDose, HxEntry, HxLab, HxLabMarker, HxMed, HxMetric, HxSchedule } from './types';

/**
 * Расчёты раздела «Здоровье».
 *
 * Пропуск — это пропуск: день без записи в ряд не попадает, средние и
 * связи считаются только по записанным дням, и рядом всегда стоит n —
 * сколько дней на самом деле легло в расчёт.
 */

// ── Даты (YYYY-MM-DD, без поясов: день — это день) ─────────────────────
const D = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
export const addDays = (ymd: string, n: number) => new Date(D(ymd).getTime() + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((D(b).getTime() - D(a).getTime()) / 864e5);
export const isoDow = (ymd: string) => ((D(ymd).getUTCDay() + 6) % 7) + 1; // 1 — пн
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const fmtDay = (ymd: string, year = false) =>
  D(ymd).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC', ...(year ? { year: 'numeric' } : {}) }).replace(/\s*г\.$/, '').replace('.', '');
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
export const fmtNum = (n: number | null | undefined, digits = 1) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const r = Math.round(n * 10 ** digits) / 10 ** digits;
  return String(r).replace('.', ',');
};
export function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

// ── Ряды по дням ─────────────────────────────────────────────────────────
export type Series = Map<string, number>; // день → значение (только записанные дни)

/**
 * Дневной ряд показателя. Несколько записей за день — среднее (давление
 * мерили дважды), у «был секс» и сигарет — сумма за день… кроме случаев,
 * когда число — итог дня из отметки: тогда записи одна.
 */
export function metricSeries(metric: HxMetric, entries: HxEntry[], part: 'value' | 'value2' | 'value3' = 'value'): Series {
  const acc = new Map<string, number[]>();
  for (const e of entries) {
    if (e.metricId !== metric.id) continue;
    const v = e[part];
    if (v === null || v === undefined) continue;
    const list = acc.get(e.date) ?? [];
    list.push(v);
    acc.set(e.date, list);
  }
  const sumKinds = metric.kind === 'number' && /^(cigarettes|vape|alcohol)$/.test(metric.key);
  const out: Series = new Map();
  for (const [d, list] of [...acc].sort((a, b) => a[0].localeCompare(b[0]))) {
    out.set(d, sumKinds ? list.reduce((s, x) => s + x, 0) : list.reduce((s, x) => s + x, 0) / list.length);
  }
  return out;
}

export const sliceSeries = (s: Series, from: string, to: string): Series =>
  new Map([...s].filter(([d]) => d >= from && d <= to));

export function summary(s: Series) {
  const vals = [...s.values()];
  const n = vals.length;
  if (!n) return { n, mean: null as number | null, min: null as number | null, max: null as number | null, sd: null as number | null, last: null as number | null, lastDate: null as string | null };
  const mean = vals.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null;
  const lastDate = [...s.keys()].sort().pop()!;
  return { n, mean, min: Math.min(...vals), max: Math.max(...vals), sd, last: s.get(lastDate)!, lastDate };
}

/** Среднее за окно из `days` дней, заканчивающееся `to`, и сколько дней с данными. */
export function windowMean(s: Series, to: string, days: number) {
  return summary(sliceSeries(s, addDays(to, -(days - 1)), to));
}

// ── Связь двух показателей ───────────────────────────────────────────────
function ranks(xs: number[]): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
    i = j + 1;
  }
  return r;
}

function pearson(a: number[], b: number[]) {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : null;
}

/** Двусторонний p для коэффициента корреляции через t-распределение (приближение). */
function pValue(r: number, n: number) {
  if (n < 4 || Math.abs(r) >= 1) return Math.abs(r) >= 1 && n >= 4 ? 0 : null;
  const t = Math.abs(r) * Math.sqrt((n - 2) / (1 - r * r));
  const df = n - 2;
  // Регуляризованная неполная бета-функция I_x(df/2, 1/2), x = df/(df+t²)
  const x = df / (df + t * t);
  return Math.min(1, incBeta(x, df / 2, 0.5));
}
function lnGamma(z: number): number {
  const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  z -= 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < 8; i++) x += g[i] / (z + i + 1);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function incBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(x, a, b)) / a;
  return 1 - (bt * betacf(1 - x, b, a)) / b;
}
function betacf(x: number, a: number, b: number) {
  let c = 1, d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a - 1 + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-7) break;
  }
  return h;
}

export interface Association {
  n: number;           // дней, где есть оба значения
  rho: number | null;  // ранговая корреляция Спирмена
  p: number | null;
  lag: number;         // B сдвинут на lag дней позже A
  strength: 'нет данных' | 'мало данных' | 'не видно' | 'слабая' | 'умеренная' | 'сильная';
}

/**
 * Связь A и B по дням (Спирмен). lag = 1: «A сегодня — B завтра».
 * Это совпадение во времени, а не причина — экран так и пишет.
 */
export function associate(a: Series, b: Series, lag = 0): Association {
  const xs: number[] = [], ys: number[] = [];
  for (const [d, x] of a) {
    const y = b.get(addDays(d, lag));
    if (y !== undefined) { xs.push(x); ys.push(y); }
  }
  const n = xs.length;
  if (n === 0) return { n, rho: null, p: null, lag, strength: 'нет данных' };
  if (n < 8) return { n, rho: null, p: null, lag, strength: 'мало данных' };
  const rho = pearson(ranks(xs), ranks(ys));
  if (rho === null) return { n, rho: null, p: null, lag, strength: 'не видно' };
  const p = pValue(rho, n);
  const ar = Math.abs(rho);
  const strength = p !== null && p >= 0.05 ? 'не видно' : ar < 0.3 ? 'слабая' : ar < 0.5 ? 'умеренная' : 'сильная';
  return { n, rho, p, lag, strength };
}

/** До и после даты: средние окон одинаковой длины и сколько дней в каждом. */
export function beforeAfter(s: Series, pivot: string, days: number) {
  return {
    before: summary(sliceSeries(s, addDays(pivot, -days), addDays(pivot, -1))),
    after: summary(sliceSeries(s, pivot, addDays(pivot, days - 1))),
  };
}

// ── Препараты ────────────────────────────────────────────────────────────
export function scheduleText(s: HxSchedule): string {
  switch (s.type) {
    case 'daily': return 'каждый день';
    case 'asNeeded': return 'по необходимости';
    case 'interval': return s.everyDays === 1 ? 'каждый день' : `раз в ${s.everyDays} ${plural(s.everyDays, 'день', 'дня', 'дней')}`;
    case 'weekly': {
      const names = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
      return s.days.length === 7 ? 'каждый день' : s.days.map(d => names[d - 1]).join(', ');
    }
  }
}

/** Положен ли приём в этот день по схеме. */
export function dueOn(med: HxMed, ymd: string, doses: HxDose[]): boolean {
  if (med.archived || (med.startedAt && ymd < med.startedAt) || (med.endedAt && ymd > med.endedAt)) return false;
  const s = med.schedule;
  if (s.type === 'daily') return true;
  if (s.type === 'weekly') return s.days.includes(isoDow(ymd));
  if (s.type === 'interval') {
    // От последнего настоящего приёма до этого дня; если приёмов нет — от начала.
    const last = doses.filter(d => d.medId === med.id && !d.skipped && d.date < ymd).map(d => d.date).sort().pop();
    const base = last ?? med.startedAt;
    return base ? daysBetween(base, ymd) >= s.everyDays : true;
  }
  return false;
}

export const dosesOn = (medId: string, ymd: string, doses: HxDose[]) => doses.filter(d => d.medId === medId && d.date === ymd);

/** Сколько часов прошло от последнего укола тестостерона до момента. */
// ── Анализ и укол ────────────────────────────────────────────────────────
/**
 * День сдачи анализа. В «Анализах» дата хранится без времени (полночь UTC),
 * поэтому берём её как есть, без перевода в часовой пояс — иначе в Нью-Йорке
 * анализ уехал бы на день раньше.
 */
export const labDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : String(iso).slice(0, 10);
};

/** Значение показателя анализа числом; «<5», «отр.» и пустое — не число. */
export const markerNum = (v: HxLabMarker['value']) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(',', '.').trim();
  const n = Number(t);
  return t !== '' && Number.isFinite(n) ? n : null;
};
/** Вне референса: отметка лаборатории, а без неё — сравнение с её же границами. */
export function markerFlag(m: HxLabMarker): 'high' | 'low' | null {
  if (m.flag === 'high' || m.flag === 'low') return m.flag;
  const n = markerNum(m.value);
  if (n === null) return null;
  if (m.refHigh != null && n > m.refHigh) return 'high';
  if (m.refLow != null && n < m.refLow) return 'low';
  return null;
}
export function markerFlagText(m: HxLabMarker) {
  const f = markerFlag(m);
  return f === 'high' ? 'выше референса' : f === 'low' ? 'ниже референса' : '';
}
export const markerRef = (m: HxLabMarker) =>
  m.refLow != null && m.refHigh != null ? `${fmtNum(m.refLow, 2)}–${fmtNum(m.refHigh, 2)}` : m.refLow != null ? `от ${fmtNum(m.refLow, 2)}` : m.refHigh != null ? `до ${fmtNum(m.refHigh, 2)}` : '';

export interface LabTiming { manual: boolean; hours: number | null; days: number | null; note: string | null }

/**
 * Когда сдан анализ относительно укола тестостерона.
 * Указанное вручную важнее журнала. Время сдачи в анализах не хранится,
 * поэтому по журналу считаем только дни: укол в пн, анализ в чт — 3 дня.
 */
export function labTiming(data: Pick<HxData, 'meds' | 'doses'>, lab: Pick<HxLab, 'collectedAt' | 'timingHours' | 'timingNote'>): LabTiming | null {
  if (lab.timingHours !== null) return { manual: true, hours: lab.timingHours, days: null, note: lab.timingNote };
  const ids = new Set(data.meds.filter(m => m.kind === 'testosterone').map(m => m.id));
  if (!ids.size) return null;
  const day = labDay(lab.collectedAt);
  const last = data.doses.filter(d => ids.has(d.medId) && !d.skipped && d.date <= day).map(d => d.date).sort().pop();
  if (!last) return null;
  return { manual: false, hours: null, days: daysBetween(last, day), note: lab.timingNote };
}

export function labTimingText(data: Pick<HxData, 'meds' | 'doses'>, lab: Pick<HxLab, 'collectedAt' | 'timingHours' | 'timingNote'>): string | null {
  const t = labTiming(data, lab);
  if (!t) return null;
  const note = t.note ? ` — ${t.note}` : '';
  if (t.manual) {
    const h = t.hours!;
    return `через ${h < 72 ? `${fmtNum(h, h < 10 ? 1 : 0)} ч` : `${fmtNum(h / 24, 1)} дн.`} после укола (указано вручную)${note}`;
  }
  if (t.days === 0) return `в день укола (по журналу)${note}`;
  return `через ${t.days} ${plural(t.days!, 'день', 'дня', 'дней')} после укола (по журналу)${note}`;
}

export function doseText(dose: number | null, unit: string | null) {
  return dose === null ? '' : `${fmtNum(dose, 2)}${unit ? ' ' + unit : ''}`;
}

// ── Значение показателя словами ──────────────────────────────────────────
export function valueText(m: HxMetric, e: Pick<HxEntry, 'value' | 'value2' | 'value3' | 'text'>): string {
  if (m.kind === 'bp') {
    if (e.value === null) return e.text ?? '—';
    return `${fmtNum(e.value, 0)}/${fmtNum(e.value2, 0)}${e.value3 !== null ? ` · пульс ${fmtNum(e.value3, 0)}` : ''}`;
  }
  if (e.value === null) return e.text ?? '—';
  if (m.kind === 'yesno') return e.value ? 'да' : 'нет';
  if (m.kind === 'choice') return m.options?.[e.value] ?? String(e.value);
  if (m.kind === 'scale') return `${fmtNum(e.value, 1)} из ${m.max ?? 5}`;
  return `${fmtNum(e.value, 2)}${m.unit ? ' ' + m.unit : ''}`;
}
