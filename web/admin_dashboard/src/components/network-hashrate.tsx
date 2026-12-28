import { useMemo, useState, type PointerEvent } from 'react';
import { Spinner } from '@/components/spinner';
import { HEIGHT, useChartWidth } from '@/components/hashrate-chart';
import { axisRate, gridStep } from '@/lib/mining/axis';
import { formatHashrate } from '@/lib/mining/format';
import { NETWORK_RANGES, type NetworkRange, type NetworkSample } from '@/lib/mining/network-hashrate';
import { useNetworkHashrate } from '@/lib/use-network-hashrate';
import { formatInteger } from '@/lib/format';

const LEFT = 72;
const RIGHT = 12;
const TOP = 12;
const BOTTOM = 24;
const TICKS = 6;

// The hashrate of the network over a range of the chain, estimated from the
// difficulty and the time of the blocks of each window.
export function NetworkHashrate({ endpoint, top }: { endpoint: string; top?: number }) {
  const [range, setRange] = useState<NetworkRange>('quarter');
  const { samples, read, total, error } = useNetworkHashrate(endpoint, top, range);
  const { window } = NETWORK_RANGES.find((entry) => entry.id === range) ?? NETWORK_RANGES[0];
  const latest = samples?.at(-1);

  return (
    <section aria-labelledby="network-hashrate-title" className="border-accent/30 bg-surface/80 space-y-5 rounded-2xl border p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="network-hashrate-title" className="text-accent truncate text-lg font-semibold">
            Network hashrate
          </h2>
          <p className="text-textMuted text-sm">
            Estimated from the chain: the work of each window of {formatInteger(window)} blocks, by their difficulty,
            over the time between their headers.
          </p>
        </div>
        <div className="flex items-center gap-4">
          {latest && (
            <p className="text-textMuted text-sm">
              Now <strong className="text-textPrimary text-lg tabular-nums">{formatHashrate(latest.rate)}</strong>
            </p>
          )}
          <div className="border-accent/30 flex rounded-lg border p-0.5 text-sm" role="group" aria-label="Range">
            {NETWORK_RANGES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-pressed={entry.id === range}
                onClick={() => {
                  setRange(entry.id);
                }}
                className={`rounded-md px-2.5 py-1 transition ${
                  entry.id === range ? 'bg-accentSecondary/20 text-textPrimary' : 'text-textMuted hover:text-accent'
                }`}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {error ? (
        <p className="text-textMuted flex items-center justify-center text-sm" style={{ height: HEIGHT }}>
          Headers unavailable: {error}
        </p>
      ) : samples && samples.length > 1 ? (
        <NetworkChart samples={samples} logarithmic={range === 'all'} />
      ) : (
        <div className="flex items-center justify-center text-sm" style={{ height: HEIGHT }}>
          <Spinner
            label={top === undefined ? 'Waiting for the top…' : `Reading headers: ${formatInteger(read)} of ${formatInteger(total)}…`}
          />
        </div>
      )}
    </section>
  );
}

function NetworkChart({ samples, logarithmic }: { samples: readonly NetworkSample[]; logarithmic: boolean }) {
  const { frame, width } = useChartWidth();
  const [hover, setHover] = useState<number | null>(null);
  const start = samples[0].time;
  const end = samples[samples.length - 1].time;
  const plot = Math.max(0, width - LEFT - RIGHT);

  const { x, y, line, grid, ticks, base } = useMemo(() => {
    const rates = samples.map((sample) => sample.rate);
    const peak = Math.max(...rates);
    const floor = Math.min(...rates);
    const unit = gridStep(peak);
    const high = logarithmic ? 10 ** Math.ceil(Math.log10(peak)) : Math.ceil((peak * 1.05) / unit) * unit;
    const low = logarithmic ? 10 ** Math.floor(Math.log10(floor)) : 0;
    const scale = (rate: number) => (logarithmic ? Math.log10(rate / low) / Math.log10(high / low) : rate / high);
    const x = (time: number) => LEFT + ((time - start) / Math.max(1, end - start)) * plot;
    const y = (rate: number) => TOP + (1 - scale(rate)) * (HEIGHT - TOP - BOTTOM);
    // A logarithmic axis is gridded at each thousandfold, so at each unit.
    const decades = Math.round(Math.log10(high / low));
    const grid = logarithmic
      ? Array.from({ length: Math.floor(decades / 3) + 1 }, (_, index) => low * 1000 ** index).filter((rate) => rate <= high)
      : Array.from({ length: Math.round(high / unit) + 1 }, (_, index) => index * unit);
    const ticks = Array.from({ length: TICKS }, (_, index) => start + ((end - start) * index) / (TICKS - 1));
    const line = `M${samples.map((sample) => `${x(sample.time).toFixed(1)},${y(sample.rate).toFixed(1)}`).join('L')}`;
    return { x, y, line, grid, ticks, base: HEIGHT - BOTTOM };
  }, [samples, logarithmic, start, end, plot]);

  const hovered = hover === null ? undefined : samples.at(hover);
  const label = (time: number) =>
    new Date(time).toLocaleDateString(undefined, end - start > 2 * 365 * 86_400_000
      ? { year: 'numeric' }
      : { month: 'short', day: 'numeric' });

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (plot <= 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const time = start + ((event.clientX - bounds.left - LEFT) / plot) * (end - start);
    const nearest = samples.reduce(
      (best, sample, index) => (Math.abs(sample.time - time) < Math.abs(samples[best].time - time) ? index : best),
      0
    );
    setHover(nearest);
  };

  return (
    <div ref={frame} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Network hashrate from ${new Date(start).toLocaleDateString()} to ${new Date(end).toLocaleDateString()}, now ${formatHashrate(samples[samples.length - 1].rate)}.`}
          className="block touch-none select-none"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => {
            setHover(null);
          }}
        >
          {grid.map((rate) => (
            <g key={rate}>
              <line
                x1={LEFT}
                x2={width - RIGHT}
                y1={y(rate)}
                y2={y(rate)}
                className="stroke-textMuted"
                strokeOpacity={rate === grid[0] ? 0.35 : 0.12}
                strokeWidth={1}
              />
              <text
                x={LEFT - 8}
                y={y(rate)}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-textMuted text-[11px] tabular-nums"
              >
                {axisRate(rate)}
              </text>
            </g>
          ))}
          {ticks.map((time, index) => (
            <text
              key={time}
              x={x(time)}
              y={HEIGHT - 6}
              textAnchor={index === 0 ? 'start' : index === TICKS - 1 ? 'end' : 'middle'}
              className="fill-textMuted text-[11px] tabular-nums"
            >
              {label(time)}
            </text>
          ))}
          <path d={line} fill="none" className="stroke-accent" strokeWidth={1.5} strokeLinejoin="round" />
          {hovered && (
            <g pointerEvents="none">
              <line
                x1={x(hovered.time)}
                x2={x(hovered.time)}
                y1={TOP}
                y2={base}
                className="stroke-textMuted"
                strokeOpacity={0.5}
                strokeWidth={1}
              />
              <circle cx={x(hovered.time)} cy={y(hovered.rate)} r={4} className="fill-accent stroke-surface" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}
      {hovered && (
        <div
          className="border-accent/40 bg-surface text-textPrimary pointer-events-none absolute top-2 rounded-md border px-2 py-1 text-xs tabular-nums shadow-lg"
          style={{ left: Math.min(Math.max(x(hovered.time) + 10, LEFT), Math.max(LEFT, width - 160)) }}
        >
          <p className="font-medium">{formatHashrate(hovered.rate)}</p>
          <p className="text-textMuted">{new Date(hovered.time).toLocaleDateString()}</p>
        </div>
      )}
    </div>
  );
}
