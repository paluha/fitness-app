import type { HxCategory, HxKind, HxMetricSlot } from './types';

/**
 * Встроенные показатели раздела «Здоровье».
 *
 * Это только описания полей, без единого значения: данные появляются,
 * когда человек их записал. Любой показатель можно переименовать,
 * перенести в другую отметку или убрать в архив; свои добавляются рядом.
 *
 * Утренняя и вечерняя отметки собраны так, чтобы занимать меньше минуты:
 * шкалы и «да/нет» — одним касанием, числа — кнопками ±.
 */
export interface HxPreset {
  key: string;
  name: string;
  kind: HxKind;
  category: HxCategory;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  slot: HxMetricSlot;
  higherIsBetter?: boolean;
}

export const SCALE_5 = { min: 1, max: 5, step: 1 } as const;

export const HX_PRESETS: HxPreset[] = [
  // Утро
  { key: 'sleep_quality', name: 'Качество сна', kind: 'scale', category: 'sleep', ...SCALE_5, slot: 'morning', higherIsBetter: true },
  { key: 'sleep_hours', name: 'Часы сна', kind: 'number', category: 'sleep', unit: 'ч', min: 0, max: 16, step: 0.5, slot: 'morning', higherIsBetter: true },
  { key: 'cpap_hours', name: 'CPAP за ночь', kind: 'number', category: 'sleep', unit: 'ч', min: 0, max: 16, step: 0.5, slot: 'morning', higherIsBetter: true },
  { key: 'ahi', name: 'AHI', kind: 'number', category: 'sleep', unit: 'соб/ч', min: 0, max: 150, step: 0.1, slot: 'morning', higherIsBetter: false },
  { key: 'morning_erection', name: 'Утренняя эрекция', kind: 'choice', category: 'sexual', options: ['нет', 'частичная', 'полная'], min: 0, max: 2, step: 1, slot: 'morning', higherIsBetter: true },
  { key: 'energy', name: 'Энергия', kind: 'scale', category: 'wellbeing', ...SCALE_5, slot: 'both', higherIsBetter: true },

  // Вечер
  { key: 'mood', name: 'Настроение', kind: 'scale', category: 'wellbeing', ...SCALE_5, slot: 'evening', higherIsBetter: true },
  { key: 'stress', name: 'Стресс', kind: 'scale', category: 'wellbeing', ...SCALE_5, slot: 'evening', higherIsBetter: false },
  { key: 'libido', name: 'Либидо', kind: 'scale', category: 'sexual', ...SCALE_5, slot: 'evening', higherIsBetter: true },
  { key: 'sexual_activity', name: 'Был секс', kind: 'yesno', category: 'sexual', slot: 'evening' },
  { key: 'cigarettes', name: 'Сигареты', kind: 'number', category: 'nicotine', unit: 'шт', min: 0, max: 100, step: 1, slot: 'evening', higherIsBetter: false },
  { key: 'vape', name: 'Вейп / снюс', kind: 'number', category: 'nicotine', unit: 'раз', min: 0, max: 200, step: 1, slot: 'evening', higherIsBetter: false },
  { key: 'alcohol', name: 'Алкоголь', kind: 'number', category: 'other', unit: 'порц', min: 0, max: 30, step: 1, slot: 'evening', higherIsBetter: false },

  // Без отметки: записываются, когда есть что записать
  { key: 'erection_quality', name: 'Качество эрекции', kind: 'scale', category: 'sexual', ...SCALE_5, slot: null, higherIsBetter: true },
  { key: 'erection_maintenance', name: 'Удержание эрекции', kind: 'scale', category: 'sexual', ...SCALE_5, slot: null, higherIsBetter: true },
  { key: 'orgasm_quality', name: 'Качество оргазма', kind: 'scale', category: 'sexual', ...SCALE_5, slot: null, higherIsBetter: true },
  { key: 'bp', name: 'Давление', kind: 'bp', category: 'cardio', unit: 'мм рт. ст.', slot: null },
  { key: 'resting_hr', name: 'Пульс покоя', kind: 'number', category: 'cardio', unit: 'уд/мин', min: 25, max: 200, step: 1, slot: null, higherIsBetter: false },
  { key: 'hrv', name: 'HRV', kind: 'number', category: 'cardio', unit: 'мс', min: 1, max: 300, step: 1, slot: null, higherIsBetter: true },
  { key: 'spo2_min', name: 'SpO₂ минимум ночью', kind: 'number', category: 'sleep', unit: '%', min: 50, max: 100, step: 1, slot: null, higherIsBetter: true },
  { key: 'spo2', name: 'SpO₂', kind: 'number', category: 'cardio', unit: '%', min: 50, max: 100, step: 1, slot: null, higherIsBetter: true },
];

/** Подписи шкалы 1–5. */
export const SCALE_HINTS: Record<string, [string, string]> = {
  stress: ['спокойно', 'на пределе'],
  default: ['плохо', 'отлично'],
};
