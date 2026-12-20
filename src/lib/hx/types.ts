/**
 * Раздел «Здоровье» (Hx): типы, общие для сервера и экрана.
 *
 * Главное правило данных: нет записи — нет значения. Ноль в value — это
 * настоящий ответ («сигарет 0», «утренней эрекции нет»), а не пропуск.
 */

export type HxSlot = 'morning' | 'evening';
export type HxMetricSlot = HxSlot | 'both' | null;
export type HxKind = 'scale' | 'number' | 'yesno' | 'choice' | 'bp';
export type HxCategory = 'wellbeing' | 'sexual' | 'cardio' | 'sleep' | 'nicotine' | 'hormonal' | 'body' | 'other';

export interface HxMetric {
  id: string;
  key: string;
  name: string;
  unit: string | null;
  kind: HxKind;
  category: HxCategory;
  min: number | null;
  max: number | null;
  step: number | null;
  options: string[] | null;
  slot: HxMetricSlot;
  higherIsBetter: boolean | null;
  sortOrder: number;
  archived: boolean;
  builtIn: boolean;
}

export interface HxEntry {
  id: string;
  metricId: string;
  date: string;
  at: string;
  slot: HxSlot | null;
  value: number | null;
  value2: number | null;
  value3: number | null;
  text: string | null;
  source: string;
  note: string | null;
}

export interface HxCheckin { id: string; date: string; slot: HxSlot; completedAt: string; note: string | null }

export type HxSchedule =
  | { type: 'daily' }
  | { type: 'weekly'; days: number[] }      // 1 — пн … 7 — вс
  | { type: 'interval'; everyDays: number } // раз в N дней от startedAt
  | { type: 'asNeeded' };

export type HxMedKind = 'testosterone' | 'hcg' | 'tadalafil' | 'b12' | 'custom';

export interface HxMed {
  id: string;
  name: string;
  kind: HxMedKind;
  form: string | null;
  route: string | null;
  dose: number | null;
  unit: string | null;
  schedule: HxSchedule;
  remindAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  note: string | null;
  archived: boolean;
  sortOrder: number;
}

export interface HxMedChange { id: string; medId: string; date: string; dose: number | null; unit: string | null; schedule: HxSchedule; note: string | null }

export interface HxDose {
  id: string;
  medId: string;
  at: string;
  date: string;
  dose: number | null;
  unit: string | null;
  site: string | null;
  skipped: boolean;
  note: string | null;
}

export interface HxSideEffect { id: string; medId: string | null; at: string; date: string; effect: string; severity: number | null; note: string | null }

export type HxTaskStatus = 'todo' | 'scheduled' | 'done' | 'skipped';
export type HxPriority = 'high' | 'medium' | 'low';

export interface HxTask {
  id: string;
  title: string;
  category: string;
  priority: HxPriority;
  status: HxTaskStatus;
  dueDate: string | null;
  appointmentAt: string | null;
  doctor: string | null;
  place: string | null;
  result: string | null;
  followUp: string | null;
  completedAt: string | null;
  sortOrder: number;
}

export interface HxReview { id: string; day: number; notes: string; updatedAt: string }

export interface HxLabMarker { name: string; value: number | string | null; unit?: string | null; refLow?: number | null; refHigh?: number | null; flag?: string | null }

export interface HxLab {
  id: string;
  panelName: string | null;
  lab: string | null;
  collectedAt: string;
  markers: HxLabMarker[];
  notes: string | null;
  timingHours: number | null;
  timingNote: string | null;
  files: { id: string; name: string; mimeType: string; size: number }[];
}

/** Дневные данные Oura — читаются как есть, не копируются. */
export interface HxOuraDay {
  date: string;
  sleepScore: number | null;
  totalSleepMin: number | null;
  sleepEfficiency: number | null;
  readinessScore: number | null;
  restingHr: number | null;
  hrvMs: number | null;
  steps: number | null;
}

/** Тренировки из журнала приложения: был ли зал и сколько подходов. */
export interface HxWorkoutDay { date: string; sets: number }

export interface HxSettings { roadmapStart: string | null; migratedAt: string | null }

export interface HxData {
  today: string;
  timezone: string;
  metrics: HxMetric[];
  entries: HxEntry[];
  checkins: HxCheckin[];
  meds: HxMed[];
  medChanges: HxMedChange[];
  doses: HxDose[];
  sideEffects: HxSideEffect[];
  tasks: HxTask[];
  reviews: HxReview[];
  labs: HxLab[];
  oura: HxOuraDay[];
  ouraConnected: boolean;
  workouts: HxWorkoutDay[];
  settings: HxSettings;
}

export const SLOT_NAMES: Record<HxSlot, string> = { morning: 'Утро', evening: 'Вечер' };

export const CATEGORY_NAMES: Record<HxCategory, string> = {
  wellbeing: 'Самочувствие', sexual: 'Сексуальное здоровье', cardio: 'Сердце и сосуды',
  sleep: 'Сон', nicotine: 'Никотин', hormonal: 'Гормоны', body: 'Тело', other: 'Другое',
};

export const MED_KIND_NAMES: Record<HxMedKind, string> = {
  testosterone: 'Тестостерон', hcg: 'ХГЧ', tadalafil: 'Тадалафил', b12: 'B12', custom: 'Свой',
};

export const TASK_STATUS_NAMES: Record<HxTaskStatus, string> = {
  todo: 'Сделать', scheduled: 'Записан', done: 'Готово', skipped: 'Не нужно',
};

export const PRIORITY_NAMES: Record<HxPriority, string> = { high: 'Важно', medium: 'Обычно', low: 'Когда-нибудь' };

export type ReportSection = 'summary' | 'bp' | 'entries' | 'meds' | 'fx' | 'labs' | 'roadmap' | 'oura';
export const REPORT_SECTION_NAMES: Record<ReportSection, string> = {
  summary: 'Сводка показателей', bp: 'Давление', entries: 'Отметки и показатели', oura: 'Oura',
  meds: 'Препараты', fx: 'Побочные эффекты', labs: 'Анализы', roadmap: 'План обследований',
};

export const TASK_CATEGORY_NAMES: Record<string, string> = {
  cardio: 'Сердце и сосуды', hormonal: 'Гормоны', sleep: 'Сон', sexual: 'Сексуальное здоровье', blood: 'Кровь', general: 'Общее',
};

/** Ближайшие дни приёма препарата с напоминанием — для Планера и Telegram. */
export interface MedPlanRow { id: string; name: string; dose: string; remindAt: string; dates: string[]; takenToday: boolean }
