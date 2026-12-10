/**
 * Table helpers. Row 1 of every tab is the header; columns are found by
 * header name, never by position, so hand-reordering columns (or adding your
 * own extra columns) in the Sheet is safe.
 */

var TABS = {
  Logs: {
    headers: ['log_id', 'logged_at_utc', 'date', 'time', 'session_id', 'exercise_id', 'exercise_name', 'path',
      'weight_kg', 'reps', 'set_no', 'deleted'],
    text: ['log_id', 'logged_at_utc', 'date', 'time', 'session_id', 'exercise_id', 'exercise_name', 'path'],
  },
  Tree: {
    headers: ['node_id', 'parent_id', 'label', 'kind', 'sort', 'archived'],
    text: ['node_id', 'parent_id', 'label', 'kind'],
  },
  Sessions: {
    headers: ['session_id', 'start_utc', 'end_utc', 'date', 'start_time', 'sets', 'split'],
    text: ['session_id', 'start_utc', 'end_utc', 'date', 'start_time', 'split'],
  },
  Settings: {
    headers: ['key', 'value'],
    text: ['key'],
  },
};

var SETTING_DEFAULTS = { session_window_hours: 5, unit: 'kg', weight_step: 2.5, tree_version: 1 };

function openTable_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw apiError_('server_error', 'The "' + name + '" tab is missing. Run setup() in the Apps Script editor.');
  var width = Math.max(sh.getLastColumn(), 1);
  var names = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
  var col = {};
  names.forEach(function (n, i) { if (n && !(n in col)) col[n] = i; });
  TABS[name].headers.forEach(function (h) {
    if (!(h in col)) throw apiError_('server_error', 'Column "' + h + '" is missing in the ' + name + ' tab. Run setup().');
  });
  return { name: name, sheet: sh, names: names, col: col, width: width, lastRow: sh.getLastRow() };
}

/** Rows fromRow..toRow (1-based, inclusive) as objects keyed by header, plus _row and _vals. */
function readRange_(t, fromRow, toRow) {
  fromRow = Math.max(fromRow, 2);
  toRow = Math.min(toRow, t.lastRow);
  if (toRow < fromRow) return [];
  var vals = t.sheet.getRange(fromRow, 1, toRow - fromRow + 1, t.width).getValues();
  return vals.map(function (v, i) {
    var o = { _row: fromRow + i, _vals: v };
    for (var k in t.col) o[k] = v[t.col[k]];
    return o;
  });
}

function readAll_(t) {
  return readRange_(t, 2, t.lastRow);
}

function readColumn_(t, name) {
  if (t.lastRow < 2) return [];
  return t.sheet.getRange(2, t.col[name] + 1, t.lastRow - 1, 1).getValues().map(function (r) { return r[0]; });
}

/** A full row array in sheet column order: `base` (existing values) overlaid with known keys from obj. */
function toRowValues_(t, obj, base) {
  var row = base ? base.slice() : [];
  while (row.length < t.width) row.push('');
  for (var k in t.col) if (obj[k] !== undefined) row[t.col[k]] = obj[k];
  return row;
}

function writeRow_(t, row, values) {
  t.sheet.getRange(row, 1, 1, t.width).setValues([values]);
}

/** Make sure the sheet has at least `lastRow` rows (getRange past the end throws). */
function ensureRows_(sheet, lastRow) {
  var max = sheet.getMaxRows();
  if (lastRow > max) sheet.insertRowsAfter(max, Math.max(lastRow - max, 100));
}

/** Set plain-text format on the tab's text columns for rows from..from+n-1, so Sheets keeps "2026-12-10" as text. */
function formatTextColumns_(t, fromRow, n) {
  var cols = TABS[t.name].text.map(function (h) { return t.col[h] + 1; }).sort(function (a, b) { return a - b; });
  var i = 0;
  while (i < cols.length) {
    var j = i;
    while (j + 1 < cols.length && cols[j + 1] === cols[j] + 1) j++;
    t.sheet.getRange(fromRow, cols[i], n, cols[j] - cols[i] + 1).setNumberFormat('@');
    i = j + 1;
  }
}

function appendRows_(t, rows) {
  if (!rows.length) return;
  ensureRows_(t.sheet, t.lastRow + rows.length);
  formatTextColumns_(t, t.lastRow + 1, rows.length);
  t.sheet.getRange(t.lastRow + 1, 1, rows.length, t.width).setValues(rows);
  t.lastRow += rows.length;
}

/** Replace all data rows of a table with `rows` (used for the small derived Sessions tab). */
function rewriteRows_(t, rows) {
  var oldCount = Math.max(t.lastRow - 1, 0);
  if (rows.length) {
    ensureRows_(t.sheet, rows.length + 1);
    formatTextColumns_(t, 2, rows.length);
    t.sheet.getRange(2, 1, rows.length, t.width).setValues(rows);
  }
  if (oldCount > rows.length) t.sheet.getRange(2 + rows.length, 1, oldCount - rows.length, t.width).clearContent();
  t.lastRow = rows.length + 1;
}

// ---- value normalisers (cells may hold numbers, booleans, Dates or text) ----

function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

function str_(v) {
  if (v === null || v === undefined) return '';
  if (isDate_(v)) return v.toISOString();
  return String(v).trim();
}

function bool_(v) {
  return v === true || String(v).trim().toUpperCase() === 'TRUE';
}

function num_(v, dflt) {
  if (v === '' || v === null || v === undefined) return dflt;
  var n = Number(v);
  return isFinite(n) ? n : dflt;
}

// ---- Settings ----

function readSettings_() {
  var t = openTable_('Settings');
  var s = Object.assign({}, SETTING_DEFAULTS);
  readAll_(t).forEach(function (r) {
    var k = str_(r.key);
    if (!k || !(k in SETTING_DEFAULTS)) return;
    s[k] = typeof SETTING_DEFAULTS[k] === 'number' ? num_(r.value, SETTING_DEFAULTS[k]) : str_(r.value) || SETTING_DEFAULTS[k];
  });
  return s;
}

function writeSettings_(changes) {
  var t = openTable_('Settings');
  var byKey = {};
  readAll_(t).forEach(function (r) { byKey[str_(r.key)] = r; });
  var appends = [];
  Object.keys(changes).forEach(function (k) {
    var r = byKey[k];
    if (r) writeRow_(t, r._row, toRowValues_(t, { key: k, value: changes[k] }, r._vals));
    else appends.push(toRowValues_(t, { key: k, value: changes[k] }));
  });
  appendRows_(t, appends);
}

function apiSaveSettings_(req) {
  var input = req.settings && typeof req.settings === 'object' ? req.settings : req;
  var changes = {};
  if (input.session_window_hours !== undefined) {
    var h = Number(input.session_window_hours);
    if (!isFinite(h) || h < 1 || h > 24) throw apiError_('invalid', 'session_window_hours must be 1–24.');
    changes.session_window_hours = h;
  }
  if (input.weight_step !== undefined) {
    var st = Number(input.weight_step);
    if (!isFinite(st) || st < 0.25 || st > 20) throw apiError_('invalid', 'weight_step must be 0.25–20.');
    changes.weight_step = st;
  }
  if (input.unit !== undefined) {
    if (input.unit !== 'kg') throw apiError_('invalid', 'Only kg is supported.');
    changes.unit = 'kg';
  }
  if (!Object.keys(changes).length) throw apiError_('invalid', 'No settings to change.');
  writeSettings_(changes);
  return { settings: readSettings_() };
}
