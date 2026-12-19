// Data-only engine: no network, DOM, storage, dependencies, or credentials.
export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 10_000;
const MAX_FIELDS = 128, MAX_FIELD_LENGTH = 32_768, MAX_CHECKS = 200_000;
const GOOD_MS = 5 * 60_000, REVIEW_MS = 12 * 60 * 60_000, AMOUNT_REVIEW_MS = 60_000;
const UNIT = 10n ** 18n;
const FIAT = new Set(('AED AFN ALL AMD AOA ARS AUD AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG ZWL').split(' '));
const ALIAS = new Map(Object.entries({XBT:'BTC',XXBT:'BTC',XETH:'ETH',XXRP:'XRP',XLTC:'LTC',XXLM:'XLM',XXMR:'XMR',XETC:'ETC',XXDG:'DOGE',XDG:'DOGE',XZEC:'ZEC',ZUSD:'USD',ZEUR:'EUR',ZGBP:'GBP',ZCAD:'CAD',ZJPY:'JPY',ZAUD:'AUD',ZCHF:'CHF'}));

function problem(source, line, detail) {
  throw new Error(source + (line ? ' · CSV line ' + line : '') + ': ' + detail);
}

// Quoted commas, double quotes, UTF-8 BOM, multiline fields, CRLF and blank lines.
function parse(text, source) {
  if (typeof text !== 'string' || !text.trim()) problem(source, 0, 'Choose a non-empty CSV file.');
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
    problem(source, 0, 'File is larger than 5 MiB. Export a shorter date range.');
  }
  if (text.includes('\0') || text.includes('\uFFFD')) problem(source, 0, 'Export the file as UTF-8 CSV.');
  const input = text.replace(/^\uFEFF/, '');
  const records = [];
  let line = 1, start = 1, row = [], field = '', quote = false, closed = false;
  const pushField = () => {
    if (row.length >= MAX_FIELDS) problem(source, start, 'Too many CSV columns.');
    row.push(field.trim()); field = ''; closed = false;
  };
  const pushRow = () => {
    pushField();
    if (row.some(Boolean)) {
      if (records.length > MAX_ROWS) problem(source, start, 'More than 10,000 data rows. Export a shorter date range.');
      records.push({ line: start, cells: row });
    }
    row = [];
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote) {
      if (c === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; }
        else { quote = false; closed = true; }
      } else if (c === '\r' || c === '\n') {
        if (c === '\r' && input[i + 1] === '\n') i++;
        field += '\n'; line++;
      } else field += c;
    } else if (c === ',') pushField();
    else if (c === '\r' || c === '\n') {
      pushRow();
      if (c === '\r' && input[i + 1] === '\n') i++;
      start = ++line;
    } else if (closed) {
      if (c !== ' ' && c !== '\t') problem(source, line, 'Unexpected text after a quoted cell.');
    } else if (c === '"') {
      if (field.trim()) problem(source, line, 'Unexpected quote in an unquoted cell.');
      field = ''; quote = true;
    } else field += c;
    if (field.length > MAX_FIELD_LENGTH) problem(source, line, 'A CSV field exceeds 32,768 characters.');
  }
  if (quote) problem(source, start, 'Unclosed quoted cell.');
  pushRow();
  const [first, ...body] = records;
  if (!first) problem(source, 0, 'Choose a CSV with its original headers.');
  const headers = new Map();
  first.cells.forEach((cell, i) => {
    const key = cell.toLowerCase().replace(/\s+/g, ' ');
    if (!key) return;
    if (headers.has(key)) problem(source, first.line, 'Duplicate column names. Use the original export.');
    headers.set(key, i);
  });
  for (const rec of body) {
    if (rec.cells.length !== first.cells.length) problem(source, rec.line, 'Column count does not match the header.');
  }
  return { headers, body };
}

