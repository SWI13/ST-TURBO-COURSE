import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus, Table2, ChartNoAxesColumn } from "lucide-react";
import { useI18n } from "~/i18n";
import { cn, formatNumber } from "~/lib/format";

/**
 * Charts drawn in plain SVG/HTML from database figures.
 *
 * Palette (validated with the data-viz validator: CVD-safe in this order on white):
 *   series-1 #257de0 · series-2 #f47230 · series-3 #00b894
 * Ordinal ramp for funnels (one hue, light → dark): #84b9f3 #519ced #257de0 #1b64be #0f4a96
 * Orange and aqua are below 3:1 on white, so every chart carries visible labels
 * and a table view. Text is always in ink colours, never in the series colour.
 */
export const SERIES = ["#257de0", "#f47230", "#00b894"] as const;
export const ORDINAL = ["#84b9f3", "#519ced", "#257de0", "#1b64be", "#0f4a96"] as const;
// Ink and grid follow the light/dark theme (defined in app.css).
const INK = "var(--chart-ink)";
const INK_2 = "var(--chart-ink-2)";
const GRID = "var(--chart-grid)";
const AXIS = "var(--chart-axis)";

/** "Chart / table" switch every chart offers: the table is the accessible view. */
function ViewToggle({ table, onChange }: { table: boolean; onChange: (table: boolean) => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="icon-btn size-8 no-print"
      onClick={() => onChange(!table)}
      aria-pressed={table}
      title={table ? t("crm.charts.showChart") : t("crm.charts.showTable")}
      aria-label={table ? t("crm.charts.showChart") : t("crm.charts.showTable")}
    >
      {table ? <ChartNoAxesColumn className="size-4" /> : <Table2 className="size-4" />}
    </button>
  );
}

export function ChartCard({
  title,
  subtitle,
  actions,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("panel p-5 min-w-0", className)}>
      <header className="flex items-start gap-3 mb-4">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-[15px] text-navy-900">{title}</h2>
          {subtitle && <p className="text-xs muted mt-0.5">{subtitle}</p>}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}

// ── Stat tile ───────────────────────────────────────────────────────────────
export function StatTile({
  label,
  value,
  hint,
  delta,
  tone,
  icon: Icon,
  onClick,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** Relative change vs. the previous period, with whether up is good. */
  delta?: { value: number | null; upIsGood?: boolean } | null;
  tone?: "default" | "warning" | "critical" | "good";
  icon?: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        "panel p-4 text-start min-w-0 flex flex-col gap-1",
        onClick && "hover:border-navy-300 transition-colors",
        tone === "critical" && "border-rose-200 bg-rose-50/40",
        tone === "warning" && "border-amber-200 bg-amber-50/40",
      )}
    >
      <span className="flex items-center gap-2 text-[13px] muted">
        {Icon && (
          <Icon
            className={cn(
              "size-4 shrink-0",
              tone === "critical" ? "text-rose-600" : tone === "warning" ? "text-amber-600" : tone === "good" ? "text-emerald-600" : "text-navy-400",
            )}
          />
        )}
        <span className="truncate">{label}</span>
      </span>
      <span className="text-[1.75rem] leading-tight font-bold text-navy-900">{value}</span>
      {(hint || delta) && (
        <span className="flex flex-wrap items-center gap-2 text-xs muted">
          {delta && <Delta value={delta.value} upIsGood={delta.upIsGood ?? true} />}
          {hint}
        </span>
      )}
    </Tag>
  );
}

export function Delta({ value, upIsGood = true }: { value: number | null; upIsGood?: boolean }) {
  const { locale, t } = useI18n();
  if (value === null || !Number.isFinite(value)) return <span className="muted">{t("crm.charts.noComparison")}</span>;
  const pct = Math.round(value * 100);
  const Icon = pct > 0 ? ArrowUpRight : pct < 0 ? ArrowDownRight : Minus;
  const good = pct === 0 ? null : (pct > 0) === upIsGood;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-semibold tabular", good === true && "text-emerald-700", good === false && "text-rose-700")}>
      <Icon className="size-3.5" />
      {pct > 0 ? "+" : ""}
      {formatNumber(pct, locale)}%
    </span>
  );
}

