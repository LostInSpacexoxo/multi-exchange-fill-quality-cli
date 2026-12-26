# Fill quality v0.1.0

## Goal
Ship a typed ESM library and CLI to audit timestamped spot fills and prepare passive re-entry orders across the ten requested Siebly SDKs.

## Decisions
- Use each fill's own venue for historical and current references. Use one-minute bars, explicit arrival or the fill minute's open, and completed closes at or immediately before each horizon. Report missing observations explicitly. Current quotes never substitute for historical prices.
- Assume USD-equivalent quote currencies. Positive slippage and shortfall mean cost. Positive markout means favorable movement. Rank groups by mean slippage and flag negative 15-minute markouts. Wait for the full horizon to elapse.
- Keep fixtures fully offline. Use SDK signing and default attribution only. Derive passive prices and sizes conservatively, enforce fixed limits in a serialized local journal, and reserve capacity before submission. Fail closed on ambiguous outcomes. Live actions require explicit opt-in and venue credentials.
- Cap orders at USD 100, a rolling one-hour session at USD 250, a UTC day at USD 500 and open or pending orders at three across the local journal. Bind cancellation receipts to credentials and the original pair.

## Acceptance criteria
- CSV and JSON inputs produce per-fill metrics and venue/symbol summaries in table, JSON and spreadsheet-safe CSV. A failed venue does not abort unrelated fills.
- Sample data, dry plans and owned cancellation work without trading. Live submissions use post-only payloads. Disclose Hyperliquid referral and builder fees.
- Ship an MIT package with executable CLI, declarations, documented examples and SDK links.

## Test plan
Cover arithmetic, parsing, missing data, safety limits, CLI fixtures and all ten real SDK request paths offline, including mock signed requests and attribution. Run typecheck, build, lint, offline tests, isolated tarball verification and the negative live gate. Leave real public probes opt-in and never submit real orders during development.
