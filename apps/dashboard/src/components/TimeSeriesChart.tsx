// SPDX-License-Identifier: MIT
/**
 * Hand-rolled SVG area chart — Dub's signature violet→pink gradient, no chart dep.
 * Responsive via viewBox; a pointer overlay maps cursor x → nearest bucket for the
 * hover tooltip + guide.
 */
import { useId, useRef, useState } from "react";
import type { TimePoint } from "../api";
import { bucketLabel, nFormat } from "../lib/format";

const W = 720;
const H = 240;
const PAD = { l: 8, r: 8, t: 12, b: 22 };
const innerW = W - PAD.l - PAD.r;
const innerH = H - PAD.t - PAD.b;

export function TimeSeriesChart({
  series,
  interval,
}: {
  series: TimePoint[];
  interval: "hour" | "day";
}): React.JSX.Element {
  const gradId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const n = series.length;
  const maxY = Math.max(1, ...series.map((p) => p.clicks));
  const x = (i: number): number =>
    n <= 1 ? PAD.l + innerW / 2 : PAD.l + (i / (n - 1)) * innerW;
  const y = (v: number): number => PAD.t + innerH - (v / maxY) * innerH;

  const line = series.map((p, i) => `${x(i)},${y(p.clicks)}`).join(" ");
  const area =
    series.length > 0
      ? `M ${x(0)},${PAD.t + innerH} L ${line.split(" ").join(" L ")} L ${x(n - 1)},${PAD.t + innerH} Z`
      : "";

  function onMove(e: React.PointerEvent): void {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || n === 0) return;
    const ratio = (e.clientX - rect.left) / rect.width;
    const idx = Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1))));
    setHover(idx);
  }

  const hoverPoint = hover !== null ? series[hover] : undefined;

  return (
    <div ref={wrapRef} className="relative w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label="Clicks over time"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <title>Clicks over time</title>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7d3aec" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#da2778" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[0.25, 0.5, 0.75, 1].map((g) => (
          <line
            key={g}
            x1={PAD.l}
            x2={W - PAD.r}
            y1={PAD.t + innerH * (1 - g)}
            y2={PAD.t + innerH * (1 - g)}
            stroke="#f0f0f0"
            strokeWidth={1}
          />
        ))}

        {area && <path d={area} fill={`url(#${gradId})`} />}
        {series.length > 1 && (
          <polyline
            points={line}
            fill="none"
            stroke="#7d3aec"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        )}

        {hover !== null && hoverPoint && (
          <g>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={PAD.t}
              y2={PAD.t + innerH}
              stroke="#d4d4d4"
              strokeWidth={1}
            />
            <circle
              cx={x(hover)}
              cy={y(hoverPoint.clicks)}
              r={3.5}
              fill="#7d3aec"
              stroke="#fff"
              strokeWidth={1.5}
            />
          </g>
        )}
      </svg>

      {hover !== null && hoverPoint && (
        <div
          className="pointer-events-none absolute top-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs shadow-sm"
          style={{
            left: `${(x(hover) / W) * 100}%`,
            transform: "translateX(-50%)",
          }}
        >
          <div className="text-neutral-400">
            {bucketLabel(hoverPoint.t, interval)}
          </div>
          <div className="font-medium text-neutral-800">
            {nFormat(hoverPoint.clicks)} clicks
          </div>
        </div>
      )}
    </div>
  );
}