const SCHEMA = {
  Kraken: { reference:['txid'], date:['time'], type:['type'], subtype:['subtype'], asset:['asset'], amount:['amount'], fee:['fee'], balance:['balance'] },
  Koinly: {
    reference:['id (read-only)','id'], date:['date (utc)'], type:['type'], tag:['tag'],
    fromWallet:['from wallet id'], toWallet:['to wallet id'], fromAmount:['from amount'], toAmount:['to amount'],
    fromAsset:['from currency'], toAsset:['to currency'], deleted:['deleted']
  }
};
function read(text, source) {
  const { headers, body } = parse(text, source);
  const columns = Object.entries(SCHEMA[source]).map(([key, names]) => {
    const present = names.find(name => headers.has(name));
    if (!present) {
      const hint = source === 'Koinly' ? 'Use Transactions → Bulk edit in Excel → Export, not the annual Transaction History Report.' : 'Use a Kraken Ledgers export with all columns, not a Trades export.';
      problem(source, 0, 'Missing column "' + names[0] + '". ' + hint);
    }
    return [key, headers.get(present)];
  });
  const walletColumn = source === 'Kraken' ? headers.get('wallet') : undefined;
  return body.map(({ line, cells }) => {
    const row = { line, ledgerWallet: walletColumn === undefined ? null : cells[walletColumn] };
    for (const [key, i] of columns) row[key] = cells[i];
    return row;
  });
}

function timestamp(value) {
  const match = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z?$/.exec(value);
  if (!match) return null;
  const iso = match[1] + 'T' + match[2] + (match[3] ? '.' + (match[3] + '00').slice(0, 3) : '') + 'Z';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== iso.slice(0, 19)) return null;
  return ms;
}
function day(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? timestamp(value + 'T00:00:00Z') : null;
}
function toDay(ms) { return new Date(ms).toISOString().slice(0, 10); }
function decimal(value) {
  if (!/^[+-]?(?:\d{1,24}(?:\.\d{1,18})?|\.\d{1,18})$/.test(value)) return null;
  const clean = value.replace(/^[+-]/, '');
  const [whole, part = ''] = clean.split('.');
  return (value.startsWith('-') ? -1n : 1n) *
    (BigInt(whole || '0') * UNIT + BigInt(part.padEnd(18, '0') || '0'));
}
function absolute(n) { return n < 0n ? -n : n; }
function format(n) {
  const sign = n < 0n ? '-' : '';
  const val = absolute(n);
  const tail = (val % UNIT).toString().padStart(18, '0').replace(/0+$/, '');
  return sign + (val / UNIT).toString() + (tail ? '.' + tail : '');
}
function token(value) {
  const raw = value.replace(/;\d+$/, '').trim().toUpperCase();
  return ALIAS.get(raw) ?? raw;
}
function assetAllowed(value) {
  return /^[A-Z0-9]{2,16}$/.test(value) && /[A-Z]/.test(value) && !FIAT.has(value) && value !== 'KFEE';
}
function wallet(value) {
  if (!value) return null;
  const parts = /^(.*);(\d+)$/.exec(value);
  if (parts) return { id: parts[2], label: parts[1] || 'Wallet ' + parts[2] };
  if (/^\d+$/.test(value) && value !== '0') return { id: value, label: 'Wallet ' + value };
  return null;
}
function canonicalType(value) {
  const clean = value.toLowerCase();
  return clean === 'send' ? 'withdrawal' : clean === 'receive' ? 'deposit' : clean;
}
function record(raw, time, asset, amount, direction, compareAmount, detail, numericReference) {
  return {
    line: raw.line, time: new Date(time).toISOString().replace('.000Z', 'Z'),
    asset, amount: format(amount), rawAmount: numericReference, direction, reference: raw.reference,
    timeMs: time, comparable: compareAmount, onFile: amount, detail
  };
}
function finish(rows, source, excluded, reason) {
  excluded.push({ source, line: rows.line, reason });
}
function sourceTimes(raws, source) {
  return raws.map(raw => {
    const ms = timestamp(raw.date);
    if (ms === null) problem(source, raw.line, 'Invalid UTC timestamp. Use the original CSV without spreadsheet date formatting.');
    return { ...raw, ms };
  });
}
function gather(krakenCsv, koinlyCsv) {
  const a = sourceTimes(read(krakenCsv, 'Kraken'), 'Kraken');
  const b = sourceTimes(read(koinlyCsv, 'Koinly'), 'Koinly');
  const wallets = new Map();
  const walletBounds = new Map();
  let krakenMin = Infinity, krakenMax = -Infinity;
  for (const row of a) { krakenMin = Math.min(krakenMin, row.ms); krakenMax = Math.max(krakenMax, row.ms); }
  for (const row of b) {
    for (const value of [row.fromWallet, row.toWallet]) {
      const item = wallet(value);
      if (!item) continue;
      if (!wallets.has(item.id) || wallets.get(item.id).label === 'Wallet ' + item.id) wallets.set(item.id, item);
      const [lo, hi] = walletBounds.get(item.id) ?? [krakenMin, krakenMax];
      walletBounds.set(item.id, [Math.min(lo, row.ms), Math.max(hi, row.ms)]);
    }
  }
  if (!wallets.size) problem('Koinly', 0, 'No identifiable wallet IDs in the export. Include the Kraken wallet and try again.');
  let min = Infinity, max = -Infinity;
  for (const row of [...a, ...b]) { min = Math.min(min, row.ms); max = Math.max(max, row.ms); }
  const dateRange = { start: toDay(min), end: toDay(max) };
  const allWallets = [...wallets.values()].map(item => {
    const [lo, hi] = walletBounds.get(item.id);
    return { ...item, dateRange: { start: toDay(lo), end: toDay(hi) } };
  }).sort((x, y) => x.label.localeCompare(y.label) || x.id.localeCompare(y.id));
  return { a, b, dateRange, wallets: allWallets };
}
export function inspectExports(krakenCsv, koinlyCsv) {
  const { dateRange, wallets } = gather(krakenCsv, koinlyCsv);
  return { dateRange, wallets };
}

