import type { Report, Summary } from "./audit.js";

type Row = Record<string, unknown>;
function cell(value: unknown) {
  const s = Array.isArray(value) ? value.join(" | ") : String(value ?? "");
  if (typeof value === "number") return s;
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
function table(rows: Row[]) {
  const columns = Object.keys(rows[0] ?? {});
  const lines = [
    columns,
    ...rows.map((row) =>
      columns.map((c) => {
        const v = row[c];
        return typeof v === "number"
          ? String(+v.toPrecision(8))
          : Array.isArray(v)
            ? v.join(", ")
            : String(v ?? "-");
      }),
    ),
  ];
  const widths = columns.map((_, i) =>
    lines.reduce((n, line) => Math.max(n, line[i]?.length ?? 0), 0),
  );
  return lines
    .map((line) =>
      line
        .map((s, i) => s.padEnd(widths[i] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
export function render(report: Report, format: "csv" | "json" | "table" = "table") {
  if (format === "json") return JSON.stringify(report, null, 2);
  const groups = Object.entries(report) as [string, Row[]][];
  if (format === "csv") {
    const rows: Row[] = groups.flatMap(([section, items]) =>
      items.map((row) => ({ section, ...row })),
    );
    const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    return [
      columns.join(","),
      ...rows.map((row) => columns.map((c) => cell(row[c])).join(",")),
    ].join("\n");
  }
  function ranking(rows: Summary[]) {
    return table(
      rows.map((r) => ({
        key: r.key,
        fills: r.fillCount,
        USD: r.notionalUsd,
        "slip.avg": r.avgSlippageBps,
        "slip.med": r.medianSlippageBps,
        "IS.avg": r.avgShortfallBps,
        "IS.USD": r.shortfallUsd,
        "1m.avg": r.avgMarkout1mBps,
        "5m.avg": r.avgMarkout5mBps,
        "15m.avg": r.avgMarkout15mBps,
        toxic: r.toxic,
      })),
    );
  }
  const trades = report.fills.map((r, i) => ({
    "#": i + 1,
    timestamp: r.timestamp,
    exchange: r.exchange,
    symbol: r.symbol,
    side: r.side,
    fill: r.fillPrice,
    qty: r.qty,
    arrival: r.arrivalPrice,
    source: r.arrivalSource,
    mid: r.mid,
  }));
  const costs = report.fills.map((r, i) => ({
    "#": i + 1,
    USD: r.notionalUsd,
    fee: r.feeUsd,
    slip: r.slippageBps,
    IS: r.shortfallBps,
    "IS.USD": r.shortfallUsd,
    "1m": r.markout1mBps,
    "5m": r.markout5mBps,
    "15m": r.markout15mBps,
    toxic: r.toxic,
    warnings: r.warnings,
  }));
  const dollars = report.fills.map((r, i) => ({
    "#": i + 1,
    "1m.USD": r.markout1mUsd,
    "5m.USD": r.markout5mUsd,
    "15m.USD": r.markout15mUsd,
    bid: r.bid,
    ask: r.ask,
    type: r.orderType,
  }));
  return [
    `fills\n${table(trades)}`,
    `costs and markouts (bps unless USD, fee in USD)\n${table(costs)}`,
    `markout dollars and current quotes\n${table(dollars)}`,
    `venues\n${ranking(report.venues)}`,
    `symbols\n${ranking(report.symbols)}`,
  ].join("\n\n");
}
