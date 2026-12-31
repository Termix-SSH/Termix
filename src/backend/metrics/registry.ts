/**
 * What Termix counts for GET /metrics. Labels only ever carry fixed names
 * (features, route patterns, states), never a host, a user or an id.
 *
 * Off unless METRICS_TOKEN or METRICS_ALLOWED_ADDRESSES is set.
 */

export function metricsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(
    env.METRICS_TOKEN?.trim() ||
    env.METRICS_TOKEN_FILE?.trim() ||
    env.METRICS_ALLOWED_ADDRESSES?.trim()
  );
}

// Past this many label sets everything new lands in "other".
const MAX_SERIES = 3000;

type Labels = Record<string, string>;

function labelText(labels: Labels): string {
  return Object.entries(labels)
    .map(([name, value]) => {
      const safe = value
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n");
      return `${name}="${safe}"`;
    })
    .join(",");
}

const line = (name: string, labels: string, value: number) =>
  `${name}${labels ? `{${labels}}` : ""} ${value}`;

const header = (name: string, type: string, help: string) => [
  `# HELP ${name} ${help}`,
  `# TYPE ${name} ${type}`,
];

/** Samples read at scrape time. Nothing is written for an empty list. */
export function family(
  name: string,
  type: "gauge" | "counter",
  help: string,
  samples: Array<[Labels, number]>,
): string[] {
  if (samples.length === 0) return [];
  return [
    ...header(name, type, help),
    ...samples.map(([labels, value]) => line(name, labelText(labels), value)),
  ];
}

class Counter {
  private readonly values = new Map<string, number>();

  constructor(
    private readonly name: string,
    private readonly help: string,
  ) {}

  add(labels: Labels): void {
    let key = labelText(labels);
    if (!this.values.has(key) && this.values.size >= MAX_SERIES) {
      key = labelText(
        Object.fromEntries(Object.keys(labels).map((k) => [k, "other"])),
      );
    }
    this.values.set(key, (this.values.get(key) ?? 0) + 1);
  }

  lines(): string[] {
    if (this.values.size === 0) return [];
    return [
      ...header(this.name, "counter", this.help),
      ...[...this.values].map(([labels, v]) => line(this.name, labels, v)),
    ];
  }

  clear(): void {
    this.values.clear();
  }
}

class Histogram {
  private readonly series = new Map<
    string,
    { buckets: number[]; sum: number; count: number }
  >();

  constructor(
    private readonly name: string,
    private readonly help: string,
    private readonly bounds: number[],
  ) {}

  observe(labels: Labels, seconds: number): void {
    let key = labelText(labels);
    if (!this.series.has(key) && this.series.size >= MAX_SERIES) {
      key = labelText(
        Object.fromEntries(Object.keys(labels).map((k) => [k, "other"])),
      );
    }
    let entry = this.series.get(key);
    if (!entry) {
      entry = { buckets: this.bounds.map(() => 0), sum: 0, count: 0 };
      this.series.set(key, entry);
    }
    const index = this.bounds.findIndex((bound) => seconds <= bound);
    if (index >= 0) entry.buckets[index]++;
    entry.sum += seconds;
    entry.count++;
  }

  lines(): string[] {
    if (this.series.size === 0) return [];
    const out = header(this.name, "histogram", this.help);
    for (const [labels, { buckets, sum, count }] of this.series) {
      const before = labels ? `${labels},` : "";
      let running = 0;
      this.bounds.forEach((bound, i) => {
        running += buckets[i];
        out.push(
          line(`${this.name}_bucket`, `${before}le="${bound}"`, running),
        );
      });
      out.push(line(`${this.name}_bucket`, `${before}le="+Inf"`, count));
      out.push(line(`${this.name}_sum`, labels, sum));
      out.push(line(`${this.name}_count`, labels, count));
    }
    return out;
  }

  clear(): void {
    this.series.clear();
  }
}

const BOUNDS = [0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 10];

const httpRequests = new Counter(
  "termix_http_requests_total",
  "HTTP requests answered, by route pattern.",
);
const httpSeconds = new Histogram(
  "termix_http_request_duration_seconds",
  "Time to answer an HTTP request.",
  BOUNDS,
);
const databaseSeconds = new Histogram(
  "termix_database_query_duration_seconds",
  "Time a database query took. A write includes saving it to disk.",
  BOUNDS,
);
const alertsSent = new Counter(
  "termix_alerts_sent_total",
  "Alerts sent to a channel.",
);

export function observeRequest(
  method: string,
  route: string,
  status: number,
  seconds: number,
): void {
  const labels = { method, route };
  httpRequests.add({ ...labels, status: `${Math.floor(status / 100)}xx` });
  httpSeconds.observe(labels, seconds);
}

export function observeQuery(sql: string, seconds: number): void {
  if (!metricsOn()) return;
  const read = /^\s*(select|with|pragma|show)\b/i.test(sql);
  databaseSeconds.observe({ kind: read ? "read" : "write" }, seconds);
}

export function countAlert(channel: string, ok: boolean): void {
  alertsSent.add({ channel, result: ok ? "sent" : "failed" });
}

const sessionCounts = new Map<string, () => number>();
const sockets = new Map<string, number>();

/** A feature says how many sessions of a kind it holds right now. */
export function countSessions(type: string, count: () => number): void {
  sessionCounts.set(type, count);
}

/** One open WebSocket of a feature. Call the result when it closes. */
export function socketOpened(feature: string): () => void {
  sockets.set(feature, (sockets.get(feature) ?? 0) + 1);
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    sockets.set(feature, (sockets.get(feature) ?? 1) - 1);
  };
}

/** Everything counted as it happens, as Prometheus text lines. */
export function countedLines(): string[] {
  return [
    ...family(
      "termix_open_sessions",
      "gauge",
      "Sessions open on hosts, by type.",
      [...sessionCounts].map(([type, count]) => [{ type }, count()]),
    ),
    ...family(
      "termix_open_websockets",
      "gauge",
      "WebSockets open, by feature.",
      [...sockets].map(([feature, count]) => [{ feature }, count]),
    ),
    ...alertsSent.lines(),
    ...httpRequests.lines(),
    ...httpSeconds.lines(),
    ...databaseSeconds.lines(),
  ];
}

export function resetMetricsForTests(): void {
  for (const metric of [
    httpRequests,
    httpSeconds,
    databaseSeconds,
    alertsSent,
  ]) {
    metric.clear();
  }
  sessionCounts.clear();
  sockets.clear();
}