function fromKraken(rows, excluded) {
  const out = [];
  for (const row of rows) {
    const reject = (why) => finish(row, 'Kraken', excluded, why);
    const direction = canonicalType(row.type);
    if (direction !== 'deposit' && direction !== 'withdrawal') { reject('Not a deposit or withdrawal.'); continue; }
    if (row.subtype) { reject('Kraken subtype is not supported.'); continue; }
    if (row.ledgerWallet !== null && !/^spot(?:\s*\/\s*main)?$/i.test(row.ledgerWallet)) {
      reject('Not in the supported Kraken Spot / Main wallet.'); continue;
    }
    if (!row.reference || !row.balance) { reject('No ledger ID or balance: may be a pending shadow row.'); continue; }
    const asset = token(row.asset);
    if (!assetAllowed(asset)) { reject('Fiat, fee credits, or unsupported asset symbol.'); continue; }
    const raw = decimal(row.amount), fee = decimal(row.fee), balance = decimal(row.balance);
    if (raw === null || fee === null || balance === null || fee < 0n ||
        (direction === 'deposit' ? raw <= 0n || raw <= fee : raw >= 0n)) {
      reject('Invalid amount, fee, balance, or sign.'); continue;
    }
    const amount = absolute(raw);
    const compare = direction === 'deposit' ? amount - fee : amount + fee;
    out.push(record(row, row.ms, asset, amount, direction, compare,
      fee === 0n ? '' : 'Kraken balance change ' + format(compare) + ' (fee ' + format(fee) + ')', row.amount));
  }
  return out;
}
function fromKoinly(rows, walletId, excluded) {
  const out = [];
  for (const row of rows) {
    const reject = (why) => finish(row, 'Koinly', excluded, why);
    const from = wallet(row.fromWallet)?.id, to = wallet(row.toWallet)?.id;
    if (from !== walletId && to !== walletId) { reject('Outside selected Koinly wallet.'); continue; }
    const flag = row.deleted.toLowerCase();
    if (['1','true','yes','deleted'].includes(flag)) { reject('Marked deleted in Koinly.'); continue; }
    if (!['','0','false','no'].includes(flag)) { reject('Unrecognized deletion flag.'); continue; }
    if (!row.reference) { reject('Koinly transaction ID is missing.'); continue; }
    const kind = canonicalType(row.type);
    if (!['deposit','withdrawal','transfer'].includes(kind)) { reject('Not a deposit, withdrawal, or transfer leg.'); continue; }
    if (row.tag) { reject('Tagged Koinly activity is outside this MVP.'); continue; }
    if (kind === 'transfer' && (!from || !to || from === to)) { reject('Transfer does not identify two distinct wallets.'); continue; }
    if ((kind === 'deposit' && to !== walletId) || (kind === 'withdrawal' && from !== walletId)) {
      reject('Transaction type does not match the selected wallet side.'); continue;
    }
    const direction = kind === 'transfer' ? (from === walletId ? 'withdrawal' : 'deposit') : kind;
    const selected = direction === 'deposit' ? 'to' : 'from';
    const asset = token(row[selected + 'Asset']);
    if (!assetAllowed(asset)) { reject('Fiat or unsupported asset symbol.'); continue; }
    const fromAssetId = /;(\d+)$/.exec(row.fromAsset)?.[1] ?? null;
    const toAssetId = /;(\d+)$/.exec(row.toAsset)?.[1] ?? null;
    if (kind === 'transfer' && (token(row.fromAsset) !== token(row.toAsset) ||
        (fromAssetId && toAssetId && fromAssetId !== toAssetId))) {
      reject('Transfer assets differ; bridges and swaps are outside this MVP.'); continue;
    }
    const raw = decimal(row[selected + 'Amount']);
    if (raw === null || raw <= 0n) { reject('Invalid amount on selected wallet leg.'); continue; }
    const assetId = selected === 'from' ? fromAssetId : toAssetId;
    out.push({ ...record(row, row.ms, asset, raw, direction, raw,
      kind === 'transfer' ? 'Selected the ' + selected.toUpperCase() + ' leg of a Koinly Transfer' : '', row[selected + 'Amount']), assetId });
  }
  return out;
}

