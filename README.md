# Import Diff

**Find the rows that need a second look after a Kraken import into Koinly.**

[Open Import Diff](https://yipyipperton.github.io/import-diff/) and choose **Try sample data** to see a full report using fictional exports.

## Who it helps and why it could be valuable

Crypto bookkeepers and tax preparers who already use Koinly sometimes need to check an import against the original exchange ledger. A balance discrepancy is useful as a warning, but it doesn’t necessarily tell them which CSV line to investigate. [Koinly’s own missing-transactions guide](https://support.koinly.io/en/articles/9490041-some-transactions-are-missing) describes a one-by-one comparison when other troubleshooting steps don’t resolve the issue.

Import Diff is an independent review step, not a replacement for the accounting stack. It aims to turn a row-by-row reconciliation into a shorter exception review. Each result shows the original source line, date, amount and evidence on both sides; the CSV can be kept in a workpaper or reviewed with a colleague. A firm that repeats these checks across clients could benefit if the report is faster than its current spreadsheet process. That advantage, repeat usage and willingness to pay are **not yet validated**. The first useful pilot is to time one actual case against an operator's current method, check the false positives, and see if they request another run.

## How to use it

1. Export **Ledger history** from Kraken for the account and period you want to review. Don’t use a Trades export. See the [Kraken ledger fields](https://support.kraken.com/articles/360001169383-how-to-interpret-ledger-history-fields).
2. In Koinly, go to **Transactions → ⋯ → Bulk edit in Excel → Export**. Use the original CSV, not a Koinly annual Transaction History/Tax Report or the universal import template. [Koinly requires a paid plan for the exported tax year](https://support.koinly.io/en/articles/9490043-bulk-edit-in-excel).
3. Select both files, choose the Kraken wallet represented in Koinly and confirm the inclusive UTC date range. Suggested dates are only the observed dates in the supplied data. Check that the exports actually cover the same account and interval, including transfers near the boundaries.
4. Compare exports. Inspect Kraken-only, Koinly-only and ambiguous groups; switch to **Excluded rows** to see what the tool didn’t process. Download the exception CSV if you need a copy.

## What the engine does

- Processes supported crypto deposits and withdrawals for **one Kraken spot account** at a time, including the selected wallet’s portion of a [Koinly merged transfer](https://support.koinly.io/en/articles/9490024-how-koinly-handles-transfers-between-your-own-wallets). Does not match trades, fiat, different-asset bridges, tagged Koinly activity, or unsupported Kraken subtypes. Deleted rows and pending shadow entries are not treated as missing.
- Parses quoted CSV fields and UTC timestamps, normalizes documented differences, and compares amounts using fixed-point decimals, not binary floating point.
- Pairs only a unique candidate with the same asset, direction and fee-adjusted balance change within five minutes. Broader candidate windows are for manual review, not automatic matches. Repeated IDs, competing candidates and inconsistent amounts or asset identities stay ambiguous.
- Retains source line numbers and reference IDs. Kraken ledger IDs are not on-chain transaction hashes. A match reflects this tool's heuristic, not independent proof of settlement. “Kraken only” and “Koinly only” mean **unpaired within the supplied exports and scope**, not verified missing transactions.
- Caps each file at 5 MiB and 10,000 data rows and stops instead of emitting a partial comparison when there are too many overlapping candidates.

The supported Koinly adapter targets the documented Bulk edit layout with distinct From/To wallet IDs, amounts and deletion status. Test coverage uses fictional fixtures based on public format documentation; no client exports or wider real-world compatibility have been verified. Inspect the output before relying on it. Never reimport the report as transactions or use it as proof of tax accuracy.

## Implementation and privacy

Static HTML, CSS and native JavaScript. No installation, account, API key or paid services needed to run the app. A dedicated Web Worker runs the comparison and produces the CSV without blocking the UI. Files are read into browser memory and are not transmitted to GitHub or another server. The hosted app fetches its own assets and the bundled fictional sample only. There are no analytics, cookies, client-file logs or stored sessions in the app. Clear the files to reset the working session; any downloaded report remains on your device and may contain sensitive reference IDs.

```sh
node --test
python3 -m http.server 8080 --bind 127.0.0.1 --directory site
```

Open `http://127.0.0.1:8080`. Use a current browser with Web Worker support. The GitHub Pages workflow runs tests before publishing the static `site/` folder. Do not include client CSVs in issues, pull requests, or the repository.

Import Diff does not connect to exchanges or wallets, validate balances, calculate taxes, or write back to either platform. It has no affiliation with either vendor.
