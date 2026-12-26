import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "cli-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
function cli(...args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
    encoding: "utf8",
    env: { HOME: dir, PATH: process.env.PATH },
  });
}
test("sample logs round-trip through filtered fixture audits", () => {
  for (const fmt of ["json", "csv"]) {
    const path = join(dir, `fills.${fmt}`);
    const sample = cli("sample-fills", `--${fmt}`);
    assert.equal(sample.status, 0);
    writeFileSync(path, sample.stdout);
    const r = cli("audit", "--input", path, "--fixture", "--exchanges", "binance", `--${fmt}`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /Fixture/);
    if (fmt === "json") {
      const report = JSON.parse(r.stdout);
      assert.equal(report.fills.length, 1);
      assert.equal(report.fills[0].slippageBps, 2);
      assert.equal(report.venues[0].key, "binance");
    } else {
      assert.match(r.stdout, /^section,timestamp/);
      assert.match(r.stdout, /symbols,/);
    }
  }
  assert.match(cli("audit", "--input", join(dir, "fills.csv"), "--fixture").stdout, /venues\n/);
});
test("dry default, live guard, notices and unknown cancellation", () => {
  const args = ["reentry-plan", "--symbol", "BTC/USDT", "--side", "buy", "--notional-usd", "100"];
  const plan = JSON.parse(cli(...args, "--fixture").stdout);
  assert.equal(plan.live, false);
  assert.equal(plan.order.payload.type, "LIMIT_MAKER");
  const r = cli(...args, "--live", "--exchange", "hyperliquid");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /SIEBLY.*0.1%/);
  assert.match(r.stderr, /Missing HYPERLIQUID_PRIVATE_KEY/);
  assert.equal(cli(...args, "--fixture", "--live").status, 1);
  assert.equal(cli("cancel-owned", "--exchange", "binance", "--order-id", "42").status, 1);
});
