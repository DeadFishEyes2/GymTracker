/**
 * Run setup() once from the Apps Script editor (select it, press Run).
 * It is safe to run again: it only adds what is missing.
 *  - creates the Logs, Tree, Sessions and Settings tabs with headers, row 1 frozen
 *  - seeds the default push/pull/legs tree if Tree is empty
 *  - fills missing settings with defaults
 *  - creates the API token (shown in the execution log; also via showToken())
 */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABS).forEach(function (name) { ensureTab_(ss, name); });

  var settings = openTable_('Settings');
  var have = {};
  readAll_(settings).forEach(function (r) { have[str_(r.key)] = true; });
  var missing = {};
  Object.keys(SETTING_DEFAULTS).forEach(function (k) { if (!have[k]) missing[k] = SETTING_DEFAULTS[k]; });
  if (Object.keys(missing).length) writeSettings_(missing);

  var tree = openTable_('Tree');
  var seeded = 0;
  if (tree.lastRow < 2) {
    appendRows_(tree, DEFAULT_TREE.map(function (n) {
      return toRowValues_(tree, {
        node_id: n.node_id, parent_id: n.parent_id, label: n.label, kind: n.kind, sort: n.sort, archived: false,
      });
    }));
    seeded = DEFAULT_TREE.length;
  }

  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('API_TOKEN');
  var created = false;
  if (!token) {
    token = newToken_();
    props.setProperty('API_TOKEN', token);
    created = true;
  }

  var msg = 'Setup done. Tabs ready' + (seeded ? '; seeded ' + seeded + ' buttons' : '') + '.\n' +
    'API token' + (created ? ' (new)' : '') + ': ' + token + '\n' +
    'Paste it, with the web app URL, into the app\'s Settings screen.';
  Logger.log(msg);
  return { seeded: seeded, tokenCreated: created };
}

/** Prints the API token to the execution log. */
function showToken() {
  Logger.log(PropertiesService.getScriptProperties().getProperty('API_TOKEN') || 'No token yet: run setup().');
}

/** Replaces the API token. The app must be given the new one in Settings. */
function rotateToken() {
  var token = newToken_();
  PropertiesService.getScriptProperties().setProperty('API_TOKEN', token);
  Logger.log('New API token: ' + token);
}

function newToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function ensureTab_(ss, name) {
  var spec = TABS[name];
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var width = Math.max(sh.getLastColumn(), 1);
  var current = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) { return String(h).trim(); });
  var have = {};
  current.forEach(function (h) { if (h) have[h] = true; });
  var next = current.filter(function (h) { return !!h; }).length ? current.slice() : [];
  spec.headers.forEach(function (h) { if (!have[h]) next.push(h); });
  if (next.length > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), next.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, next.length).setValues([next]).setFontWeight('bold');
  sh.setFrozenRows(1);
  // Text format on text columns so values such as 2026-12-10 or 10:41 stay as typed.
  next.forEach(function (h, i) {
    if (spec.text.indexOf(h) >= 0) sh.getRange(2, i + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
  });
}
