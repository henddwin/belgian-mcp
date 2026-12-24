// Local reader for the official KBO/BCE Open Data CSV files (FPS Economy).
// File names, columns, separators and date format come from the official cookbook
// "Cookbook BCE Open Data", version R018.00:
// https://economie.fgov.be/sites/default/files/Files/Entreprises/BCE/Cookbook-BCE-Open-Data.pdf
//
// Nothing is fetched from the network. The operator downloads the "full" ZIP after registering at
// https://kbopub.economie.fgov.be/kbo-open-data and points KBO_DATA_DIR at the extracted folder.
//
// The files are large (millions of rows), so rows are not kept in memory.
// Each file gets a compact index (entity number -> byte ranges) built on first use; rows are then
// read from disk on demand. Only the names from denomination.csv are kept in memory, in one
// normalised buffer, to make name search fast.
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

export class KboError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KboError";
  }
}

export type Language = "nl" | "fr" | "de" | "en";
export const LANGUAGES: Language[] = ["nl", "fr", "de", "en"];

export interface KboConfig {
  /** Folder that holds the extracted CSV files of a full Open Data extract. */
  dataDir: string;
  /** Default language for code descriptions and addresses. */
  language: Language;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): KboConfig {
  const lang = (env.KBO_LANGUAGE ?? "nl").trim().toLowerCase();
  if (!LANGUAGES.includes(lang as Language)) {
    throw new KboError(`KBO_LANGUAGE must be one of ${LANGUAGES.join(", ")} (got "${lang}").`);
  }
  return { dataDir: (env.KBO_DATA_DIR ?? "").trim(), language: lang as Language };
}

/** The files of a full extract and the columns this server reads from each (cookbook chapter 2). */
export const FILES = {
  meta: { name: "meta.csv", key: "Variable", columns: ["Variable", "Value"] },
  code: { name: "code.csv", key: "Category", columns: ["Category", "Code", "Language", "Description"] },
  enterprise: {
    name: "enterprise.csv",
    key: "EnterpriseNumber",
    columns: ["EnterpriseNumber", "Status", "JuridicalSituation", "TypeOfEnterprise", "JuridicalForm", "JuridicalFormCAC", "StartDate"],
  },
  establishment: { name: "establishment.csv", key: "EstablishmentNumber", columns: ["EstablishmentNumber", "StartDate", "EnterpriseNumber"] },
  denomination: { name: "denomination.csv", key: "EntityNumber", columns: ["EntityNumber", "Language", "TypeOfDenomination", "Denomination"] },
  address: {
    name: "address.csv",
    key: "EntityNumber",
    columns: [
      "EntityNumber", "TypeOfAddress", "CountryNL", "CountryFR", "Zipcode", "MunicipalityNL", "MunicipalityFR",
      "StreetNL", "StreetFR", "HouseNumber", "Box", "ExtraAddressInfo", "DateStrikingOff",
    ],
  },
  contact: { name: "contact.csv", key: "EntityNumber", columns: ["EntityNumber", "EntityContact", "ContactType", "Value"] },
  activity: { name: "activity.csv", key: "EntityNumber", columns: ["EntityNumber", "ActivityGroup", "NaceVersion", "NaceCode", "Classification"] },
  branch: { name: "branch.csv", key: "Id", columns: ["Id", "StartDate", "EnterpriseNumber"] },
} as const;

export type FileId = keyof typeof FILES;
export type IndexedFile = Exclude<FileId, "meta" | "code">;
export type Row = Record<string, string>;

// ---------- numbers ----------

/** Digits of an enterprise/establishment number as an integer key (10 digits fit a double exactly). */
export function digitsOf(input: string): string {
  return input.replace(/^\s*BE/i, "").replace(/[\s.\-/]/g, "");
}

export interface ParsedNumber {
  input: string;
  /** Ten digits, or null when the input is not a 9 or 10 digit number. */
  digits: string | null;
  key: number;
  /** Mod-97 check: 97 minus (first eight digits mod 97) equals the last two digits. */
  checksumValid: boolean;
}

export function parseNumber(input: string): ParsedNumber {
  let d = digitsOf(String(input));
  if (/^\d{9}$/.test(d)) d = "0" + d; // old 9-digit notation
  if (!/^\d{10}$/.test(d)) return { input, digits: null, key: NaN, checksumValid: false };
  const check = 97 - (Number(d.slice(0, 8)) % 97);
  return { input, digits: d, key: Number(d), checksumValid: check === Number(d.slice(8)) };
}

