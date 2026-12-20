import fs from 'fs/promises';
import path from 'path';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { prisma } from '@/lib/prisma';
import { toDose, toEntry, toLab, toMed, toMedChange, toMetric, toReview, toSideEffect, toTask } from './map';
import { addDays, daysBetween, doseText, fmtNum, labDay, labTimingText, markerFlagText, markerRef, metricSeries, scheduleText, summary, valueText, type Series } from './stats';
import { REPORT_SECTION_NAMES, TASK_STATUS_NAMES, type HxData, type HxEntry, type HxLab, type HxMetric, type ReportSection } from './types';
import { allSeries } from '@/components/hx/series';

/**
 * Отчёт раздела «Здоровье» за период: PDF для врача и CSV для таблиц.
 * Только записи человека: никаких выводов, диагнозов и подсказок по дозам.
 * Дни без записей в таблицах просто отсутствуют — нулями не становятся.
 */

export type Section = ReportSection;
export const SECTION_NAMES = REPORT_SECTION_NAMES;

interface ReportData {
  name: string;
  tz: string;
  from: string;
  to: string;
  hx: HxData;
}

const dmy = (ymd: string) => `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.${ymd.slice(0, 4)}`;
const hm = (iso: string, tz: string) => {
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)); } catch { return iso.slice(11, 16); }
};
const ymdIn = (iso: string, tz: string) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso)); } catch { return iso.slice(0, 10); }
};

