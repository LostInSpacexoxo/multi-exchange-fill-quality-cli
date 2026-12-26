import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "fill-quality-pack-"));
const name = "multi-exchange-fill-quality-cli";
const run = (bin, args, cwd = dir) =>
  execFileSync(bin, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, npm_config_cache: join(dir, "cache") },
  });
try {
  const filename = run(
    "npm",
    ["pack", "--silent", "--ignore-scripts", "--pack-destination", dir],
    process.cwd(),
  ).trim();
  const files = run("tar", ["-tzf", filename]).trim().split("\n");
  const allowed =
    /^package\/(?:package\.json|README\.md|LICENSE|dist\/(?:index|input|audit|market|render|orders|journal|reentry|cli)(?:\.d\.ts|\.js))$/;
  const forbidden =
    /\/workspace|\/home\/box|-----BEGIN [\w ]*PRIVATE KEY-----|(?:npm_|gh[pousr]_|github_pat_)[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16}|(?:api[_-]?(?:secret|key)|private[_-]?key|password|passphrase|_authToken|token)["']?\s*[:=]\s*["'][^"'\n]{6,}["']|\b(?:0x)?[a-f0-9]{64}\b|node:test/i;
  for (const file of files) {
    assert.ok(allowed.test(file), "Unexpected artifact in package");
    const body = run("tar", ["-xOzf", filename, file]);
    assert.ok(!forbidden.test(body), `Potential sensitive content or test artifact in ${file}`);
  }
  console.log(`Scanned ${files.length} tarball files`);
  writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
  run("npm", ["install", "--ignore-scripts", "--no-fund", "--no-audit", join(dir, filename)]);
  const help = run(join(dir, "node_modules", ".bin", name), ["--help"]);
  for (const cmd of ["audit", "reentry-plan", "cancel-owned", "sample-fills"])
    assert.ok(help.includes(cmd));
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `import {audit, samples,parseFills,fixtureMarket} from '${name}'; if(!(await audit(parseFills(samples('csv'),'csv'),fixtureMarket)).fills.length)process.exit(1)`,
  ]);
  writeFileSync(
    join(dir, "consumer.mts"),
    `import {type Report, type ReentryPlan,audit,parseFills,samples,PublicMarket,reentryPlan} from '${name}';
 const result:Report=await audit(parseFills(samples('csv'),'csv'),new PublicMarket())
 const plan:ReentryPlan=await reentryPlan({exchange:'gateio',symbol:'BTC/USDT',side:'sell',notionalUsd:20,fixture:true})
 if(plan.order.exchange==='gateio'){ const policy:'poc'=plan.order.payload.time_in_force }`,
  );
  run(resolve("node_modules/.bin/tsc"), [
    "--strict",
    "--noEmit",
    "--module",
    "NodeNext",
    "--target",
    "ES2023",
    "consumer.mts",
  ]);
  console.log("Isolated install, CLI help, ESM fixture and strict TypeScript consumer passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
