"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
export const LogLevelSchema = z.enum(["info", "warn", "error", "fatal"]);
export type LogLevel = z.infer<typeof LogLevelSchema>;
export const BucketIntervalSchema = z.enum(["1m", "5m", "15m", "1h"]);
export type BucketInterval = z.infer<typeof BucketIntervalSchema>;
export const TelemetryQuerySchema = z.object({
  service: z.string().trim().min(1),
  metric: z.string().trim().min(1),
  region: z.string().trim().min(1),
  level: z.union([z.literal("all"), LogLevelSchema]),
  search: z.string().trim().max(120),
  windowMinutes: z.number().int().min(15).max(10080),
  bucket: BucketIntervalSchema,
  cursor: z.string().nullable(),
  limit: z.number().int().min(10).max(100),
});
export type TelemetryQuery = z.infer<typeof TelemetryQuerySchema>;
export interface TelemetryEvent {
  id: string;
  seq: number;
  recordedAt: string;
  serviceName: string;
  metricName: string;
  level: LogLevel;
  value: number;
  message: string;
  traceId: string;
  labels: {
    region: string;
    partition: string;
    instance: string;
    statusCode: number;
  };
}

export interface MetricBucket {
  bucketStart: string;
  count: number;
  avg: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  errorCount: number;
}

export interface QueryPlanInsight {
  sqlPreview: string;
  prunedPartitions: string[];
  activeIndex: string;
  scanMethod: "BRIN + Bitmap Heap Scan" | "Composite Index Only Scan" | "Continuous Aggregate Rollup";
  buffersHitPct: number;
  rowsScanned: number;
  rowsReturned: number;
}

export interface TelemetryResponse {
  summary: {
    totalMatchedRows: number;
    estimatedDatasetRows: number;
    avgLatency: number;
    p95Latency: number;
    p99Latency: number;
    errorRatePct: number;
    throughputEps: number;
  };
  bucketSize: BucketInterval;
  series: MetricBucket[];
  logs: TelemetryEvent[];
  nextCursor: string | null;
  queryDurationMs: number;
  plan: QueryPlanInsight;
}

const SERVICES = ["auth-api", "ingest-worker", "ledger-core", "search-gateway"] as const;
const METRICS = ["request_latency_ms", "ingest_batch_ms", "db_pool_wait_ms"] as const;
const REGIONS = ["all", "ap-south-1", "us-east-1", "eu-central-1"] as const;
const LEVELS: LogLevel[] = ["info", "info", "info", "info", "warn", "error", "fatal"];

const BUCKET_MS: Record<BucketInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
};

function recommendBucketForWindow(windowMinutes: number): BucketInterval {
  if (windowMinutes <= 60) return "1m";
  if (windowMinutes <= 360) return "5m";
  if (windowMinutes <= 1440) return "15m";
  return "1h";
}

function computePercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function generateSingleEvent(seq: number, tsMs: number): TelemetryEvent {
  const serviceName = SERVICES[seq % SERVICES.length];
  const metricName = METRICS[(seq * 3) % METRICS.length];
  const region = REGIONS[1 + (seq % (REGIONS.length - 1))];
  const level = LEVELS[(seq * 7 + (seq % 5)) % LEVELS.length];

  const base =
    serviceName === "ledger-core"
      ? 38
      : serviceName === "ingest-worker"
      ? 62
      : serviceName === "search-gateway"
      ? 29
      : 19;

  const wave = Math.sin(tsMs / 1_800_000) * 12;
  const jitter = (seq % 17) * 1.4;
  const outlier =
    level === "fatal"
      ? 310 + (seq % 90)
      : level === "error"
      ? 165 + (seq % 75)
      : level === "warn"
      ? 65 + (seq % 35)
      : 0;

  const value = Number(Math.max(2, base + wave + jitter + outlier).toFixed(2));
  const statusCode =
    level === "fatal" ? 503 : level === "error" ? 500 : level === "warn" ? 429 : 200;
  const iso = new Date(tsMs).toISOString();

  return {
    id: `evt_${seq.toString(36)}_${tsMs.toString(36)}`,
    seq,
    recordedAt: iso,
    serviceName,
    metricName,
    level,
    value,
    traceId: `tr_${((seq * 2654435761) >>> 0).toString(16).padStart(8, "0")}`,
    message:
      level === "error" || level === "fatal"
        ? `[${statusCode}] ${metricName} SLA breach on ${serviceName} (${value}ms)`
        : `${serviceName} flushed batch window in ${value}ms`,
    labels: {
      region,
      partition: `telemetry_p_${iso.slice(0, 10).replace(/-/g, "_")}`,
      instance: `${region}-node-${(seq % 6) + 1}`,
      statusCode,
    },
  };
}

