/**
 * Workout logger: JSON API in front of the bound Google Sheet.
 *
 * Deployed as a web app ("Execute as: me", "Who has access: anyone").
 * Every request carries `token`, which must match the API_TOKEN script property.
 * Apps Script cannot set HTTP status codes, so every response is 200 with
 *   {"ok": true, ...}  or  {"ok": false, "error": "<code>", "message": "..."}
 * Error codes: unauthorized, invalid, conflict, not_found, server_error.
 *
 * POST bodies are JSON sent as text/plain (avoids a CORS preflight).
 *
 * Note: Apps Script loads every .gs file into one global scope, in order.
 * Top-level code here must not call functions from other files; only use them
 * inside functions.
 */

var TZ = 'Europe/Bucharest';
var HOUR_MS = 3600000;
var MAX_BATCH = 200;

/** Overridable in tests. */
function nowMs() {
  return Date.now();
}

function doGet(e) {
  return respond_(function () {
    var p = (e && e.parameter) || {};
    return route_(String(p.action || ''), p, 'GET');
  });
}

function doPost(e) {
  return respond_(function () {
    var body;
    try {
      body = JSON.parse((e && e.postData && e.postData.contents) || '');
    } catch (err) {
      throw apiError_('invalid', 'Request body must be JSON.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw apiError_('invalid', 'Request body must be a JSON object.');
    }
    return route_(String(body.action || ''), body, 'POST');
  });
}

function route_(action, req, method) {
  checkToken_(req.token);
  if (method === 'GET') {
    switch (action) {
      case 'bootstrap':
        return apiBootstrap_();
      case 'history':
        return apiHistory_(req);
      case 'ping':
        return { pong: true, time: new Date(nowMs()).toISOString() };
    }
  } else {
    switch (action) {
      case 'log':
        return withLock_(function () { return apiLog_(req); });
      case 'logBatch':
        return withLock_(function () { return apiLogBatch_(req); });
      case 'editLog':
        return withLock_(function () { return apiEditLog_(req); });
      case 'deleteLog':
        return withLock_(function () { return apiDeleteLog_(req); });
      case 'saveTree':
        return withLock_(function () { return apiSaveTree_(req); });
      case 'saveSettings':
        return withLock_(function () { return apiSaveSettings_(req); });
    }
  }
  throw apiError_('invalid', 'Unknown ' + method + ' action "' + action + '".');
}

function respond_(fn) {
  var out;
  try {
    out = Object.assign({ ok: true }, fn() || {});
  } catch (err) {
    if (err && err.apiCode) {
      out = { ok: false, error: err.apiCode, message: err.message };
    } else {
      console.error(err && err.stack ? err.stack : err);
      out = { ok: false, error: 'server_error', message: String((err && err.message) || err) };
    }
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function apiError_(code, message) {
  var e = new Error(message);
  e.apiCode = code;
  return e;
}

function checkToken_(token) {
  var expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!expected || typeof token !== 'string' || !safeEqual_(token, expected)) {
    throw apiError_('unauthorized', 'Missing or wrong token.');
  }
}

function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Serialise all writes so two quick taps cannot corrupt session assignment. */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (err) {
    throw apiError_('server_error', 'The Sheet is busy, try again.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function formatLocal_(ms, pattern) {
  return Utilities.formatDate(new Date(ms), TZ, pattern);
}

/** Session id from the session's first set: S-<local yyyyMMdd-HHmm>. */
function makeSessionId_(startMs) {
  return 'S-' + formatLocal_(startMs, 'yyyyMMdd-HHmm');
}
