/**
 * Упражнения на время: планка, вис, «стульчик».
 *
 * У них нет ни повторов, ни веса — есть секунды. Отдельной галочки «на
 * время» в программе нет: ИИ и человек пишут это в плане («3x45-60 сек»),
 * поэтому смотрим на план, а на название — только когда план молчит.
 */

type Num = number | string | undefined | null;
type SetNumbers = { reps?: Num; weight?: Num; seconds?: Num };

/** Дольше — это уже кардио («20 мин дорожка»), а не удержание. */
const MAX_HOLD_SEC = 300;

// «3x45 сек», «3 x 45-60сек», «3x1 мин», «3 подхода по 45 с».
// Единица обязана стоять сразу за числом: «3x10, опускание 3 сек» — повторы.
// Перед «х» обязана быть цифра: иначе «отдых 2 мин» читался как «х 2 мин».
const PLAN_TIME = /(?:\d\s*[xх×*]|(?:^|\s)по)\s*(\d+)(?:\s*[-–—]\s*(\d+))?\s*(сек|sec|мин|min|с(?![а-яё])|s(?![a-z]))/i;
// «3x0:45»
const PLAN_CLOCK = /(?:\d\s*[xх×*]|(?:^|\s)по)\s*(\d+):([0-5]\d)/i;
// Весь план — время: «45 сек», «3 подхода 45 сек». Не «3 по 12, отдых 90 сек»
const BARE_TIME = /^\s*(?:\d+\s*подход\S*\s+)?(\d+)(?:\s*[-–—]\s*(\d+))?\s*(сек|sec|мин|min)/i;
const PLAN_COUNT = /\d\s*[xх×*]\s*(\d+)(?:\s*[-–—]\s*(\d+))?/i;
const PLAN_REPS = /раз(?![а-яё])|повт|reps?/i;

const HOLD_NAME = /планк|plank|стульчик|удержани|изометри|вис на (?:турник|перекладин)|(?:пассивн|м[её]ртв)\S* вис/i;
// Планка, в которой двигаются, считается повторами.
const MOVING_NAME = /касани|подъ[её]м|отжиман|подтягив|скручив|динамич|шаг|ходьб|перекат|прыж|разведен|тяг/i;

export type HoldTarget = { min: number; max: number };

function planTarget(plan: string): HoldTarget | null {
  const clock = plan.match(PLAN_CLOCK);
  if (clock) {
    const sec = Number(clock[1]) * 60 + Number(clock[2]);
    return sec > 0 ? { min: sec, max: sec } : null;
  }
  const m = plan.match(PLAN_TIME) ?? plan.match(BARE_TIME);
  if (!m) return null;
  const unit = /^м|^min/i.test(m[3]) ? 60 : 1;
  const min = Number(m[1]) * unit;
  const max = m[2] ? Number(m[2]) * unit : min;
  return min > 0 && max >= min ? { min, max } : null;
}

/** Считать ли подходы упражнения секундами. */
export function isTimedExercise(e: { name?: string; plannedSets?: string }): boolean {
  const plan = e.plannedSets ?? '';
  const target = planTarget(plan);
  if (target) return target.max <= MAX_HOLD_SEC;
  if (PLAN_REPS.test(plan)) return false;
  const name = e.name ?? '';
  return HOLD_NAME.test(name) && !MOVING_NAME.test(name);
}

/** Сколько держать по программе; null — цели в плане нет. */
export function holdTarget(e: { plannedSets?: string }): HoldTarget | null {
  const plan = e.plannedSets ?? '';
  const target = planTarget(plan);
  if (target) return target;
  // «Планка 3x45» без единицы — секунды. Маленькие числа («3x12-15»)
  // остались от плана повторами, целью их не считаем.
  const m = plan.match(PLAN_COUNT);
  if (!m || Number(m[1]) < 20) return null;
  const min = Number(m[1]);
  return { min, max: Math.max(min, Number(m[2] ?? min)) };
}

export const holdTargetText = (t: HoldTarget | null) =>
  t ? `цель ${t.min === t.max ? t.min : `${t.min}–${t.max}`} сек` : '';

/** Вес у упражнения на время бывает: «прогулка фермера 30кг 3x40 сек». */
export const planHasWeight = (plan?: string) => /\d\s*(?:кг|kg|lbs?|фунт)/i.test(plan ?? '');

/** Секунды от старта до сейчас: по часам, а не по тикам. Не больше часа. */
export const holdSeconds = (startedAt: number, now = Date.now()) =>
  Math.min(3600, Math.max(0, Math.floor((now - startedAt) / 1000)));

const n = (v: Num) => Number(v) || 0;

/** В подходе есть хоть одна цифра: вес, повторы или секунды. */
export const setHasData = (s: SetNumbers | null | undefined) =>
  !!s && (n(s.weight) > 0 || n(s.reps) > 0 || n(s.seconds) > 0);

/** Лучший отмеченный подход: по весу, затем по повторам, затем по времени. */
export function bestDoneSet<T extends SetNumbers & { completed?: boolean }>(sets: T[]): T | null {
  return sets
    .filter(s => s.completed && setHasData(s))
    .reduce<T | null>((best, s) => {
      if (!best) return s;
      const d = n(s.weight) - n(best.weight) || n(s.reps) - n(best.reps) || n(s.seconds) - n(best.seconds);
      return d > 0 ? s : best;
    }, null);
}

/** Итог подхода для свёрнутой карточки: «60 lb × 13», «22 повт», «45 сек». */
export function setResultText(s: SetNumbers): string {
  const amount = n(s.seconds) > 0 ? `${n(s.seconds)} сек` : null;
  if (n(s.weight) > 0) return `${n(s.weight)} lb × ${amount ?? n(s.reps)}`;
  return amount ?? `${n(s.reps)} повт`;
}