function groupBy(values, keyFn) {
  const out = new Map();
  for (const value of values) {
    const key = keyFn(value);
    const arr = out.get(key);
    if (arr) arr.push(value);
    else out.set(key, [value]);
  }
  return out;
}
function lower(arr, ms) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].timeMs < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function safeRecord(row) {
  const { comparable: _a, onFile: _b, timeMs: _c, assetId: _d, ...output } = row;
  return output;
}
function resultRow(status, a, b, reason) {
  return { status, kraken: a.map(safeRecord), koinly: b.map(safeRecord), reason };
}
function compare(a, b) {
  const total = a.length + b.length;
  const parent = Array.from({length: total}, (_, i) => i);
  const size = new Uint32Array(total).fill(1);
  const duplicate = new Uint8Array(total);
  function root(i) {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  }
  function join(i, j) {
    let p = root(i), q = root(j);
    if (p === q) return;
    if (size[p] < size[q]) [p, q] = [q, p];
    parent[q] = p;
    size[p] += size[q];
  }
  const aa = a.map((row, index) => ({ ...row, index }));
  const bb = b.map((row, index) => ({ ...row, index: a.length + index }));
  const signature = row => row.asset + ':' + row.direction;
  const sameDisplay = row => signature(row) + ':' + row.onFile;
  const compareSig = row => signature(row) + ':' + row.comparable;
  const sortedGroups = (keyFn) => {
    const groups = groupBy(bb, keyFn);
    for (const list of groups.values()) list.sort((x, y) => x.timeMs - y.timeMs);
    return groups;
  };
  const exact = sortedGroups(compareSig), raw = sortedGroups(sameDisplay), near = sortedGroups(signature);
  const koinlyAssetIds = new Map();
  for (const row of bb) {
    if (!row.assetId) continue;
    if (!koinlyAssetIds.has(row.asset)) koinlyAssetIds.set(row.asset, new Set());
    koinlyAssetIds.get(row.asset).add(row.assetId);
  }
  let checks = 0;
  for (const one of aa) {
    for (const [list, delta] of [[exact.get(compareSig(one)), REVIEW_MS], [raw.get(sameDisplay(one)), REVIEW_MS], [near.get(signature(one)), AMOUNT_REVIEW_MS]]) {
      if (!list) continue;
      for (let j = lower(list, one.timeMs - delta); j < list.length && list[j].timeMs <= one.timeMs + delta; j++) {
        if (++checks > MAX_CHECKS) throw new Error('Too many overlapping candidates to compare safely. Narrow the date range.');
        join(one.index, list[j].index);
      }
    }
  }
  // Split records, repeated transaction IDs, and exact duplicate rows stay reviewable.
  for (const side of [aa, bb]) {
    for (const keyFn of [row => row.reference, row => sameDisplay(row) + ':' + row.timeMs]) {
      for (const list of groupBy(side, keyFn).values()) {
        if (list.length <= 1) continue;
        for (const row of list) { duplicate[row.index] = 1; join(row.index, list[0].index); }
      }
    }
  }
  const components = groupBy([...aa, ...bb], row => root(row.index));
  const out = [];
  for (const entries of components.values()) {
    const left = entries.filter(row => row.index < a.length), right = entries.filter(row => row.index >= a.length);
    const clean = row => {
      const {index: _i, ...other} = row;
      return other;
    };
    function put(status, reason) {
      out.push({ ...resultRow(status, left.map(clean), right.map(clean), reason),
        sort: Math.min(...entries.map(row => row.timeMs)) });
    }
    if (entries.some(row => duplicate[row.index])) put('ambiguous', 'Repeated IDs or identical source records. Review the original CSV lines.');
    else if (!right.length) put('krakenOnly', 'No plausible Koinly counterpart in this file and UTC window.');
    else if (!left.length) put('koinlyOnly', 'No plausible Kraken counterpart in this file and UTC window.');
    else if (left.length !== 1 || right.length !== 1) put('ambiguous', 'More than one plausible counterpart. Nothing was paired automatically.');
    else if (koinlyAssetIds.get(left[0].asset)?.size > 1) put('ambiguous', 'This ticker maps to multiple Koinly assets in the selected window.');
    else if (left[0].comparable !== right[0].comparable) put('ambiguous', 'Possible counterpart, but amounts or fee treatment differ.');
    else if (Math.abs(left[0].timeMs - right[0].timeMs) > GOOD_MS) put('ambiguous', 'Amount agrees, but timestamps are more than five minutes apart.');
    else put('matched', 'Unique candidate: same asset, direction, and balance change within five minutes.');
  }
  return out.sort((x, y) => x.sort - y.sort).map(({sort: _sort, ...row}) => row);
}
export function compareExports(krakenCsv, koinlyCsv, {walletId, start, end} = {}) {
  const parsed = gather(krakenCsv, koinlyCsv);
  const scopedWallet = parsed.wallets.find(w => w.id === walletId);
  if (!scopedWallet) throw new Error('Select the Koinly wallet that represents this Kraken account.');
  const first = day(start), last = day(end);
  if (first === null || last === null || first > last) throw new Error('Choose a valid start and end date in UTC.');
  const inWindow = ({ ms }) => ms >= first && ms < last + 86_400_000;
  const excluded = [];
  const a = fromKraken(parsed.a.filter(inWindow), excluded);
  const b = fromKoinly(parsed.b.filter(inWindow), walletId, excluded);
  const rows = compare(a, b);
  const counts = {matched:0,krakenOnly:0,koinlyOnly:0,ambiguous:0,excluded:excluded.length};
  for (const row of rows) counts[row.status]++;
  return { rows, counts, excluded, wallet:scopedWallet, dateRange:{start,end} };
}

function cell(value) {
  let text = String(value ?? '');
  // Normalize exported display values; prevent formula invocation in spreadsheet cells.
  if (/^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
export function exportExceptions(result) {
  const lines = [[ 'status', 'group', 'source', 'csv_line', 'timestamp_utc', 'asset', 'amount_on_file', 'direction', 'source_reference', 'reason', 'details' ]];
  result.rows.forEach((group, index) => {
    if (group.status === 'matched') return;
    for (const [source, rowset] of [['Kraken', group.kraken], ['Koinly', group.koinly]]) {
      for (const row of rowset) {
        lines.push([group.status, index + 1, source, row.line, row.time, row.asset, row.rawAmount ?? row.amount, row.direction, row.reference, group.reason, row.detail]);
      }
    }
  });
  for (const row of result.excluded) lines.push(['excluded','',row.source,row.line,'','','','','',row.reason,'']);
  return lines.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

