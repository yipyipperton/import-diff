import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareExports, inspectExports, exportExceptions, MAX_ROWS, MAX_BYTES } from '../site/engine.mjs';

const fixture = name => readFileSync(new URL('../site/fixtures/' + name, import.meta.url), 'utf8');
const ledger = fixture('kraken-ledger.csv');
const book = fixture('koinly-transactions.csv');
const scope = { walletId: '7001', start: '2026-11-03', end: '2026-11-06' };
const run = (a = ledger, b = book, date = scope) => compareExports(a, b, date);
const lineFor = (result, reference) => result.rows.find(group =>
  [...group.kraken, ...group.koinly].some(row => row.reference === reference));
const without = (file, ref) => file.split('\n').filter(line => !line.startsWith(ref + ',')).join('\n');
const rowCount = groups => groups.flatMap(row => [...row.kraken, ...row.koinly]).length;

test('synthetic exports produce the intended statuses and retain source lines', () => {
  const result = run();
  assert.deepEqual(result.counts, { matched:4, krakenOnly:1, koinlyOnly:1, ambiguous:2, excluded:7 });
  assert.equal(rowCount(result.rows) + result.excluded.length, 22);
  assert.equal(result.rows[0].kraken[0].line, 2);
  assert.equal(result.rows[0].koinly[0].line, 2);
  assert.equal(result.rows[0].kraken[0].asset, 'BTC');
  assert.doesNotThrow(() => JSON.stringify(result));
});

test('inspect identifies stable wallet IDs and prevents other wallets from widening selected defaults', () => {
  const moved = book.replace('2026-11-06 19:20:00','2026-12-16 19:20:00');
  const inspect = inspectExports(ledger,moved);
  assert.equal(inspect.wallets[0].id,'7001');
  assert.equal(inspect.wallets[0].dateRange.end,'2026-11-06');
  assert.equal(inspect.wallets[1].id,'7020');
  assert.equal(inspect.wallets[1].dateRange.end,'2026-12-16');
  assert.equal(inspect.dateRange.end,'2026-12-16');
  assert.throws(() => run(ledger,book,{...scope,walletId:'unknown'}),/Select the Koinly wallet/);
});

test('one-sided records are presented as unpaired in supplied exports and only in the selected UTC window', () => {
  const result = run();
  assert.equal(lineFor(result,'DEMO-K-1004').status,'krakenOnly');
  assert.equal(lineFor(result,'DEMO-Y-2004').status,'koinlyOnly');
  const short = run(ledger,book,{...scope,start:'2026-11-04',end:'2026-11-04'});
  assert.equal(short.counts.matched,1);
  assert.equal(short.counts.krakenOnly,1);
  assert.equal(short.counts.koinlyOnly,1);
  assert.equal(short.counts.excluded,0);
  assert.throws(() => run(ledger,book,{...scope,start:'2026-02-30'}),/valid start/);
  assert.throws(() => run(ledger,book,{...scope,start:'2026-11-07'}),/valid start/);
});

test('fee-aware exact math checks the Kraken balance change, not gross amount or floating-point tolerances', () => {
  const original = run();
  const feeMatch = lineFor(original,'DEMO-K-1002');
  assert.equal(feeMatch.status,'matched');
  assert.equal(feeMatch.kraken[0].rawAmount,'-0.4000');
  assert.match(feeMatch.kraken[0].detail,/0\.401/);
  const wrongFee = run(ledger,book.replace('0.401,ETH;2','0.400,ETH;2'));
  assert.equal(lineFor(wrongFee,'DEMO-K-1002').status,'ambiguous');
  const fine = run(ledger.replace('0.07500000,0,0.075','0.075000000000000001,0,0.075'),book);
  assert.equal(lineFor(fine,'DEMO-K-1001').status,'ambiguous');
});

test('merged transfers choose direction and amount on the selected wallet leg', () => {
  const result = run();
  const incoming = lineFor(result,'DEMO-Y-2003');
  assert.equal(incoming.status,'matched');
  assert.equal(incoming.koinly[0].direction,'deposit');
  assert.match(incoming.koinly[0].detail,/TO leg/);
  const outgoing = lineFor(result,'DEMO-Y-2007');
  assert.equal(outgoing.status,'matched');
  assert.equal(outgoing.koinly[0].direction,'withdrawal');
  assert.match(outgoing.koinly[0].detail,/FROM leg/);
  const alternate = run(ledger,book,{...scope,walletId:'7020'});
  assert.equal(lineFor(alternate,'DEMO-Y-2003').koinly[0].direction,'withdrawal');
  assert.equal(lineFor(alternate,'DEMO-Y-2007').koinly[0].direction,'deposit');
});

test('a same-ticker transfer with different internal asset IDs is excluded', () => {
  const changed = book.replace('1.50,SOL;3','1.50,SOL;999');
  const result = run(ledger,changed);
  assert.equal(lineFor(result,'DEMO-Y-2003'),undefined);
  assert.ok(result.excluded.some(row => /Transfer assets differ/.test(row.reason)));
});