function createSeededEvents(count = 3600): TelemetryEvent[] {
  const now = Date.now();
  const events: TelemetryEvent[] = [];

  for (let i = 0; i < count; i++) {
    const ratio = i / count;
    const ts = now - Math.floor(Math.pow(ratio, 1.2) * 48 * 60 * 60 * 1000);
    events.push(generateSingleEvent(count - i, ts));
  }

  return events.sort((a, b) => b.seq - a.seq);
}

async function executeTelemetryQuery(
  rawQuery: TelemetryQuery,
  allEvents: TelemetryEvent[],
  totalDatasetRows: number,
  signal?: AbortSignal
): Promise<TelemetryResponse> {
  const startedAt = performance.now();
  const parsed = TelemetryQuerySchema.parse(rawQuery);

  await new Promise<void>((resolve, reject) => {
    const delay = parsed.windowMinutes > 1440 ? 150 : 95;
    const timer = setTimeout(resolve, delay);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        },
        { once: true }
      );
    }
  });

  const nowMs = Date.now();
  const cutoffMs = nowMs - parsed.windowMinutes * 60_000;
  const searchLower = parsed.search.toLowerCase();
  const matched: TelemetryEvent[] = [];
  for (const ev of allEvents) {
    const evMs = Date.parse(ev.recordedAt);
    if (Number.isNaN(evMs) || evMs < cutoffMs) continue;
    if (ev.serviceName !== parsed.service) continue;
    if (ev.metricName !== parsed.metric) continue;
    if (parsed.region !== "all" && ev.labels.region !== parsed.region) continue;
    if (parsed.level !== "all" && ev.level !== parsed.level) continue;

    if (searchLower.length > 0) {
      const hay = `${ev.message} ${ev.traceId} ${ev.labels.instance} ${ev.id}`.toLowerCase();
      if (!hay.includes(searchLower)) continue;
    }
    matched.push(ev);
  }
  const stepMs = BUCKET_MS[parsed.bucket];
  const bucketGroups = new Map<number, { values: number[]; errorCount: number }>();

  let totalSum = 0;
  let totalErrors = 0;
  const allValues: number[] = [];

  for (const ev of matched) {
    const evMs = Date.parse(ev.recordedAt);
    const key = Math.floor(evMs / stepMs) * stepMs;
    const isErr = ev.level === "error" || ev.level === "fatal" ? 1 : 0;

    totalSum += ev.value;
    totalErrors += isErr;
    allValues.push(ev.value);

    const grp = bucketGroups.get(key);
    if (!grp) {
      bucketGroups.set(key, { values: [ev.value], errorCount: isErr });
    } else {
      grp.values.push(ev.value);
      grp.errorCount += isErr;
    }
  }

  const series: MetricBucket[] = Array.from(bucketGroups.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([bucketMs, grp]) => {
      const sorted = [...grp.values].sort((a, b) => a - b);
      const sum = sorted.reduce((acc, v) => acc + v, 0);
      return {
        bucketStart: new Date(bucketMs).toISOString(),
        count: sorted.length,
        avg: Number((sum / sorted.length).toFixed(2)),
        p50: computePercentile(sorted, 50),
        p95: computePercentile(sorted, 95),
        p99: computePercentile(sorted, 99),
        min: sorted[0] ?? 0,
        max: sorted[sorted.length - 1] ?? 0,
        errorCount: grp.errorCount,
      };
    });
  const cursorSeq = parsed.cursor ? Number(parsed.cursor) : Number.POSITIVE_INFINITY;
  const afterCursor = matched.filter((ev) => ev.seq < cursorSeq);
  const pageLogs = afterCursor.slice(0, parsed.limit);
  const nextCursor =
    afterCursor.length > parsed.limit && pageLogs.length > 0
      ? String(pageLogs[pageLogs.length - 1].seq)
      : null;
  const partitionDays = Math.max(1, Math.ceil(parsed.windowMinutes / 1440) + 1);
  const prunedPartitions: string[] = [];
  for (let d = 0; d < partitionDays; d++) {
    const dayStr = new Date(nowMs - d * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "_");
    prunedPartitions.push(`telemetry_p_${dayStr}`);
  }

  const isRollup = parsed.windowMinutes >= 1440 && parsed.search.length === 0;
  const scanMethod: QueryPlanInsight["scanMethod"] = isRollup
    ? "Continuous Aggregate Rollup"
    : parsed.level === "error" || parsed.level === "fatal"
    ? "Composite Index Only Scan"
    : "BRIN + Bitmap Heap Scan";

  const activeIndex =
    parsed.level === "error" || parsed.level === "fatal"
      ? "idx_telemetry_errors_partial (service, recorded_at DESC) WHERE level IN ('error','fatal')"
      : isRollup
      ? "cagg_telemetry_15m_rollup_pkey (service_name, metric_name, bucket)"
      : "idx_telemetry_recorded_at_brin + idx_service_metric_ts";

  const sqlPreview = `SELECT date_bin('${parsed.bucket}', recorded_at, TIMESTAMP '2026-01-01') AS bucket,
       count(*) AS samples,
       round(avg(value)::numeric, 2) AS avg_val,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY value) AS p95_val
FROM ${isRollup ? "telemetry_rollup_hourly" : "telemetry_events"}
WHERE recorded_at >= NOW() - INTERVAL '${parsed.windowMinutes} minutes'
  AND service_name = '${parsed.service}'
  AND metric_name = '${parsed.metric}'${
    parsed.region !== "all" ? `\n  AND labels->>'region' = '${parsed.region}'` : ""
  }${parsed.level !== "all" ? `\n  AND level = '${parsed.level}'` : ""}${
    parsed.search ? `\n  AND message ILIKE '%${parsed.search.replace(/'/g, "''")}%'` : ""
  }
