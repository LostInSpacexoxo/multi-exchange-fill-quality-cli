import type { Report } from "./audit.js";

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
          ? String(+v.toFixed(5))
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
  return groups.map(([name, rows]) => `${name}\n${table(rows)}`).join("\n\n");
}