const pad10 = (key: number) => String(key).padStart(10, "0");
/** Enterprise notation used in the files: 9999.999.999 */
export function formatEnterpriseNumber(key: number): string {
  const d = pad10(key);
  return `${d.slice(0, 4)}.${d.slice(4, 7)}.${d.slice(7)}`;
}
/** Establishment unit notation used in the files: 9.999.999.999 */
export function formatEstablishmentNumber(key: number): string {
  const d = pad10(key);
  return `${d.slice(0, 1)}.${d.slice(1, 4)}.${d.slice(4, 7)}.${d.slice(7)}`;
}

/** dd-mm-yyyy (cookbook 1.5.1) to yyyy-mm-dd. Anything else is passed through unchanged. */
export function isoDate(value: string | undefined): string | null {
  if (!value) return null;
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : value.trim();
}

// ---------- CSV ----------

/** Parses CSV text: comma separator, double quotes around text, "" for a quote inside text. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let any = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      any = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
      any = true;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      if (any || field !== "") {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = "";
      any = false;
    } else field += c;
  }
  if (any || field !== "") {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function stripBom(buf: Buffer): Buffer {
  return buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.subarray(3) : buf;
}

/**
 * Streams a file and calls onLine for every CSV record with its byte offset.
 * A line break inside a quoted field does not end the record.
 */
export async function scanLines(path: string, onLine: (line: Buffer, offset: number) => void): Promise<void> {
  let carry: Buffer | null = null;
  let chunkStart = 0;
  let lineStart = 0;
  let inQuotes = false;
  const stream = createReadStream(path, { highWaterMark: 1 << 22 });
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (c === 34) inQuotes = !inQuotes;
      else if (c === 10 && !inQuotes) {
        let line = chunk.subarray(start, i);
        if (carry) {
          line = Buffer.concat([carry, line]);
          carry = null;
        }
        onLine(line, lineStart);
        start = i + 1;
        lineStart = chunkStart + i + 1;
      }
    }
    if (start < chunk.length) {
      const rest = chunk.subarray(start);
      carry = carry ? Buffer.concat([carry, rest]) : Buffer.from(rest);
    }
    chunkStart += chunk.length;
  }
  if (carry && carry.length) onLine(carry, lineStart);
}

/** Entity number in the first column, read straight from the bytes. NaN when it is not a number. */
function leadingKey(line: Buffer): number {
  let k = 0;
  let seen = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c >= 48 && c <= 57) {
      k = k * 10 + (c - 48);
      seen++;
    } else if (c === 44) break;
    else if (c === 34 || c === 46 || c === 13) continue;
    else return NaN;
  }
  return seen ? k : NaN;
}

// ---------- growable typed arrays ----------