export async function loadReport(userId: string, from: string, to: string): Promise<ReportData> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, firstName: true, lastName: true, timezone: true } });
  const tz = user?.timezone || 'America/New_York';
  // Анализы и уколы — с запасом назад: время после укола считается от прошлого укола
  const histFrom = new Date(new Date(`${from}T00:00:00Z`).getTime() - 60 * 864e5);
  const [metrics, entries, meds, medChanges, doses, sideEffects, labs, oura, tasks, reviews] = await Promise.all([
    prisma.hxMetric.findMany({ where: { userId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.hxEntry.findMany({ where: { userId, date: { gte: from, lte: to } }, orderBy: { at: 'asc' } }),
    prisma.hxMed.findMany({ where: { userId }, orderBy: [{ archived: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.hxMedChange.findMany({ where: { userId }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    prisma.hxDose.findMany({ where: { userId, at: { gte: histFrom }, date: { lte: to } }, orderBy: { at: 'asc' } }),
    prisma.hxSideEffect.findMany({ where: { userId, date: { gte: from, lte: to } }, orderBy: { at: 'asc' } }),
    prisma.labResult.findMany({
      where: { userId, collectedAt: { gte: new Date(`${addDays(from, -1)}T00:00:00Z`), lte: new Date(`${addDays(to, 1)}T23:59:59Z`) } },
      orderBy: { collectedAt: 'asc' },
    }),
    prisma.ouraDaily.findMany({ where: { userId, date: { gte: from, lte: to } }, orderBy: { date: 'asc' } }),
    prisma.hxTask.findMany({ where: { userId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.hxReview.findMany({ where: { userId }, orderBy: { day: 'asc' } }),
  ]);
  const labRows = labs.map(l => toLab(l as unknown as Record<string, unknown>)).filter(l => {
    const d = labDay(l.collectedAt);
    return d >= from && d <= to;
  });
  const hx: HxData = {
    today: to, timezone: tz,
    metrics: metrics.map(toMetric), entries: entries.map(toEntry), checkins: [],
    meds: meds.map(toMed), medChanges: medChanges.map(toMedChange), doses: doses.map(toDose), sideEffects: sideEffects.map(toSideEffect),
    tasks: tasks.map(toTask), reviews: reviews.map(toReview), labs: labRows,
    oura: oura.map(o => ({ date: o.date, totalSleepMin: o.totalSleepMin, sleepEfficiency: o.sleepEfficiency, restingHr: o.restingHr, hrvMs: o.hrvMs, readinessScore: o.readinessScore, sleepScore: o.sleepScore, steps: o.steps })),
    workouts: [], settings: { roadmapStart: null, migratedAt: null }, ouraConnected: oura.length > 0,
  };
  const name = user?.name || [user?.firstName, user?.lastName].filter(Boolean).join(' ') || '';
  return { name, tz, from, to, hx };
}

const labTiming = (d: ReportData, l: HxLab) => labTimingText(d.hx, l) ?? '';

const entryText = (m: HxMetric, e: HxEntry) => valueText(m, e);

// ── CSV ──────────────────────────────────────────────────────────────────

export function buildCsv(d: ReportData, sections: Section[]): string {
  const rows: (string | number | null | undefined)[][] = [['Раздел', 'Дата', 'Время', 'Показатель', 'Значение', 'Значение 2', 'Значение 3', 'Ед.', 'Текст', 'Заметка']];
  const { hx, tz } = d;
  const metric = new Map(hx.metrics.map(m => [m.id, m]));
  const medName = new Map(hx.meds.map(m => [m.id, m.name]));
  const total = daysBetween(d.from, d.to) + 1;
  const has = (s: Section) => sections.includes(s);

  if (has('summary')) {
    for (const s of allSeries(hx).filter(x => !x.id.startsWith('lab:'))) {
      const sm = summary(sliceRange(s.data, d.from, d.to));
      if (!sm.n) continue;
      rows.push(['Сводка', '', '', s.name, round(sm.mean), round(sm.min), round(sm.max), s.unit, `${sm.n} из ${total} дн. с записями`, s.source]);
    }
  }
  for (const e of hx.entries) {
    const m = metric.get(e.metricId);
    if (!m) continue;
    if (m.kind === 'bp') {
      if (has('bp')) rows.push(['Давление', e.date, hm(e.at, tz), m.name, e.value, e.value2, e.value3, 'мм рт. ст.', '', e.note]);
    } else if (has('entries')) {
      const label = m.kind === 'choice' && e.value !== null ? m.options?.[e.value] ?? '' : m.kind === 'yesno' && e.value !== null ? (e.value ? 'да' : 'нет') : e.text ?? '';
      rows.push(['Отметки и показатели', e.date, hm(e.at, tz), m.name, e.value, null, null, m.kind === 'scale' ? `из ${m.max ?? 5}` : m.unit, label, e.note]);
    }
  }
  if (has('oura')) {
    for (const o of hx.oura) {
      const add = (name: string, v: number | null, unit: string) => { if (v !== null && v !== undefined) rows.push(['Oura', o.date, '', name, v, null, null, unit, '', '']); };
      add('Сон', o.totalSleepMin !== null ? Math.round(o.totalSleepMin / 6) / 10 : null, 'ч');
      add('Пульс покоя', o.restingHr, 'уд/мин'); add('HRV', o.hrvMs, 'мс'); add('Готовность', o.readinessScore, 'из 100'); add('Шаги', o.steps, 'шагов');
    }
  }
  if (has('meds')) {
    for (const c of hx.medChanges.filter(c => c.date >= d.from && c.date <= d.to)) {
      rows.push(['Препараты: схема', c.date, '', medName.get(c.medId) ?? '', c.dose, null, null, c.unit, scheduleText(c.schedule), c.note]);
    }
    for (const x of hx.doses.filter(x => x.date >= d.from && x.date <= d.to)) {
      rows.push(['Препараты: приём', x.date, hm(x.at, tz), medName.get(x.medId) ?? '', x.skipped ? null : x.dose, null, null, x.unit, x.skipped ? 'пропуск' : x.site ?? '', x.note]);
    }
  }
  if (has('fx')) {
    for (const s of hx.sideEffects) rows.push(['Побочные эффекты', s.date, hm(s.at, tz), s.effect, s.severity, null, null, 'сила 1–3', s.medId ? medName.get(s.medId) ?? '' : '', s.note]);
  }
  if (has('labs')) {
    for (const l of hx.labs) {
      const date = labDay(l.collectedAt);
      const info = [l.panelName, l.lab, labTiming(d, l)].filter(Boolean).join('; ');
      for (const m of l.markers) rows.push(['Анализы', date, '', m.name, typeof m.value === 'number' ? m.value : null, m.refLow ?? null, m.refHigh ?? null, m.unit, [typeof m.value === 'string' ? m.value : '', markerFlagText(m)].filter(Boolean).join('; '), info]);
    }
  }
  if (has('roadmap')) {
    for (const t of hx.tasks) {
      const when = t.appointmentAt ? ymdIn(t.appointmentAt, tz) : t.dueDate ?? '';
      rows.push(['План обследований', when, t.appointmentAt ? hm(t.appointmentAt, tz) : '', t.title, null, null, null, '', TASK_STATUS_NAMES[t.status], [t.doctor, t.place, t.result, t.followUp].filter(Boolean).join('; ')]);
    }
  }
  const cell = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM — чтобы Excel узнал кириллицу
  return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const round = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
function sliceRange(s: Series, from: string, to: string): Series {
  return new Map([...s].filter(([d]) => d >= from && d <= to));
}

// ── PDF ──────────────────────────────────────────────────────────────────

const A4 = { w: 595.28, h: 841.89 };
const M = 40;
const INK = rgb(0.1, 0.09, 0.07), MUTED = rgb(0.5, 0.47, 0.43), LINE = rgb(0.9, 0.88, 0.84), ACCENT = rgb(0.71, 0.33, 0.2), BLUE = rgb(0.25, 0.38, 0.57);

/** Символы вне шрифта (эмодзи) убираем — иначе в PDF пустые квадраты. */
const clean = (s: string) => s.replace(/[\u{10000}-\u{10FFFF}]/gu, '').replace(/[​-‏️]/g, '');

class Doc {
  page!: PDFPage;
  y = 0;
  n = 0;
  constructor(public pdf: PDFDocument, public font: PDFFont, public bold: PDFFont, public foot: string) {}

  addPage() {
    this.page = this.pdf.addPage([A4.w, A4.h]);
    this.n++;
    this.y = A4.h - M;
    this.page.drawText(clean(`${this.foot} · стр. ${this.n}`), { x: M, y: 22, size: 7.5, font: this.font, color: MUTED });
  }
  need(h: number) { if (this.y - h < M + 14) this.addPage(); }
  wrap(text: string, size: number, width: number, f = this.font): string[] {
    const out: string[] = [];
    for (const para of clean(text).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const t = line ? `${line} ${word}` : word;
        if (f.widthOfTextAtSize(t, size) <= width) { line = t; continue; }
        if (line) out.push(line);
        // слово длиннее строки — режем по буквам
        let w = word;
        while (f.widthOfTextAtSize(w, size) > width && w.length > 1) {
          let k = w.length;
          while (k > 1 && f.widthOfTextAtSize(w.slice(0, k), size) > width) k--;
          out.push(w.slice(0, k));
          w = w.slice(k);
        }
        line = w;
      }
      out.push(line);
    }
    return out;
  }
  text(s: string, { size = 9.5, bold = false, color = INK, gap = 3, x = M, width = A4.w - 2 * M } = {}) {
    const f = bold ? this.bold : this.font;
    for (const line of this.wrap(s, size, width, f)) {
      this.need(size + gap);
      this.page.drawText(line, { x, y: this.y - size, size, font: f, color });
      this.y -= size + gap;
    }
  }
  heading(s: string) {
    this.need(40);
    this.y -= 10;
    this.text(s, { size: 13, bold: true });
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4.w - M, y: this.y }, thickness: 0.6, color: LINE });
    this.y -= 6;
  }
  table(cols: { title: string; w: number; right?: boolean }[], rows: string[][], size = 8) {
    const total = cols.reduce((a, c) => a + c.w, 0);
    const widths = cols.map(c => (c.w / total) * (A4.w - 2 * M));
    const pad = 3;
    const drawRow = (cells: string[], bold: boolean) => {
      const f = bold ? this.bold : this.font;
      const lines = cells.map((c, i) => this.wrap(c ?? '', size, widths[i] - 2 * pad, f));
      const h = Math.max(...lines.map(l => l.length)) * (size + 2) + 2 * pad;
      if (this.y - h < M + 14) { this.addPage(); if (!bold) drawRow(cols.map(c => c.title), true); }
      let x = M;
      lines.forEach((ls, i) => {
        ls.forEach((ln, j) => {
          const tw = f.widthOfTextAtSize(ln, size);
          this.page.drawText(ln, { x: cols[i].right ? x + widths[i] - pad - tw : x + pad, y: this.y - pad - size - j * (size + 2) + 1, size, font: f, color: bold ? MUTED : INK });
        });
        x += widths[i];
      });
      this.y -= h;
      this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4.w - M, y: this.y }, thickness: 0.4, color: LINE });
    };
    drawRow(cols.map(c => c.title), true);
    for (const r of rows) drawRow(r, false);
    this.y -= 6;
  }
  /** Линия по дням; дни без записей — разрыв (не ноль), точки — каждая запись. */
  chart(from: string, to: string, series: { name: string; color: ReturnType<typeof rgb>; data: Series }[], height = 120) {
    const pts = series.flatMap(s => [...s.data].filter(([d]) => d >= from && d <= to).map(([, v]) => v));
    if (!pts.length) return;
    this.need(height + 30);
    const x0 = M + 30, x1 = A4.w - M, yTop = this.y - 6, yBot = this.y - height;
    let lo = Math.min(...pts), hi = Math.max(...pts);
    if (lo === hi) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.1; lo -= pad; hi += pad;
    const span = Math.max(1, daysBetween(from, to));
    const X = (d: string) => x0 + ((x1 - x0) * daysBetween(from, d)) / span;
    const Y = (v: number) => yBot + ((yTop - yBot) * (v - lo)) / (hi - lo);
    for (const f of [0, 0.5, 1]) {
      const v = lo + (hi - lo) * f, yy = Y(v);
      this.page.drawLine({ start: { x: x0, y: yy }, end: { x: x1, y: yy }, thickness: 0.4, color: LINE });
      const t = fmtNum(v, Math.abs(hi - lo) < 10 ? 1 : 0);
      this.page.drawText(t, { x: x0 - 4 - this.font.widthOfTextAtSize(t, 7), y: yy - 2.5, size: 7, font: this.font, color: MUTED });
    }
    for (const d of [from, addDays(from, Math.round(span / 2)), to]) {
      const t = dmy(d).slice(0, 5);
      this.page.drawText(t, { x: X(d) - this.font.widthOfTextAtSize(t, 7) / 2, y: yBot - 10, size: 7, font: this.font, color: MUTED });
    }
    for (const s of series) {
      const p = [...s.data].filter(([d]) => d >= from && d <= to).sort((a, b) => a[0].localeCompare(b[0]));
      p.forEach(([d, v], i) => {
        if (i > 0 && daysBetween(p[i - 1][0], d) <= 3) this.page.drawLine({ start: { x: X(p[i - 1][0]), y: Y(p[i - 1][1]) }, end: { x: X(d), y: Y(v) }, thickness: 1.2, color: s.color });
        this.page.drawCircle({ x: X(d), y: Y(v), size: 1.8, color: s.color });
      });
    }
    let lx = x0;
    for (const s of series) {
      this.page.drawRectangle({ x: lx, y: yBot - 22, width: 7, height: 7, color: s.color });
      this.page.drawText(clean(s.name), { x: lx + 10, y: yBot - 21, size: 7.5, font: this.font, color: MUTED });
      lx += 20 + this.font.widthOfTextAtSize(clean(s.name), 7.5);
    }
    this.y = yBot - 30;
  }
}

async function fonts() {
  const dir = path.join(process.cwd(), 'src/lib/hx/fonts');
  const [regular, bold] = await Promise.all([fs.readFile(path.join(dir, 'DejaVuSansCondensed.ttf')), fs.readFile(path.join(dir, 'DejaVuSansCondensed-Bold.ttf'))]);
  return { regular, bold };
}

export async function buildPdf(d: ReportData, sections: Section[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const f = await fonts();
  const font = await pdf.embedFont(f.regular, { subset: true });
  const bold = await pdf.embedFont(f.bold, { subset: true });
  pdf.setTitle(`Отчёт о здоровье ${dmy(d.from)}–${dmy(d.to)}`);
  pdf.setCreator('TrainX');
  const doc = new Doc(pdf, font, bold, `TrainX · записи пользователя, не медицинское заключение · ${dmy(d.from)}–${dmy(d.to)}`);
  doc.addPage();
  const { hx, tz } = d;
  const metric = new Map(hx.metrics.map(m => [m.id, m]));
  const medName = new Map(hx.meds.map(m => [m.id, m.name]));
  const total = daysBetween(d.from, d.to) + 1;
  const has = (s: Section) => sections.includes(s);
  const today = ymdIn(new Date().toISOString(), tz);

  doc.text('Отчёт о здоровье', { size: 20, bold: true, gap: 6 });
  if (d.name) doc.text(d.name, { size: 11 });
  doc.text(`Период: ${dmy(d.from)} — ${dmy(d.to)} (${total} дн.) · создан ${dmy(today)}`, { size: 9.5, color: MUTED });
  doc.text('Это записи пользователя из приложения TrainX: отметки, замеры, приёмы препаратов, анализы. Приложение не ставит диагнозов и не подбирает дозы. Дни без записей в таблицах отсутствуют и не считаются нулями.', { size: 8.5, color: MUTED, gap: 2 });
  doc.y -= 4;

  if (has('summary')) {
    doc.heading(SECTION_NAMES.summary);
    const rows = allSeries(hx).filter(s => !s.id.startsWith('lab:') && !s.id.startsWith('med:')).map(s => {
      const sl = sliceRange(s.data, d.from, d.to);
      const sm = summary(sl);
      if (!sm.n) return null;
      const lab = (v: number | null) => {
        if (v === null) return '—';
        if (s.percent) return `${Math.round(v * 100)}%`;
        if (s.labels?.length) return s.labels[Math.max(0, Math.min(s.labels.length - 1, Math.round(v)))];
        return fmtNum(v, s.digits);
      };
      return [s.name, s.unit && !s.labels && !s.percent ? s.unit : '', `${sm.n} из ${total}`, lab(sm.mean), `${lab(sm.min)} – ${lab(sm.max)}`, `${lab(sm.last)} (${dmy(sm.lastDate!).slice(0, 5)})`];
    }).filter((r): r is string[] => !!r);
    if (rows.length) doc.table([{ title: 'Показатель', w: 30 }, { title: 'Ед.', w: 11 }, { title: 'Дней с записями', w: 13, right: true }, { title: 'Среднее', w: 13, right: true }, { title: 'Мин – макс', w: 17, right: true }, { title: 'Последнее', w: 16, right: true }], rows);
    else doc.text('За период записей нет.', { color: MUTED });
  }

  const bpMetric = hx.metrics.find(m => m.kind === 'bp');
  if (has('bp')) {
    doc.heading(SECTION_NAMES.bp);
    const list = hx.entries.filter(e => bpMetric && e.metricId === bpMetric.id && e.value !== null);
    if (!list.length) doc.text('За период замеров нет.', { color: MUTED });
    else {
      const sys = metricSeries(bpMetric!, hx.entries, 'value'), dia = metricSeries(bpMetric!, hx.entries, 'value2');
      const ss = summary(sys), ds = summary(dia);
      doc.text(`Замеров: ${list.length}, дней с замерами: ${ss.n} из ${total}. Среднее за дни: ${fmtNum(ss.mean, 0)}/${fmtNum(ds.mean, 0)} мм рт. ст., верхнее ${fmtNum(ss.min, 0)}–${fmtNum(ss.max, 0)}, нижнее ${fmtNum(ds.min, 0)}–${fmtNum(ds.max, 0)}.`, { size: 9 });
      doc.chart(d.from, d.to, [{ name: 'Верхнее', color: ACCENT, data: sys }, { name: 'Нижнее', color: BLUE, data: dia }]);
      doc.table([{ title: 'Дата', w: 14 }, { title: 'Время', w: 9 }, { title: 'Давление', w: 14, right: true }, { title: 'Пульс', w: 9, right: true }, { title: 'Метки и заметка', w: 54 }],
        list.map(e => [dmy(e.date), hm(e.at, tz), `${fmtNum(e.value, 0)}/${fmtNum(e.value2, 0)}`, e.value3 !== null ? fmtNum(e.value3, 0) : '', e.note ?? '']));
    }
  }

  if (has('entries')) {
    doc.heading(SECTION_NAMES.entries);
    const list = hx.entries.filter(e => metric.get(e.metricId)?.kind !== 'bp');
    if (!list.length) doc.text('За период записей нет.', { color: MUTED });
    else {
      const hours = hx.metrics.find(m => m.key === 'sleep_hours');
      if (hours) {
        const s = metricSeries(hours, hx.entries);
        if (s.size > 1) { doc.text('Часы сна (записи)', { size: 9, bold: true }); doc.chart(d.from, d.to, [{ name: 'Часы сна', color: BLUE, data: s }], 90); }
      }
      const slotName = (s: string | null) => (s === 'morning' ? 'утро' : s === 'evening' ? 'вечер' : '');
      doc.table([{ title: 'Дата', w: 13 }, { title: 'Когда', w: 10 }, { title: 'Показатель', w: 28 }, { title: 'Значение', w: 19 }, { title: 'Заметка', w: 30 }],
        list.map(e => { const m = metric.get(e.metricId)!; return [dmy(e.date), slotName(e.slot) || hm(e.at, tz), m.name, entryText(m, e), e.note ?? '']; }));
    }
  }

  if (has('oura')) {
    doc.heading(SECTION_NAMES.oura);
    if (!hx.oura.length) doc.text('За период данных Oura нет.', { color: MUTED });
    else doc.table([{ title: 'Дата', w: 16 }, { title: 'Сон, ч', w: 12, right: true }, { title: 'Пульс покоя', w: 15, right: true }, { title: 'HRV, мс', w: 12, right: true }, { title: 'Готовность', w: 14, right: true }, { title: 'Оценка сна', w: 14, right: true }, { title: 'Шаги', w: 17, right: true }],
      hx.oura.map(o => [dmy(o.date), o.totalSleepMin !== null ? fmtNum(o.totalSleepMin / 60, 1) : '', o.restingHr !== null ? String(o.restingHr) : '', o.hrvMs !== null ? String(o.hrvMs) : '', o.readinessScore !== null ? String(o.readinessScore) : '', o.sleepScore !== null ? String(o.sleepScore) : '', o.steps !== null ? String(o.steps) : '']));
  }

  if (has('meds')) {
    doc.heading(SECTION_NAMES.meds);
    const relevant = hx.meds.filter(m => !(m.endedAt && m.endedAt < d.from) && !(m.startedAt && m.startedAt > d.to));
    if (!relevant.length) doc.text('В этот период препаратов в списке нет.', { color: MUTED });
    for (const m of relevant) {
      const ds = hx.doses.filter(x => x.medId === m.id && x.date >= d.from && x.date <= d.to);
      const taken = ds.filter(x => !x.skipped).length, skipped = ds.filter(x => x.skipped).length;
      doc.text(`${m.name}${m.dose !== null ? ` · ${doseText(m.dose, m.unit)}` : ''}`, { size: 10.5, bold: true, gap: 2 });
      doc.text([[m.form, m.route].filter(Boolean).join(', '), scheduleText(m.schedule), m.startedAt ? `с ${dmy(m.startedAt)}` : '', m.endedAt ? `по ${dmy(m.endedAt)}` : '', `приёмов за период: ${taken}${skipped ? `, пропусков: ${skipped}` : ''}`].filter(Boolean).join(' · '), { size: 8.5, color: MUTED });
      const ch = hx.medChanges.filter(c => c.medId === m.id && c.date <= d.to);
      if (ch.length > 1) doc.table([{ title: 'С даты', w: 16 }, { title: 'Доза', w: 18 }, { title: 'Схема', w: 30 }, { title: 'Причина', w: 36 }], ch.map(c => [dmy(c.date), doseText(c.dose, c.unit), scheduleText(c.schedule), c.note === 'начало' ? 'начало курса' : c.note ?? '']));
      if (ds.length) doc.table([{ title: 'Дата', w: 15 }, { title: 'Время', w: 10 }, { title: 'Доза', w: 17 }, { title: 'Место / отметка', w: 25 }, { title: 'Заметка', w: 33 }],
        ds.map(x => [dmy(x.date), hm(x.at, tz), x.skipped ? 'пропуск' : doseText(x.dose, x.unit), x.site ?? '', x.note ?? '']));
      doc.y -= 4;
    }
    doc.text('Дозы и схемы — из назначения врача, приложение их не рассчитывает.', { size: 8, color: MUTED });
  }

  if (has('fx')) {
    doc.heading(SECTION_NAMES.fx);
    if (!hx.sideEffects.length) doc.text('За период записей нет.', { color: MUTED });
    else doc.table([{ title: 'Дата', w: 14 }, { title: 'Время', w: 9 }, { title: 'Что', w: 25 }, { title: 'Сила', w: 12 }, { title: 'Препарат', w: 18 }, { title: 'Заметка', w: 22 }],
      hx.sideEffects.map(s => [dmy(s.date), hm(s.at, tz), s.effect, s.severity ? ['', 'лёгкая', 'умеренная', 'сильная'][s.severity] : '', s.medId ? medName.get(s.medId) ?? '' : '', s.note ?? '']));
  }

  if (has('labs')) {
    doc.heading(SECTION_NAMES.labs);
    if (!hx.labs.length) doc.text('За период анализов нет.', { color: MUTED });
    for (const l of hx.labs) {
      doc.text([dmy(labDay(l.collectedAt)), l.panelName, l.lab].filter(Boolean).join(' · '), { size: 10.5, bold: true, gap: 2 });
      const t = labTiming(d, l);
      if (t) doc.text(t, { size: 8.5, color: MUTED });
      doc.table([{ title: 'Показатель', w: 36 }, { title: 'Значение', w: 16, right: true }, { title: 'Ед.', w: 14 }, { title: 'Референс', w: 18 }, { title: 'Отметка', w: 16 }],
        l.markers.map(m => [m.name, m.value === null || m.value === undefined ? '' : typeof m.value === 'number' ? fmtNum(m.value, 2) : String(m.value), m.unit ?? '', markerRef(m), markerFlagText(m)]));
    }
  }

  if (has('roadmap')) {
    doc.heading(SECTION_NAMES.roadmap);
    if (!hx.tasks.length) doc.text('План пуст.', { color: MUTED });
    else doc.table([{ title: 'Обследование', w: 26 }, { title: 'Статус', w: 12 }, { title: 'Срок / запись', w: 16 }, { title: 'Врач, где', w: 18 }, { title: 'Результат и что дальше', w: 28 }],
      hx.tasks.map(t => [t.title, TASK_STATUS_NAMES[t.status], t.appointmentAt ? `${dmy(ymdIn(t.appointmentAt, tz))} ${hm(t.appointmentAt, tz)}` : t.dueDate ? dmy(t.dueDate) : '', [t.doctor, t.place].filter(Boolean).join(', '), [t.result, t.followUp ? `Дальше: ${t.followUp}` : ''].filter(Boolean).join('\n')]));
    for (const r of hx.reviews.filter(r => r.notes.trim())) {
      doc.text(`Обзор ${r.day}-го дня`, { size: 10, bold: true, gap: 2 });
      doc.text(r.notes, { size: 9 });
    }
  }

  return pdf.save();
}
