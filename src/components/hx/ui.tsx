'use client';

import { useId, type ReactNode } from 'react';
import type { HxMetric } from '@/lib/hx/types';
import { SCALE_HINTS } from '@/lib/hx/presets';
import { addDays, daysBetween, fmtDay, fmtNum, type Series } from '@/lib/hx/stats';

export type Val = { value: number | null; value2?: number | null; value3?: number | null };

const toNum = (s: string) => {
  const t = s.replace(',', '.').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** Ввод значения показателя: шкала и варианты — касанием, числа — кнопками ±. */
export function ValueInput({ metric, value, onChange }: { metric: HxMetric; value: Val | null; onChange: (v: Val | null) => void }) {
  const cur = value?.value ?? null;
  const set = (n: number | null) => onChange(n === null ? null : { ...value, value: n });

  if (metric.kind === 'scale' || metric.kind === 'choice' || metric.kind === 'yesno') {
    const opts: [number, string][] = metric.kind === 'yesno'
      ? [[1, 'да'], [0, 'нет']]
      : metric.kind === 'choice'
        ? (metric.options ?? []).map((o, i) => [i, o])
        : Array.from({ length: (metric.max ?? 5) - (metric.min ?? 1) + 1 }, (_, i) => [(metric.min ?? 1) + i, String((metric.min ?? 1) + i)]);
    const hint = metric.kind === 'scale' ? (SCALE_HINTS[metric.key] ?? SCALE_HINTS.default) : null;
    return (
      <div className="hx-pick">
        <div className={['hx-chips', metric.kind === 'scale' ? 'is-scale' : ''].filter(Boolean).join(' ')} role="radiogroup" aria-label={metric.name}>
          {opts.map(([n, label]) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={cur === n}
              className={cur === n ? 'is-on' : undefined}
              /* Повторное касание снимает выбор: «не отвечаю» ≠ ноль */
              onClick={() => set(cur === n ? null : n)}
            >{label}</button>
          ))}
        </div>
        {hint && <div className="hx-hint"><span>{hint[0]}</span><span>{hint[1]}</span></div>}
      </div>
    );
  }

  if (metric.kind === 'bp') {
    const part = (k: 'value' | 'value2' | 'value3', label: string) => (
      <label className="hx-bpfield">
        <small>{label}</small>
        <input
          inputMode="numeric"
          value={value?.[k] ?? ''}
          placeholder="—"
          onChange={e => {
            const n = toNum(e.target.value);
            const next = { value: value?.value ?? null, value2: value?.value2 ?? null, value3: value?.value3 ?? null, [k]: n };
            onChange(next.value === null && next.value2 === null && next.value3 === null ? null : next);
          }}
          aria-label={`${metric.name}: ${label}`}
        />
      </label>
    );
    return <div className="hx-bp">{part('value', 'верхнее')}<b>/</b>{part('value2', 'нижнее')}{part('value3', 'пульс')}</div>;
  }

  const step = metric.step ?? 1;
  const clamp = (n: number) => Math.min(metric.max ?? Infinity, Math.max(metric.min ?? -Infinity, Math.round(n / step) * step));
  return (
    <div className="hx-num">
      <button type="button" onClick={() => set(clamp(cur === null ? (metric.min ?? 0) : cur - step))} aria-label={`${metric.name}: меньше`}>−</button>
      <input
        inputMode="decimal"
        value={cur === null ? '' : String(cur).replace('.', ',')}
        placeholder="—"
        onChange={e => set(toNum(e.target.value))}
        aria-label={metric.name}
      />
      {metric.unit && <span>{metric.unit}</span>}
      <button type="button" onClick={() => set(clamp((cur ?? (metric.min ?? 0)) + step))} aria-label={`${metric.name}: больше`}>+</button>
    </div>
  );
}

/** Переключатель-сегменты в стиле вкладок раздела. */
export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="health-tabs hx-seg" role="tablist" aria-label={label}>
      {options.map(([k, name]) => (
        <button key={String(k)} type="button" role="tab" aria-selected={value === k} className={value === k ? 'active' : undefined} onClick={() => onChange(k)}>{name}</button>
      ))}
    </div>
  );
}