class F64 {
  a = new Float64Array(4096);
  n = 0;
  push(v: number) {
    if (this.n === this.a.length) {
      const b = new Float64Array(this.n * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
  done() {
    return this.a.slice(0, this.n);
  }
}
class U32 {
  a = new Uint32Array(4096);
  n = 0;
  push(v: number) {
    if (this.n === this.a.length) {
      const b = new Uint32Array(this.n * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
  done() {
    return this.a.slice(0, this.n);
  }
}

/** Sort order for keys when the file is not already sorted; null when it is. */
function sortOrder(keys: Float64Array): Uint32Array | null {
  let sorted = true;
  for (let i = 1; i < keys.length; i++) {
    if (keys[i] < keys[i - 1]) {
      sorted = false;
      break;
    }
  }
  if (sorted) return null;
  const order = new Uint32Array(keys.length);
  for (let i = 0; i < order.length; i++) order[i] = i;
  order.sort((x, y) => keys[x] - keys[y] || x - y);
  return order;
}

/** Positions (into keys) of every entry equal to key. */
function findAll(keys: Float64Array, order: Uint32Array | null, key: number): number[] {
  const at = (i: number) => (order ? keys[order[i]] : keys[i]);
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (at(mid) < key) lo = mid + 1;
    else hi = mid;
  }
  const out: number[] = [];
  for (let i = lo; i < keys.length && at(i) === key; i++) out.push(order ? order[i] : i);
  return out;
}

/** Entity number -> byte ranges ("runs") of its rows in one file. */
interface RunIndex {
  header: string[];
  rows: number;
  keys: Float64Array;
  offsets: Float64Array;
  lengths: Uint32Array;
  order: Uint32Array | null;
  /** Second lookup, e.g. enterprise number -> establishment numbers. */
  pairs?: { from: Float64Array; to: Float64Array; order: Uint32Array | null };
  ms: number;
}

/** All denominations, normalised, in one buffer: "name\nname\n..." */
interface NameIndex {
  buf: Buffer;
  starts: Uint32Array;
  entity: Float64Array;
}

/** Lower case, accents removed, punctuation to spaces. Used for both the index and the query. */
export function normalizeName(s: string): string {
  let t = s;
  if (/[^\x00-\x7f]/.test(t)) t = t.normalize("NFD").replace(/[̀-ͯ]/g, "");
  return t.toLowerCase().replace(/[^a-z0-9\u0080-￿]+/g, " ").trim();
}

/**
 * The query word with the fewest occurrences in the name buffer (counted up to a cap), so the
 * scan walks as few candidate names as possible. "bv" or "bakkerij" alone would hit many rows.
 */
function rarestToken(buf: Buffer, tokens: string[]): Buffer {
  const COUNT_CAP = 20_000;
  let best: Buffer | null = null;
  let bestCount = Infinity;
  for (const t of new Set(tokens)) {
    const needle = Buffer.from(t, "utf8");
    let count = 0;
    let pos = buf.indexOf(needle);
    while (pos !== -1 && count < COUNT_CAP) {
      count++;
      pos = buf.indexOf(needle, pos + needle.length);
    }
    if (count < bestCount || (count === bestCount && best && needle.length > best.length)) {
      best = needle;
      bestCount = count;
    }
    if (count === 0) break;
  }
  return best!;
}

export interface NameHit {
  key: number;
  /** Normalised name that matched. */
  matched: string;
  score: number;
}

export interface CodeEntry {
  category: string;
  code: string;
  descriptions: Partial<Record<Language, string>>;
}

export class KboData {
  readonly config: KboConfig;
  private indexes = new Map<IndexedFile, Promise<RunIndex>>();
  private built = new Map<IndexedFile, RunIndex>();
  private names: NameIndex | null = null;
  private fds = new Map<IndexedFile, number>();
  private metaCache: Row | null = null;
  private codeCache: Map<string, { category: string; codes: Map<string, CodeEntry> }> | null = null;

  constructor(config: KboConfig) {
    this.config = config;
  }

  get configured(): boolean {
    return this.config.dataDir !== "";
  }

  path(file: FileId): string {
    if (!this.configured) {
      throw new KboError(
        "KBO_DATA_DIR is not set. Download the full KBO Open Data ZIP from https://kbopub.economie.fgov.be/kbo-open-data (free registration), extract it, and set KBO_DATA_DIR to that folder.",
      );
    }
    const p = join(this.config.dataDir, FILES[file].name);
    if (!existsSync(p)) {
      throw new KboError(`${FILES[file].name} was not found in KBO_DATA_DIR (${this.config.dataDir}). Extract the full Open Data ZIP into that folder.`);
    }
    return p;
  }

  private checkHeader(file: FileId, header: string[]) {
    const missing = FILES[file].columns.filter((c) => !header.includes(c));
    if (missing.length) {
      throw new KboError(
        `${FILES[file].name} does not have the expected column(s) ${missing.join(", ")}. Found: ${header.join(", ")}. The file format may have changed; compare the Version in meta.csv with the cookbook.`,
      );
    }
  }

  private readSmall(file: "meta" | "code"): Row[] {
    const rows = parseCsv(stripBom(readFileSync(this.path(file))).toString("utf8"));
    const header = rows[0] ?? [];
    this.checkHeader(file, header);
    return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
  }

  /** meta.csv as key/value pairs: SnapshotDate, ExtractTimestamp, ExtractType, ExtractNumber, Version. */
  meta(): Row {
    if (!this.metaCache) {
      const out: Row = {};
      for (const r of this.readSmall("meta")) out[r.Variable] = r.Value;
      this.metaCache = out;
    }
    return this.metaCache;
  }

  /** code.csv grouped by category (category names compared without case). */
  codes() {
    if (!this.codeCache) {
      const map = new Map<string, { category: string; codes: Map<string, CodeEntry> }>();
      for (const r of this.readSmall("code")) {
        const id = r.Category.toLowerCase();
        let cat = map.get(id);
        if (!cat) map.set(id, (cat = { category: r.Category, codes: new Map() }));
        let entry = cat.codes.get(r.Code);
        if (!entry) cat.codes.set(r.Code, (entry = { category: r.Category, code: r.Code, descriptions: {} }));
        const lang = r.Language.toLowerCase() as Language;
        if (LANGUAGES.includes(lang)) entry.descriptions[lang] = r.Description;
      }
      this.codeCache = map;
    }
    return this.codeCache;
  }

  /**
   * Description of a code. The cookbook guarantees Dutch and French for every code; German and
   * English can be missing, in which case the Dutch (then French) description is returned.
   */
  label(category: string, code: string | undefined, language: Language = this.config.language): string | null {
    if (!code) return null;
    const d = this.codes().get(category.toLowerCase())?.codes.get(code)?.descriptions;
    if (!d) return null;
    return d[language] ?? d.nl ?? d.fr ?? d.de ?? d.en ?? null;
  }

  // ---------- indexes ----------

  /** Builds (once) the index of a file. A failed build is not remembered, so it is retried. */
  index(file: IndexedFile): Promise<RunIndex> {
    let p = this.indexes.get(file);
    if (!p) {
      p = this.build(file);
      this.indexes.set(file, p);
      p.catch(() => this.indexes.delete(file));
    }
    return p;
  }

  private async build(file: IndexedFile): Promise<RunIndex> {
    const path = this.path(file);
    const t0 = Date.now();
    const keys = new F64();
    const offsets = new F64();
    const lengths = new U32();
    let header: string[] | null = null;
    let rows = 0;
    let keyCol = 0;
    let lastKey = NaN;
    let lastEnd = -1;

    // Extra work per row for some files.
    const pairCol = file === "establishment" || file === "branch" ? "EnterpriseNumber" : null;
    let pairIdx = -1;
    const from = new F64();
    const to = new F64();
    const wantNames = file === "denomination";
    let nameIdx = -1;
    let nameBuf = Buffer.allocUnsafe(wantNames ? 1 << 20 : 0);
    let nameLen = 0;
    const nameStarts = new U32();
    const nameEntity = new F64();

    await scanLines(path, (raw, offset) => {
      if (!header) {
        header = parseCsv(stripBom(raw).toString("utf8"))[0] ?? [];
        this.checkHeader(file, header);
        keyCol = header.indexOf(FILES[file].key);
        if (pairCol) pairIdx = header.indexOf(pairCol);
        if (wantNames) nameIdx = header.indexOf("Denomination");
        return;
      }
      if (raw.length === 0 || (raw.length === 1 && raw[0] === 13)) return;
      let key: number;
      if (keyCol === 0 && !pairCol && !wantNames) key = leadingKey(raw);
      else {
        const fields = parseCsv(raw.toString("utf8"))[0] ?? [];
        key = Number(digitsOf(fields[keyCol] ?? "") || NaN);
        if (pairCol) {
          from.push(Number(digitsOf(fields[pairIdx] ?? "") || NaN));
          to.push(key);
        }
        if (wantNames) {
          const name = Buffer.from(normalizeName(fields[nameIdx] ?? "") + "\n", "utf8");
          if (nameLen + name.length > nameBuf.length) {
            const bigger = Buffer.allocUnsafe(Math.max(nameBuf.length * 2, nameLen + name.length));
            nameBuf.copy(bigger, 0, 0, nameLen);
            nameBuf = bigger;
          }
          nameStarts.push(nameLen);
          nameEntity.push(key);
          name.copy(nameBuf, nameLen);
          nameLen += name.length;
        }
      }
      if (Number.isNaN(key)) {
        throw new KboError(`${FILES[file].name}: row at byte ${offset} has no number in column ${FILES[file].key}.`);
      }
      rows++;
      const len = raw.length + 1;
      if (key === lastKey && offset === lastEnd && lengths.a[lengths.n - 1] + len < 0xffffffff) {
        lengths.a[lengths.n - 1] += len;
      } else {
        keys.push(key);
        offsets.push(offset);
        lengths.push(len);
        lastKey = key;
      }
      lastEnd = offset + len;
    });
    if (!header) throw new KboError(`${FILES[file].name} is empty.`);

    const k = keys.done();
    const idx: RunIndex = { header, rows, keys: k, offsets: offsets.done(), lengths: lengths.done(), order: sortOrder(k), ms: 0 };
    if (pairCol) {
      const f = from.done();
      idx.pairs = { from: f, to: to.done(), order: sortOrder(f) };
    }
    if (wantNames) {
      this.names = { buf: Buffer.from(nameBuf.subarray(0, nameLen)), starts: nameStarts.done(), entity: nameEntity.done() };
    }
    idx.ms = Date.now() - t0;
    this.built.set(file, idx);
    return idx;
  }

  private fd(file: IndexedFile): number {
    let fd = this.fds.get(file);
    if (fd === undefined) {
      fd = openSync(this.path(file), "r");
      this.fds.set(file, fd);
    }
    return fd;
  }

  /** All rows of one entity in one file, as objects keyed by the column names of the file. */
  async rows(file: IndexedFile, key: number): Promise<Row[]> {
    if (!Number.isFinite(key)) return [];
    const idx = await this.index(file);
    const out: Row[] = [];
    for (const i of findAll(idx.keys, idx.order, key)) {
      const buf = Buffer.allocUnsafe(idx.lengths[i]);
      const n = readSync(this.fd(file), buf, 0, buf.length, idx.offsets[i]);
      for (const r of parseCsv(buf.subarray(0, n).toString("utf8"))) {
        out.push(Object.fromEntries(idx.header.map((h, c) => [h, r[c] ?? ""])));
      }
    }
    return out;
  }

  async has(file: IndexedFile, key: number): Promise<boolean> {
    if (!Number.isFinite(key)) return false;
    const idx = await this.index(file);
    return findAll(idx.keys, idx.order, key).length > 0;
  }

  /** Establishment unit numbers (establishment.csv) or branch ids (branch.csv) of an enterprise. */
  async childrenOf(file: "establishment" | "branch", enterpriseKey: number): Promise<number[]> {
    const p = (await this.index(file)).pairs!;
    return findAll(p.from, p.order, enterpriseKey).map((i) => p.to[i]);
  }

  /**
   * Name search over every denomination (legal names, commercial names, abbreviations, of
   * enterprises, establishment units and branches). All words of the query must occur in the name.
   * Returns the best hit per entity number, best first, at most maxHits.
   */
  async searchNames(query: string, maxHits = 2000): Promise<{ hits: NameHit[]; scanned: number; capped: boolean }> {
    await this.index("denomination");
    const names = this.names!;
    const q = normalizeName(query);
    const tokens = q.split(" ").filter(Boolean);
    if (!tokens.length) return { hits: [], scanned: 0, capped: false };
    const needle = rarestToken(names.buf, tokens);
    const best = new Map<number, NameHit>();
    const SCAN_CAP = 250_000;
    let scanned = 0;
    let pos = 0;
    let capped = false;
    while (true) {
      const hit = names.buf.indexOf(needle, pos);
      if (hit === -1) break;
      // Row that contains this position: last start <= hit.
      let lo = 0;
      let hi = names.starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1;
        if (names.starts[mid] <= hit) lo = mid;
        else hi = mid - 1;
      }
      const end = lo + 1 < names.starts.length ? names.starts[lo + 1] : names.buf.length;
      const name = names.buf.toString("utf8", names.starts[lo], end - 1);
      pos = end;
      scanned++;
      if (tokens.every((t) => name.includes(t))) {
        const padded = ` ${name} `;
        let score = 40;
        if (name === q) score = 100;
        else if (name.startsWith(q + " ")) score = 85;
        else if (padded.includes(` ${q} `)) score = 75;
        else if (tokens.every((t) => padded.includes(` ${t}`))) score = 60;
        score -= Math.min(name.length, 200) / 1000; // shorter names first on equal score
        const key = names.entity[lo];
        const prev = best.get(key);
        if (!prev || score > prev.score) best.set(key, { key, matched: name, score });
      }
      if (scanned >= SCAN_CAP) {
        capped = true;
        break;
      }
    }
    const hits = [...best.values()].sort((a, b) => b.score - a.score || a.key - b.key).slice(0, maxHits);
    return { hits, scanned, capped };
  }

  /** Which files are present and which are already indexed. Never throws for a missing file. */
  fileStatus() {
    return (Object.keys(FILES) as FileId[]).map((id) => {
      const p = this.configured ? join(this.config.dataDir, FILES[id].name) : "";
      const present = p !== "" && existsSync(p);
      const idx = id === "meta" || id === "code" ? undefined : this.built.get(id);
      return {
        file: FILES[id].name,
        present,
        sizeMb: present ? Math.round((statSync(p).size / 1048576) * 10) / 10 : null,
        indexed: Boolean(idx),
        rows: idx ? idx.rows : null,
        indexMs: idx ? idx.ms : null,
      };
    });
  }

  close() {
    for (const fd of this.fds.values()) closeSync(fd);
    this.fds.clear();
  }
}
