// A small in-memory stand-in for the Apps Script services the backend uses
// (SpreadsheetApp, LockService, PropertiesService, ContentService, Utilities).
// It loads the real backend/*.gs files into a Node `vm` context, so unit tests
// and the local mock server exercise the exact code that runs on Google.
//
// It is deliberately strict where real Sheets is strict: reading or writing past
// the sheet's max rows/columns throws, as it does on Google.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const BACKEND_FILES = ['Code.gs', 'Sheets.gs', 'Logs.gs', 'Tree.gs', 'Setup.gs', 'Session.gs', 'DefaultTree.gs'];

class FakeRange {
  constructor(sheet, row, col, numRows, numCols) {
    if (row < 1 || col < 1 || numRows < 1 || numCols < 1) throw new Error(`Bad range ${row},${col},${numRows},${numCols}`);
    if (row + numRows - 1 > sheet.maxRows || col + numCols - 1 > sheet.maxCols) {
      throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
    }
    Object.assign(this, { sheet, row, col, numRows, numCols });
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const src = this.sheet.data[this.row - 1 + r] || [];
      const line = [];
      for (let c = 0; c < this.numCols; c++) {
        const v = src[this.col - 1 + c];
        line.push(v === undefined || v === null ? '' : v);
      }
      out.push(line);
    }
    return out;
  }
  getValue() {
    return this.getValues()[0][0];
  }
  setValues(values) {
    if (values.length !== this.numRows || values.some((r) => r.length !== this.numCols)) {
      throw new Error(`setValues: data is ${values.length}x${values[0]?.length}, range is ${this.numRows}x${this.numCols}`);
    }
    this.sheet.writes++;
    for (let r = 0; r < this.numRows; r++) {
      const idx = this.row - 1 + r;
      while (this.sheet.data.length <= idx) this.sheet.data.push([]);
      const line = this.sheet.data[idx];
      for (let c = 0; c < this.numCols; c++) line[this.col - 1 + c] = values[r][c];
    }
    return this;
  }
  setValue(v) {
    return this.setValues([[v]]);
  }
  clearContent() {
    for (let r = 0; r < this.numRows; r++) {
      const line = this.sheet.data[this.row - 1 + r];
      if (!line) continue;
      for (let c = 0; c < this.numCols; c++) line[this.col - 1 + c] = '';
    }
    this.sheet.trim();
    return this;
  }
  setNumberFormat() {
    return this;
  }
  setFontWeight() {
    return this;
  }
}

class FakeSheet {
  constructor(name) {
    this.name = name;
    this.data = [];
    this.maxRows = 1000;
    this.maxCols = 26;
    this.frozen = 0;
    this.writes = 0;
  }
  getName() {
    return this.name;
  }
  trim() {
    const empty = (line) => !line || line.every((v) => v === '' || v === undefined || v === null);
    while (this.data.length && empty(this.data[this.data.length - 1])) this.data.pop();
  }
  getLastRow() {
    this.trim();
    return this.data.length;
  }
  getLastColumn() {
    let max = 0;
    for (const line of this.data) {
      for (let c = line.length - 1; c >= 0; c--) {
        if (line[c] !== '' && line[c] !== undefined && line[c] !== null) {
          max = Math.max(max, c + 1);
          break;
        }
      }
    }
    return max;
  }
  getMaxRows() {
    return this.maxRows;
  }
  getMaxColumns() {
    return this.maxCols;
  }
  insertRowsAfter(_after, n) {
    this.maxRows += n;
    return this;
  }
  insertColumnsAfter(_after, n) {
    this.maxCols += n;
    return this;
  }
  getRange(row, col, numRows = 1, numCols = 1) {
    return new FakeRange(this, row, col, numRows, numCols);
  }
  getDataRange() {
    return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1));
  }
  appendRow(values) {
    this.data.push([...values]);
    if (this.data.length > this.maxRows) this.maxRows = this.data.length;
    return this;
  }
  setFrozenRows(n) {
    this.frozen = n;
  }
  /** Test helper: rows as objects keyed by header. */
  rows() {
    const [header = [], ...rest] = this.data;
    return rest.map((line) => Object.fromEntries(header.map((h, i) => [h, line[i] ?? ''])));
  }
}

class FakeSpreadsheet {
  constructor() {
    this.sheets = new Map();
    this.insertSheet('Sheet1');
  }
  getSheetByName(name) {
    return this.sheets.get(name) || null;
  }
  insertSheet(name) {
    const sh = new FakeSheet(name);
    this.sheets.set(name, sh);
    return sh;
  }
  getSheets() {
    return [...this.sheets.values()];
  }
  toJSON() {
    return Object.fromEntries([...this.sheets].map(([n, s]) => [n, { data: s.data, maxRows: s.maxRows, maxCols: s.maxCols }]));
  }
  static fromJSON(obj) {
    const ss = new FakeSpreadsheet();
    ss.sheets.clear();
    for (const [name, s] of Object.entries(obj)) {
      const sh = ss.insertSheet(name);
      Object.assign(sh, s);
    }
    return ss;
  }
}

function formatDate(date, tz, pattern) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return pattern.replace(/yyyy|MM|dd|HH|mm|ss/g, (tok) => ({ yyyy: p.year, MM: p.month, dd: p.day, HH: p.hour, mm: p.minute, ss: p.second })[tok]);
}

/**
 * @param {{ token?: string|null, spreadsheet?: FakeSpreadsheet, quiet?: boolean }} opts
 */
export function createBackend(opts = {}) {
  const ss = opts.spreadsheet || new FakeSpreadsheet();
  const props = new Map();
  if (opts.token !== null) props.set('API_TOKEN', opts.token || 'test-token');
  const logs = [];
  const lockState = { held: false, waits: 0 };

  const sandbox = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => {
          props.set(k, String(v));
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {
          lockState.waits++;
          if (lockState.held) throw new Error('Lock already held (re-entrant write)');
          lockState.held = true;
        },
        releaseLock: () => {
          lockState.held = false;
        },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (s) => ({
        content: s,
        setMimeType() {
          return this;
        },
        getContent() {
          return this.content;
        },
      }),
    },
    Utilities: { getUuid: () => randomUUID(), formatDate },
    Logger: { log: (m) => logs.push(String(m)) },
    console: opts.quiet ? { ...console, error: () => {} } : console,
  };
  const ctx = vm.createContext(sandbox);
  for (const f of BACKEND_FILES) {
    vm.runInContext(readFileSync(resolve(root, 'backend', f), 'utf8'), ctx, { filename: f });
  }

  const parse = (out) => JSON.parse(out.getContent());
  return {
    ctx,
    ss,
    props,
    logs,
    lockState,
    sheet: (name) => ss.getSheetByName(name),
    /** Pin "now" for the backend's validation and current-session checks. */
    setNow(ms) {
      ctx.nowMs = () => ms;
    },
    setup() {
      return ctx.setup();
    },
    get(params) {
      const parameter = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]));
      return parse(ctx.doGet({ parameter }));
    },
    post(body) {
      return parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }));
    },
  };
}

export { FakeSpreadsheet };