GROUP BY 1 ORDER BY 1 ASC;`;

  const scaleFactor = 32_500;
  const sortedAll = [...allValues].sort((a, b) => a - b);
  const scaledMatched = matched.length * scaleFactor;
  const windowSeconds = Math.max(1, parsed.windowMinutes * 60);
  const elapsed = Number((performance.now() - startedAt).toFixed(1));

  return {
    summary: {
      totalMatchedRows: scaledMatched,
      estimatedDatasetRows: totalDatasetRows,
      avgLatency: sortedAll.length ? Number((totalSum / sortedAll.length).toFixed(2)) : 0,
      p95Latency: computePercentile(sortedAll, 95),
      p99Latency: computePercentile(sortedAll, 99),
      errorRatePct: matched.length ? Number(((totalErrors / matched.length) * 100).toFixed(2)) : 0,
      throughputEps: Number((scaledMatched / windowSeconds).toFixed(1)),
    },
    bucketSize: parsed.bucket,
    series,
    logs: pageLogs,
    nextCursor,
    queryDurationMs: elapsed,
    plan: {
      sqlPreview,
      prunedPartitions,
      activeIndex,
      scanMethod,
      buffersHitPct: isRollup ? 99.8 : 96.4,
      rowsScanned: isRollup ? series.length * 4 : matched.length * 14,
      rowsReturned: series.length,
    },
  };
}
function LatencySeriesChart({
  series,
  bucketSize,
}: {
  series: MetricBucket[];
  bucketSize: BucketInterval;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 920;
  const height = 220;
  const padLeft = 48;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxY = useMemo(() => {
    if (series.length === 0) return 100;
    const peak = Math.max(...series.map((b) => b.p95), 10);
    return Math.ceil(peak * 1.15);
  }, [series]);

  if (series.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-slate-400 border border-dashed border-slate-800 rounded-lg">
        No time-series buckets match the current filter criteria.
      </div>
    );
  }

  const getX = (idx: number) =>
    series.length === 1
      ? padLeft + plotW / 2
      : padLeft + (idx / (series.length - 1)) * plotW;
  const getY = (val: number) => padTop + plotH - (val / maxY) * plotH;

  const p95Points = series.map((b, i) => `${getX(i).toFixed(1)},${getY(b.p95).toFixed(1)}`).join(" ");
  const avgPoints = series.map((b, i) => `${getX(i).toFixed(1)},${getY(b.avg).toFixed(1)}`).join(" ");

  const areaPath =
    series.length > 1
      ? `M ${getX(0).toFixed(1)} ${(padTop + plotH).toFixed(1)} ` +
        series.map((b, i) => `L ${getX(i).toFixed(1)} ${getY(b.p95).toFixed(1)}`).join(" ") +
        ` L ${getX(series.length - 1).toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : "";

  const hovered = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : null;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(maxY * t));

  return (
    <div className="relative select-none">
      {/* Legend & Hover Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="w-3 h-0.5 bg-amber-400 inline-block" /> p95 Latency
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="w-3 h-0.5 bg-sky-400 inline-block" /> Avg Latency
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" /> Error Spike
          </span>
        </div>

        {hovered ? (
          <div className="font-mono text-[11px] bg-slate-950 border border-slate-700 px-2.5 py-1 rounded text-slate-200">
            {new Date(hovered.bucketStart).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}{" "}
            ({bucketSize}) · avg:{" "}
            <span className="text-sky-400">{hovered.avg}ms</span> · p95:{" "}
            <span className="text-amber-300">{hovered.p95}ms</span> · p99:{" "}
            <span className="text-rose-300">{hovered.p99}ms</span> · errs:{" "}
            <span className="text-rose-400">{hovered.errorCount}</span>
          </div>
        ) : (
          <div className="text-[11px] text-slate-500">Hover chart points to inspect bucket percentiles</div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-56 overflow-visible bg-slate-950/60 border border-slate-800/80 rounded-lg"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="p95Fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal Gridlines */}
        {yTicks.map((tick) => {
          const y = getY(tick);
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#1e293b"
                strokeDasharray="3 3"
              />
              <text
                x={padLeft - 8}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-500 text-[10px] font-mono"
              >
                {tick}ms
              </text>
            </g>
          );
        })}
        {areaPath && <path d={areaPath} fill="url(#p95Fill)" />}
        {series.length > 1 && (
          <>
            <polyline
              fill="none"
              stroke="#fbbf24"
              strokeWidth="2"
              points={p95Points}
            />
            <polyline
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2"
              points={avgPoints}
            />
          </>
        )}
        {series.map((b, i) => {
          const cx = getX(i);
          const cyP95 = getY(b.p95);
          const colWidth = Math.max(8, plotW / Math.max(1, series.length));
          return (
            <g key={b.bucketStart}>
              {b.errorCount > 0 && (
                <circle
                  cx={cx}
                  cy={cyP95}
                  r={hoverIdx === i ? 5 : 3.2}
                  className="fill-rose-500 stroke-slate-950"
                  strokeWidth="1.2"
                />
              )}
              {hoverIdx === i && (
                <>
                  <line
                    x1={cx}
                    y1={padTop}
                    x2={cx}
                    y2={padTop + plotH}
                    stroke="#64748b"
                    strokeDasharray="2 2"
                  />
                  <circle cx={cx} cy={getY(b.avg)} r={4} className="fill-sky-400" />
                  <circle cx={cx} cy={cyP95} r={4} className="fill-amber-400" />
                </>
              )}

              <rect
                x={cx - colWidth / 2}
                y={padTop}
                width={colWidth}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
              />
            </g>
          );
        })}
        {[0, Math.floor(series.length / 2), series.length - 1]
          .filter((idx, pos, arr) => idx >= 0 && arr.indexOf(idx) === pos)
          .map((idx) => (
            <text
              key={idx}
              x={getX(idx)}
              y={height - 8}
              textAnchor="middle"
              className="fill-slate-500 text-[10px] font-mono"
            >
              {new Date(series[idx].bucketStart).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </text>
          ))}
      </svg>
    </div>
  );
}
export default function EnhancedTelemetryPlatformPage() {
  const [events, setEvents] = useState<TelemetryEvent[]>(() => createSeededEvents(3600));
  const [totalDatasetRows, setTotalDatasetRows] = useState<number>(117_000_000);
  const seqCounterRef = useRef<number>(3601);
  const [service, setService] = useState<string>("ledger-core");
  const [metric, setMetric] = useState<string>("request_latency_ms");
  const [region, setRegion] = useState<string>("all");
  const [level, setLevel] = useState<"all" | LogLevel>("all");
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");
  const [windowMinutes, setWindowMinutes] = useState<number>(360);
  const [autoBucket, setAutoBucket] = useState<boolean>(true);
  const [manualBucket, setManualBucket] = useState<BucketInterval>("5m");
  const [liveIngest, setLiveIngest] = useState<boolean>(true);
  const [ingestedBatchCount, setIngestedBatchCount] = useState<number>(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [accumulatedLogs, setAccumulatedLogs] = useState<TelemetryEvent[]>([]);
  const [selectedLog, setSelectedLog] = useState<TelemetryEvent | null>(null);
  const [showSqlPlan, setShowSqlPlan] = useState<boolean>(true);
  const [data, setData] = useState<TelemetryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const effectiveBucket: BucketInterval = autoBucket
    ? recommendBucketForWindow(windowMinutes)
    : manualBucket;
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setCursor(null);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => {
    setCursor(null);
  }, [service, metric, region, level, windowMinutes, effectiveBucket]);
  useEffect(() => {
    if (!liveIngest) return;
    const interval = setInterval(() => {
      const now = Date.now();
      const batchSize = 12;
      const incoming: TelemetryEvent[] = [];

      for (let i = 0; i < batchSize; i++) {
        const nextSeq = seqCounterRef.current++;
        incoming.push(generateSingleEvent(nextSeq, now - i * 120));
      }
      setEvents((prev) => {
        const merged = [...incoming.reverse(), ...prev];
        return merged.length > 4500 ? merged.slice(0, 4500) : merged;
      });
      setTotalDatasetRows((prev) => prev + batchSize * 850);
      setIngestedBatchCount((prev) => prev + 1);
    }, 2500);

    return () => clearInterval(interval);
  }, [liveIngest]);
  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);

    executeTelemetryQuery(
      {
        service,
        metric,
        region,
        level,
        search: debouncedSearch,
        windowMinutes,
        bucket: effectiveBucket,
        cursor,
        limit: 20,
      },
      events,
      totalDatasetRows,
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setData(res);
        setAccumulatedLogs((prev) => (cursor === null ? res.logs : [...prev, ...res.logs]));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (!controller.signal.aborted) {
          setErrorMsg(err instanceof Error ? err.message : "Query execution failed");
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    service,
    metric,
    region,
    level,
    debouncedSearch,
    windowMinutes,
    effectiveBucket,
    cursor,
    events,
    totalDatasetRows,
  ]);

  const handleExportJson = useCallback(() => {
    if (!data) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      filters: { service, metric, region, level, windowMinutes, bucket: effectiveBucket },
      summary: data.summary,
      series: data.series,
      sampleLogs: accumulatedLogs.slice(0, 50),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `telemetry_${service}_${effectiveBucket}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, [data, service, metric, region, level, windowMinutes, effectiveBucket, accumulatedLogs]);

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-6 font-sans">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Top Operational Header */}
        <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl md:text-2xl font-semibold tracking-tight">
                Time-Series Telemetry &amp; Log Analytics
              </h1>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
                100M+ Partitioned Store
              </span>
            </div>
            <p className="text-xs md:text-sm text-slate-400 mt-0.5">
              Declarative range partitioning, auto-downsampled rollups, keyset pagination, and EXPLAIN plan inspection
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setLiveIngest((v) => !v)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium border transition ${
                liveIngest
                  ? "bg-emerald-950/70 border-emerald-700 text-emerald-200"
                  : "bg-slate-900 border-slate-700 text-slate-300"
              }`}
            >
              {liveIngest
                ? `● Live Batch Ingest (${ingestedBatchCount} batches)`
                : "○ Ingest Paused"}
            </button>

            <button
              type="button"
              onClick={() => setShowSqlPlan((v) => !v)}
              className="px-3 py-1.5 rounded-md text-xs font-medium bg-slate-900 border border-slate-700 text-slate-200 hover:bg-slate-800"
            >
              {showSqlPlan ? "Hide Query Plan" : "Show Query Plan"}
            </button>

            <button
              type="button"
              onClick={handleExportJson}
              disabled={!data}
              className="px-3 py-1.5 rounded-md text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white"
            >
              Export Snapshot
            </button>
          </div>
        </header>
        <section
          aria-label="Telemetry Summary Metrics"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3"
        >
          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-400">Total Table Rows</div>
            <div className="text-base font-mono font-semibold text-emerald-400 mt-0.5">
              {(data?.summary.estimatedDatasetRows ?? totalDatasetRows).toLocaleString()}
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-400">Matched Window Rows</div>
            <div className="text-base font-mono font-semibold text-slate-100 mt-0.5">
              {(data?.summary.totalMatchedRows ?? 0).toLocaleString()}
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-400">p95 / p99 Latency</div>
            <div className="text-base font-mono font-semibold text-amber-300 mt-0.5">
              {data?.summary.p95Latency ?? 0}ms{" "}
              <span className="text-xs text-slate-400">/ {data?.summary.p99Latency ?? 0}ms</span>
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-400">Error Rate</div>
            <div
              className={`text-base font-mono font-semibold mt-0.5 ${
                (data?.summary.errorRatePct ?? 0) > 15 ? "text-rose-400" : "text-slate-100"
              }`}
            >
              {data?.summary.errorRatePct ?? 0}%
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-400">Ingest Throughput</div>
            <div className="text-base font-mono font-semibold text-sky-300 mt-0.5">
              {(data?.summary.throughputEps ?? 0).toLocaleString()} /s
            </div>
          </div>

          <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3">
            <div className="text-[11px] text-slate-400">DB Execution Time</div>
            <div className="text-base font-mono font-semibold text-sky-400 mt-0.5">
              {loading ? "running..." : `${data?.queryDurationMs ?? 0} ms`}
            </div>
          </div>
        </section>

        {/* Multi-Dimensional Query Controls */}
        <section
          aria-label="Query Filters"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 bg-slate-900/80 border border-slate-800 p-4 rounded-lg"
        >
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Service
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded px-2.5 py-2 text-sm text-slate-100"
            >
              {SERVICES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Metric Series
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded px-2.5 py-2 text-sm text-slate-100"
            >
              {METRICS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Region Label
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded px-2.5 py-2 text-sm text-slate-100"
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r === "all" ? "all regions" : r}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Severity Level
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value as "all" | LogLevel)}
              className="bg-slate-950 border border-slate-700 rounded px-2.5 py-2 text-sm text-slate-100"
            >
              <option value="all">all levels</option>
              <option value="info">info</option>
              <option value="warn">warn</option>
              <option value="error">error</option>
              <option value="fatal">fatal</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Time Window
            <select
              value={windowMinutes}
              onChange={(e) => setWindowMinutes(Number(e.target.value))}
              className="bg-slate-950 border border-slate-700 rounded px-2.5 py-2 text-sm text-slate-100"
            >
              <option value={60}>Last 1 hour</option>
              <option value={360}>Last 6 hours</option>
              <option value={1440}>Last 24 hours</option>
              <option value={2880}>Last 48 hours</option>
            </select>
          </label>

          <div className="flex flex-col gap-1 text-xs text-slate-300">
            <div className="flex items-center justify-between">
              <span>Rollup Bucket</span>
              <button
                type="button"
                onClick={() => setAutoBucket((v) => !v)}
                className="text-[10px] font-mono text-sky-400 hover:underline"
              >
                {autoBucket ? "auto" : "manual"}
              </button>
            </div>
            <select
              value={effectiveBucket}
              disabled={autoBucket}
              onChange={(e) => setManualBucket(e.target.value as BucketInterval)}
              className="bg-slate-950 border border-slate-700 disabled:opacity-70 rounded px-2.5 py-2 text-sm text-slate-100"
            >
              <option value="1m">1 minute</option>
              <option value="5m">5 minutes</option>
              <option value="15m">15 minutes</option>
              <option value="1h">1 hour</option>
            </select>
          </div>

          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Search (300ms Debounce)
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="traceId, node, error..."
              className="bg-slate-950 border border-slate-700 rounded px-2.5 py-2 text-sm text-slate-100 placeholder:text-slate-500"
            />
          </label>
        </section>

        {errorMsg && (
          <div
            role="alert"
            className="bg-rose-950/60 border border-rose-700 text-rose-200 px-4 py-3 rounded-lg text-sm"
          >
            {errorMsg}
          </div>
        )}

        {/* Main Chart + DBMS Query Plan Split */}
        <div className={`grid grid-cols-1 ${showSqlPlan ? "lg:grid-cols-3" : ""} gap-5`}>
          <section
            className={`${
              showSqlPlan ? "lg:col-span-2" : ""
            } bg-slate-900/70 border border-slate-800 rounded-lg p-4 space-y-3`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-medium">
                  Percentile Aggregation: <span className="font-mono text-sky-300">{metric}</span>
                </h2>
                <p className="text-xs text-slate-400">
                  {data?.series.length ?? 0} downsampled buckets ({effectiveBucket}) · avg baseline:{" "}
                  <span className="font-mono text-slate-200">{data?.summary.avgLatency ?? 0}ms</span>
                </p>
              </div>
              <span className="text-[11px] font-mono px-2 py-1 rounded bg-slate-950 border border-slate-800 text-slate-300">
                Scan: {data?.plan.scanMethod ?? "BRIN + Bitmap Heap Scan"}
              </span>
            </div>

            <LatencySeriesChart series={data?.series ?? []} bucketSize={effectiveBucket} />
          </section>

          {showSqlPlan && data && (
            <aside className="bg-slate-900/70 border border-slate-800 rounded-lg p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-200">
                    DBMS Partition &amp; Plan Inspector
                  </h2>
                  <span className="text-[11px] font-mono text-emerald-400">
                    Cache Hit {data.plan.buffersHitPct}%
                  </span>
                </div>

                <div className="text-[11px] space-y-1 text-slate-300">
                  <div>
                    <span className="text-slate-500">Pruned Partitions:</span>{" "}
                    <span className="font-mono text-sky-300">
                      {data.plan.prunedPartitions.join(", ")}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Index Path:</span>{" "}
                    <span className="font-mono text-amber-300">{data.plan.activeIndex}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Rows Scanned / Returned:</span>{" "}
                    <span className="font-mono">
                      {data.plan.rowsScanned.toLocaleString()} → {data.plan.rowsReturned} buckets
                    </span>
                  </div>
                </div>

                <pre className="text-[11px] font-mono bg-slate-950 border border-slate-800 rounded p-2.5 overflow-x-auto text-slate-300 leading-relaxed">
                  {data.plan.sqlPreview}
                </pre>
              </div>

              <p className="text-[11px] text-slate-500">
                Wide windows automatically switch to pre-aggregated rollup tables to avoid scanning 100M+ raw rows.
              </p>
            </aside>
          )}
        </div>

        {/* Keyset-Paginated Log Stream + Selected Event JSONB Inspector */}
        <div className={`grid grid-cols-1 ${selectedLog ? "lg:grid-cols-3" : ""} gap-5`}>
          <section
            className={`${
              selectedLog ? "lg:col-span-2" : ""
            } bg-slate-900/70 border border-slate-800 rounded-lg overflow-hidden`}
          >
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-medium">Partitioned Log Stream (Keyset Cursor)</h2>
                <p className="text-xs text-slate-400">
                  Click any row to inspect JSONB labels, trace ID, and partition key
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Loaded {accumulatedLogs.length} rows
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 bg-slate-950/60">
                    <th className="py-2.5 px-3 font-medium">Timestamp</th>
                    <th className="py-2.5 px-3 font-medium">Level</th>
                    <th className="py-2.5 px-3 font-medium">Region</th>
                    <th className="py-2.5 px-3 font-medium">Value</th>
                    <th className="py-2.5 px-3 font-medium">Trace ID</th>
                    <th className="py-2.5 px-3 font-medium">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono">
                  {accumulatedLogs.map((ev) => {
                    const isSelected = selectedLog?.id === ev.id;
                    return (
                      <tr
                        key={ev.id}
                        onClick={() => setSelectedLog(isSelected ? null : ev)}
                        className={`cursor-pointer transition ${
                          isSelected ? "bg-sky-950/50" : "hover:bg-slate-800/40"
                        }`}
                      >
                        <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                          {new Date(ev.recordedAt).toLocaleTimeString()}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              ev.level === "fatal" || ev.level === "error"
                                ? "bg-rose-950 text-rose-300 border border-rose-800"
                                : ev.level === "warn"
                                ? "bg-amber-950 text-amber-300 border border-amber-800"
                                : "bg-emerald-950 text-emerald-300 border border-emerald-800"
                            }`}
                          >
                            {ev.level}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-slate-400 whitespace-nowrap">
                          {ev.labels.region}
                        </td>
                        <td className="py-2 px-3 text-sky-300 whitespace-nowrap">{ev.value}ms</td>
                        <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{ev.traceId}</td>
                        <td className="py-2 px-3 text-slate-200">{ev.message}</td>
                      </tr>
                    );
                  })}
                  {!loading && accumulatedLogs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400 font-sans">
                        No log rows match the current filter criteria.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {data?.nextCursor && (
              <div className="p-3 border-t border-slate-800 bg-slate-950/40 flex justify-center">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setCursor(data.nextCursor)}
                  className="px-4 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-200"
                >
                  {loading ? "Loading next cursor page..." : "Load Older Logs (Cursor Pagination)"}
                </button>
              </div>
            )}
          </section>
          {selectedLog && (
            <aside className="bg-slate-900/70 border border-slate-800 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h3 className="text-sm font-semibold">Event Payload &amp; Labels</h3>
                <button
                  type="button"
                  onClick={() => setSelectedLog(null)}
                  className="text-xs text-slate-400 hover:text-slate-200"
                >
                  Close
                </button>
              </div>
              <pre className="text-xs font-mono bg-slate-950 border border-slate-800 rounded p-3 overflow-x-auto text-emerald-300">
                {JSON.stringify(selectedLog, null, 2)}
              </pre>
            </aside>
          )}
        </div>
      </div>
    </main>
  );
}