// ── Horizontal bars (magnitude by category) ─────────────────────────────────
export interface BarRow {
  key: string;
  label: string;
  value: number;
  /** Optional second line in the tooltip and the table. */
  detail?: string;
  onClick?: () => void;
}

export function BarList({
  rows,
  format = (v) => String(v),
  color = SERIES[0],
  emptyLabel,
  valueHeader,
  max: maxRows = 10,
}: {
  rows: BarRow[];
  format?: (value: number) => string;
  color?: string;
  emptyLabel?: string;
  valueHeader?: string;
  max?: number;
}) {
  const { t } = useI18n();
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const shown = rows.slice(0, maxRows);
  const max = Math.max(1, ...shown.map((r) => r.value));
  if (!rows.length) return <p className="text-sm muted py-6 text-center">{emptyLabel ?? t("crm.charts.empty")}</p>;
  return (
    <div className="relative">
      <div className="absolute -top-12 end-0">
        <ViewToggle table={table} onChange={setTable} />
      </div>
      {table ? (
        <DataTable
          header={[t("crm.charts.category"), valueHeader ?? t("crm.charts.value")]}
          rows={rows.map((r) => [r.detail ? `${r.label} (${r.detail})` : r.label, format(r.value)])}
        />
      ) : (
        <ul className="grid gap-2.5">
          {shown.map((row) => {
            const Tag = row.onClick ? "button" : "div";
            return (
              <li key={row.key}>
                <Tag
                  type={row.onClick ? "button" : undefined}
                  onClick={row.onClick}
                  onMouseEnter={() => setHover(row.key)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(row.key)}
                  onBlur={() => setHover(null)}
                  className={cn("w-full text-start grid gap-1 rounded-md -mx-1 px-1 py-0.5", hover === row.key && "bg-navy-900/[0.03]")}
                  title={row.detail ? `${row.label}: ${format(row.value)} · ${row.detail}` : `${row.label}: ${format(row.value)}`}
                >
                  <span className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="truncate text-navy-700">{row.label}</span>
                    <span className="tabular font-semibold text-navy-900 shrink-0">
                      {format(row.value)}
                      {row.detail && <span className="ms-1.5 font-normal muted">{row.detail}</span>}
                    </span>
                  </span>
                  <span className="block h-2 rounded-full bg-navy-900/[0.05]" aria-hidden="true">
                    <span
                      className="block h-full rounded-e-[4px] transition-[width] duration-500"
                      style={{ width: `${Math.max(1.5, (row.value / max) * 100)}%`, background: color, opacity: hover && hover !== row.key ? 0.55 : 1 }}
                    />
                  </span>
                </Tag>
              </li>
            );
          })}
        </ul>
      )}
      {!table && rows.length > maxRows && <p className="mt-3 text-xs muted">{t("crm.charts.more", { n: rows.length - maxRows })}</p>}
    </div>
  );
}

// ── Trend (change over time, one axis, up to three series) ──────────────────
export interface TrendSeries {
  key: string;
  label: string;
  points: Array<{ key: string; value: number }>;
}