export function Chips<T extends string>({ value, options, onChange, label, multi }: { value: T | T[] | null; options: [T, string][]; onChange: (v: T) => void; label: string; multi?: boolean }) {
  const on = (k: T) => (multi ? (value as T[] | null)?.includes(k) : value === k);
  return (
    <div className="hx-chips" role={multi ? 'group' : 'radiogroup'} aria-label={label}>
      {options.map(([k, name]) => (
        <button key={k} type="button" role={multi ? 'checkbox' : 'radio'} aria-checked={!!on(k)} className={on(k) ? 'is-on' : undefined} onClick={() => onChange(k)}>{name}</button>
      ))}
    </div>
  );
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="health-empty">
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="hx-error" role="alert">{text}</p>;
}

// ── Графики ──────────────────────────────────────────────────────────────

export interface ChartSeries {
  name: string;
  data: Series;
  color: string;
  axis?: 'left' | 'right';
  unit?: string | null;
  /** Точки без линии: давление и анализы меряют редко, линия выдумала бы промежуток. */
  dots?: boolean;
}
export interface ChartMarker { date: string; label: string; color?: string; kind?: 'change' | 'dose' | 'lab' }

const W = 340, PAD_L = 30, PAD_R = 30, PAD_T = 10;

function niceRange(vals: number[]): [number, number] {
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= Math.abs(lo) * 0.1 || 1; hi += Math.abs(hi) * 0.1 || 1; }
  const pad = (hi - lo) * 0.12;
  return [lo - pad, hi + pad];
}

/**
 * Линейный график по дням. Дни без данных — разрыв линии (не ноль):
 * линия соединяет только записи не дальше maxGap дней друг от друга.
 */
export function LineChart({ from, to, series, markers = [], height = 150, maxGap = 3, title }: {
  from: string; to: string; series: ChartSeries[]; markers?: ChartMarker[]; height?: number; maxGap?: number; title: string;
}) {
  const clip = useId().replace(/:/g, '');
  const span = Math.max(1, daysBetween(from, to));
  const H = height, bottom = H - 18;
  const x = (d: string) => PAD_L + ((W - PAD_L - PAD_R) * daysBetween(from, d)) / span;
  const axes = (['left', 'right'] as const).map(side => {
    const vals = series.filter(s => (s.axis ?? 'left') === side).flatMap(s => [...s.data].filter(([d]) => d >= from && d <= to).map(([, v]) => v));
    return vals.length ? niceRange(vals) : null;
  });
  const y = (v: number, side: 'left' | 'right') => {
    const r = axes[side === 'left' ? 0 : 1]!;
    return PAD_T + (bottom - PAD_T) * (1 - (v - r[0]) / (r[1] - r[0]));
  };
  const has = series.some(s => [...s.data.keys()].some(d => d >= from && d <= to));
  const ticks = [from, addDays(from, Math.round(span / 2)), to];

  return (
    <figure className="hx-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        <defs><clipPath id={clip}><rect x={PAD_L - 4} y={0} width={W - PAD_L - PAD_R + 8} height={H} /></clipPath></defs>
        {axes.map((r, i) => r && [0, 0.5, 1].map(f => {
          const v = r[0] + (r[1] - r[0]) * f;
          const yy = PAD_T + (bottom - PAD_T) * (1 - f);
          return (
            <g key={`${i}-${f}`}>
              {i === 0 && <line x1={PAD_L} x2={W - PAD_R} y1={yy} y2={yy} className="hx-grid" />}
              <text x={i === 0 ? PAD_L - 4 : W - PAD_R + 4} y={yy + 3} textAnchor={i === 0 ? 'end' : 'start'} className="hx-tick">{fmtNum(v, Math.abs(r[1] - r[0]) < 10 ? 1 : 0)}</text>
            </g>
          );
        }))}
        {ticks.map(d => <text key={d} x={x(d)} y={H - 4} textAnchor="middle" className="hx-tick">{fmtDay(d)}</text>)}
        <g clipPath={`url(#${clip})`}>
          {markers.filter(m => m.date >= from && m.date <= to).map((m, i) => (
            <g key={i}>
              <line x1={x(m.date)} x2={x(m.date)} y1={PAD_T} y2={bottom} stroke={m.color ?? '#b29c7c'} strokeDasharray={m.kind === 'dose' ? '1 3' : '4 3'} strokeWidth={m.kind === 'dose' ? 1 : 1.3} opacity={m.kind === 'dose' ? 0.55 : 0.9}>
                <title>{`${fmtDay(m.date)}: ${m.label}`}</title>
              </line>
            </g>
          ))}
          {series.map((s, si) => {
            const side = s.axis ?? 'left';
            if (!axes[side === 'left' ? 0 : 1]) return null;
            const pts = [...s.data].filter(([d]) => d >= from && d <= to).sort((a, b) => a[0].localeCompare(b[0]));
            let path = '';
            pts.forEach(([d, v], i) => {
              const gap = i > 0 ? daysBetween(pts[i - 1][0], d) : 0;
              path += `${i === 0 || gap > maxGap ? 'M' : 'L'}${x(d).toFixed(1)},${y(v, side).toFixed(1)}`;
            });
            return (
              <g key={si}>
                {!s.dots && <path d={path} fill="none" stroke={s.color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />}
                {pts.map(([d, v]) => (
                  <circle key={d} cx={x(d)} cy={y(v, side)} r={s.dots || pts.length < 40 ? 2.4 : 1.4} fill={s.color}>
                    <title>{`${s.name}, ${fmtDay(d)}: ${fmtNum(v, 2)}${s.unit ? ' ' + s.unit : ''}`}</title>
                  </circle>
                ))}
              </g>
            );
          })}
        </g>
        {!has && <text x={W / 2} y={H / 2} textAnchor="middle" className="hx-nodata">Нет записей за этот период</text>}
      </svg>
      {series.length > 1 && (
        <figcaption className="hx-legend">
          {series.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}{s.axis === 'right' ? ' (правая шкала)' : ''}</span>)}
        </figcaption>
      )}
    </figure>
  );
}