test('competing pairs and longer timestamp discrepancies remain reviewable', () => {
  const result = run();
  const competing = lineFor(result,'DEMO-K-1005');
  assert.equal(competing.status,'ambiguous');
  assert.deepEqual(competing.kraken.map(row => row.reference),['DEMO-K-1005','DEMO-K-1006']);
  assert.equal(competing.koinly.length,1);
  const delayed = lineFor(result,'DEMO-K-1007');
  assert.equal(delayed.status,'ambiguous');
  assert.match(delayed.reason,/five minutes/);
});

test('same-side duplicates never quietly pair or become a normal missing row', () => {
  const original = ledger.split('\n').find(line => line.startsWith('DEMO-K-1001,'));
  const duplicate = ledger + original + '\n';
  const result = run(duplicate,without(book,'DEMO-Y-2001'));
  const group = lineFor(result,'DEMO-K-1001');
  assert.equal(group.status,'ambiguous');
  assert.equal(group.kraken.length,2);
  assert.equal(group.koinly.length,0);
});

test('same ticker carrying multiple Koinly identifiers is not automatically matched', () => {
  const bookAlt = book.replace('0.026,BTC;1','0.026,BTC;99999');
  const result = run(ledger,bookAlt);
  assert.equal(lineFor(result,'DEMO-Y-2001').status,'ambiguous');
  assert.match(lineFor(result,'DEMO-Y-2001').reason,/multiple Koinly assets/);
});

test('non-spot wallet, fiat, pending and tagged or deleted rows are excluded', () => {
  const edited = ledger.replace('XXBT,spot / main,0.07500000','XXBT,earn / liquid,0.07500000');
  const result = run(edited);
  assert.equal(lineFor(result,'DEMO-K-1001'),undefined);
  for (const pattern of [/Spot/,/Fiat/,/pending shadow/,/deleted/,/Tagged/,/Outside selected/]) {
    assert.ok(result.excluded.some(row => pattern.test(row.reason)));
  }
});

test('legacy Kraken ledgers without wallet column still work', () => {
  const old = ledger.split('\n').filter(Boolean).map(line => line.split(',').filter((_, index) => index !== 7).join(',')).join('\n');
  assert.deepEqual(run(old).counts,run().counts);
});

test('CSV accepts BOM, CRLF, quoted commas, escaped quotes, and quoted newlines', () => {
  const transformed = '\uFEFF' + book.replace('Sample BTC deposit','"Fake, ""quoted""\ntext"').replaceAll('\n','\r\n');
  const result = run(ledger,transformed);
  assert.deepEqual(result.counts,run().counts);
  assert.equal(lineFor(result,'DEMO-Y-2002').koinly[0].line,4);
});

test('wrong schemas, malformed quotes, ragged records and invalid UTC fail closed', () => {
  assert.throws(() => run(ledger,'Date,Sent Amount,Received Amount\n2026-11-03,1,2'),/Bulk edit in Excel/);
  assert.throws(() => run(ledger.replace('txid,refid','txid,txid')),/Duplicate column/);
  assert.throws(() => run(ledger + '"bad'),/Unclosed quoted/);
  assert.throws(() => run(ledger + 'txn,too-few\n'),/Column count/);
  assert.throws(() => run(ledger.replace('2026-11-03 14:22:00','2026-02-30 14:22:00')),/Invalid UTC/);
  assert.throws(() => run(ledger.replace('2026-11-03 14:22:00','2026-11-03T14:22:00+01:00')),/Invalid UTC/);
});

test('CSV export preserves original reference safely and has no matched rows', () => {
  const result = run(ledger.replace('DEMO-K-1004','"=HYPERLINK(""https://example.invalid"")"'));
  const output = exportExceptions(result);
  assert.match(output,/"status","group","source"/);
  assert.match(output,/'=HYPERLINK\(""https:\/\/example\.invalid""\)/);
  assert.match(output,/"'-48\.25"/);
  assert.match(output,/"excluded"/);
  assert.doesNotMatch(output,/"matched"|DEMO-K-1001/);
});

test('bounds avoid unbounded file size, record count and dense candidate checks', () => {
  assert.throws(() => run('x'.repeat(MAX_BYTES+1)),/5 MiB/);
  const ks = ledger.trimEnd().split('\n');
  assert.throws(() => run(ks[0] + '\n' + (ks[1]+'\n').repeat(MAX_ROWS+1)),/10,000/);
  const bs = book.trimEnd().split('\n');
  const denseLedger = ks[0] + '\n' + (ks[1]+'\n').repeat(600);
  const denseBook = bs[0] + '\n' + (bs[1]+'\n').repeat(600);
  assert.throws(() => run(denseLedger,denseBook),/Too many overlapping candidates/);
});