export function TrendChart({
  series,
  formatX,
  formatY = (v) => String(v),
  height = 220,
}: {
  series: TrendSeries[];
  formatX: (key: string) => string;
  formatY?: (value: number) => string;
  height?: number;
}) {
  const { t, isRtl } = useI18n();
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const clipId = useId();
  const keys = series[0]?.points.map((p) => p.key) ?? [];
  const width = 640;
  const pad = { top: 12, right: 56, bottom: 26, left: 44 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const rawMax = Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.value)));
  const ticks = useMemo(() => niceTicks(rawMax), [rawMax]);
  const max = ticks[ticks.length - 1] || 1;
  const x = (i: number) => {
    const pos = keys.length <= 1 ? innerW / 2 : (i / (keys.length - 1)) * innerW;
    return pad.left + (isRtl ? innerW - pos : pos);
  };
  const y = (v: number) => pad.top + innerH - (v / max) * innerH;
  const labelEvery = Math.max(1, Math.ceil(keys.length / 7));

  if (!keys.length) return <p className="text-sm muted py-6 text-center">{t("crm.charts.empty")}</p>;

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const px = ((event.clientX - box.left) / box.width) * width;
    let best = 0;
    let bestDist = Infinity;
    keys.forEach((_, i) => {
      const d = Math.abs(x(i) - px);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    setHover(best);
  };

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-2 min-h-8">
        {series.length > 1 &&
          series.map((s, i) => (
            <span key={s.key} className="inline-flex items-center gap-1.5 text-xs text-[#666666]">
              <span className="inline-block w-3 h-[2px] rounded" style={{ background: SERIES[i % SERIES.length] }} />
              {s.label}
            </span>
          ))}
        <span className="ms-auto">
          <ViewToggle table={table} onChange={setTable} />
        </span>
      </div>
      {table ? (
        <DataTable
          header={[t("crm.charts.period"), ...series.map((s) => s.label)]}
          rows={keys.map((k, i) => [formatX(k), ...series.map((s) => formatY(s.points[i]?.value ?? 0))])}
        />
      ) : (
        <div className="relative">
          <svg
            ref={ref}
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto touch-none select-none"
            role="img"
            aria-label={series.map((s) => s.label).join(", ")}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={pad.left - 4} y={pad.top - 4} width={innerW + 8} height={innerH + 8} />
              </clipPath>
            </defs>
            <g className="chart-grid">
              {ticks.map((tick) => (
                <line key={tick} x1={pad.left} x2={pad.left + innerW} y1={y(tick)} y2={y(tick)} stroke={GRID} strokeWidth={1} />
              ))}
            </g>
            <line x1={pad.left} x2={pad.left + innerW} y1={y(0)} y2={y(0)} stroke={AXIS} strokeWidth={1} />
            {ticks.map((tick) => (
              <text key={tick} x={isRtl ? pad.left + innerW + 6 : pad.left - 6} y={y(tick) + 3.5} textAnchor={isRtl ? "start" : "end"} fontSize={11} fill={INK_2} className="tabular">
                {formatY(tick)}
              </text>
            ))}
            {keys.map((k, i) =>
              i % labelEvery === 0 || i === keys.length - 1 ? (
                <text key={k} x={x(i)} y={height - 6} textAnchor="middle" fontSize={11} fill={INK_2}>
                  {formatX(k)}
                </text>
              ) : null,
            )}
            <g clipPath={`url(#${clipId})`}>
              {series.map((s, si) => {
                const color = SERIES[si % SERIES.length];
                const d = s.points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
                const area = `${d} L${x(s.points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
                return (
                  <g key={s.key}>
                    {series.length === 1 && <path d={area} fill={color} opacity={0.08} />}
                    <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  </g>
                );
              })}
            </g>
            {/* Direct end labels: the last value of each series, in ink. */}
            {series.map((s, si) => {
              const last = s.points[s.points.length - 1];
              if (!last) return null;
              const ly = y(last.value) + 3.5 + (series.length > 1 ? (si - (series.length - 1) / 2) * 12 * Number(overlaps(series, si, y)) : 0);
              return (
                <text key={s.key} x={isRtl ? x(s.points.length - 1) - 8 : x(s.points.length - 1) + 8} y={ly} fontSize={11} fontWeight={600} fill={INK} textAnchor={isRtl ? "end" : "start"} className="tabular">
                  {formatY(last.value)}
                </text>
              );
            })}
            {hover !== null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} stroke={AXIS} strokeWidth={1} strokeDasharray="3 3" />
                {series.map((s, si) => (
                  <circle key={s.key} cx={x(hover)} cy={y(s.points[hover]?.value ?? 0)} r={4.5} fill={SERIES[si % SERIES.length]} stroke="var(--surface)" strokeWidth={2} />
                ))}
              </g>
            )}
          </svg>
          {hover !== null && (
            <div
              className="chart-tooltip"
              style={{
                top: 8,
                [x(hover) > width / 2 ? "right" : "left"]: `${(x(hover) > width / 2 ? (width - x(hover)) / width : x(hover) / width) * 100 + 2}%`,
              }}
            >
              <p className="font-semibold mb-1">{formatX(keys[hover])}</p>
              {series.map((s, si) => (
                <p key={s.key} className="flex items-center gap-2">
                  <span className="inline-block size-2 rounded-full" style={{ background: SERIES[si % SERIES.length] }} />
                  <span className="text-[#666666]">{s.label}</span>
                  <span className="ms-auto font-semibold tabular">{formatY(s.points[hover]?.value ?? 0)}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** True when this series' end label would sit on top of another series' end label. */
function overlaps(series: TrendSeries[], index: number, y: (v: number) => number): boolean {
  const end = (s: TrendSeries) => y(s.points[s.points.length - 1]?.value ?? 0);
  return series.some((s, i) => i !== index && Math.abs(end(s) - end(series[index])) < 12);
}

/** Round axis ticks: 0, a clean step, …, at least the maximum. */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? 10 * magnitude;
  const ticks: number[] = [];
  for (let v = 0; v < max + step * 0.999; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

// ── Funnel (ordinal stages) ─────────────────────────────────────────────────
export function Funnel({ steps }: { steps: Array<{ key: string; label: string; count: number }> }) {
  const { t, locale } = useI18n();
  const [table, setTable] = useState(false);
  const first = steps[0]?.count || 0;
  const pct = (n: number) => (first ? `${Math.round((n / first) * 100)}%` : "—");
  return (
    <div className="relative">
      <div className="absolute -top-12 end-0">
        <ViewToggle table={table} onChange={setTable} />
      </div>
      {table ? (
        <DataTable
          header={[t("crm.charts.stage"), t("crm.charts.count"), t("crm.charts.ofLeads")]}
          rows={steps.map((s) => [s.label, formatNumber(s.count, locale), pct(s.count)])}
        />
      ) : (
        <ol className="grid gap-2">
          {steps.map((step, i) => (
            <li key={step.key} className="grid grid-cols-[minmax(7rem,10rem)_1fr] items-center gap-3" title={`${step.label}: ${step.count} (${pct(step.count)})`}>
              <span className="text-[13px] text-navy-700 truncate">{step.label}</span>
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className="h-7 rounded-e-[4px] transition-[width] duration-500"
                  style={{ width: `${first ? Math.max(1.5, (step.count / first) * 100) : 0}%`, background: ORDINAL[Math.min(i, ORDINAL.length - 1)] }}
                />
                <span className="text-[13px] tabular font-semibold text-navy-900 whitespace-nowrap">
                  {formatNumber(step.count, locale)} <span className="font-normal muted">{pct(step.count)}</span>
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ── Accessible table view ───────────────────────────────────────────────────
export function DataTable({ header, rows }: { header: string[]; rows: Array<Array<string | number>> }) {
  return (
    <div className="overflow-x-auto scroll-thin -mx-1">
      <table className="data-table text-[13px]">
        <thead>
          <tr>
            {header.map((h, i) => (
              <th key={i} className={cn(i > 0 && "text-end")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) => (
                <td key={i} className={cn("py-2", i > 0 && "text-end tabular")}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Thin progress meter: fill carries how far towards a target. */
export function TargetMeter({ ratio, label }: { ratio: number; label: string }) {
  const pct = Math.max(0, Math.min(1, ratio));
  return (
    <div title={label} className="grid gap-1">
      <span className="h-1.5 rounded-full bg-navy-900/[0.08] overflow-hidden" role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <span className={cn("block h-full rounded-full", ratio >= 1 ? "bg-emerald-500" : "bg-[#257de0]")} style={{ width: `${pct * 100}%` }} />
      </span>
    </div>
  );
}