/** Мини-график для плитки: последние дни, без осей. */
export function Spark({ data, from, to, color = '#b65334' }: { data: Series; from: string; to: string; color?: string }) {
  const pts = [...data].filter(([d]) => d >= from && d <= to).sort((a, b) => a[0].localeCompare(b[0]));
  if (pts.length < 2) return <svg className="hx-spark" viewBox="0 0 100 24" aria-hidden="true" />;
  const vals = pts.map(p => p[1]);
  const [lo, hi] = niceRange(vals);
  const span = Math.max(1, daysBetween(from, to));
  const xx = (d: string) => (100 * daysBetween(from, d)) / span;
  const yy = (v: number) => 22 - (20 * (v - lo)) / (hi - lo);
  let path = '';
  pts.forEach(([d, v], i) => { path += `${i === 0 || daysBetween(pts[i - 1][0], d) > 3 ? 'M' : 'L'}${xx(d).toFixed(1)},${yy(v).toFixed(1)}`; });
  // Точка без соседей ближе 3 дней линией не рисуется — показываем её отдельно
  const lone = pts.filter(([d], i) => (i === 0 || daysBetween(pts[i - 1][0], d) > 3) && (i === pts.length - 1 || daysBetween(d, pts[i + 1][0]) > 3));
  return (
    <svg className="hx-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <path d={path} fill="none" stroke={color} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
      {lone.map(([d, v]) => <line key={d} x1={xx(d)} x2={xx(d)} y1={yy(v)} y2={yy(v)} stroke={color} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

/** Сколько дней периода с записями: пропуски видны сразу. */
export function Coverage({ data, from, to }: { data: Series; from: string; to: string }) {
  const total = daysBetween(from, to) + 1;
  const n = [...data.keys()].filter(d => d >= from && d <= to).length;
  return <span className="hx-cover" title="Дней с записями">{n} из {total} дн.</span>;
}
