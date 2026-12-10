// GENERATED from shared/session.ts by tools/build-gas.mjs. Do not edit by hand.
"use strict";
var SessionLogic = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // shared/session.ts
  var session_exports = {};
  __export(session_exports, {
    DEFAULT_TZ: () => DEFAULT_TZ,
    HOUR_MS: () => HOUR_MS,
    assignSession: () => assignSession,
    defaultSessionId: () => defaultSessionId,
    liveSorted: () => liveSorted,
    localParts: () => localParts,
    recomputeRange: () => recomputeRange,
    renumber: () => renumber,
    setNumber: () => setNumber,
    toMs: () => toMs
  });
  var DEFAULT_TZ = "Europe/Bucharest";
  var HOUR_MS = 36e5;
  function toMs(ts) {
    if (typeof ts === "number") return ts;
    const ms = typeof ts === "string" ? Date.parse(ts) : ts.getTime();
    if (Number.isNaN(ms)) throw new Error("Bad timestamp: " + String(ts));
    return ms;
  }
  var formatters = {};
  function localParts(ms, tz = DEFAULT_TZ) {
    let f = formatters[tz];
    if (!f) {
      f = formatters[tz] = new Intl.DateTimeFormat("en-GB", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
      });
    }
    const p = {};
    for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value;
    return {
      /** 2026-12-10 */
      date: `${p.year}-${p.month}-${p.day}`,
      /** 10:41 */
      time: `${p.hour}:${p.minute}`,
      /** 20261210-1041 */
      compact: `${p.year}${p.month}${p.day}-${p.hour}${p.minute}`
    };
  }
  function defaultSessionId(startMs, tz = DEFAULT_TZ) {
    return "S-" + localParts(startMs, tz).compact;
  }
  function compareLogs(a, b) {
    const d = toMs(a.logged_at_utc) - toMs(b.logged_at_utc);
    if (d !== 0) return d;
    return a.log_id < b.log_id ? -1 : a.log_id > b.log_id ? 1 : 0;
  }
  function liveSorted(logs) {
    return logs.filter((l) => !l.deleted).sort(compareLogs);
  }
  function assignSession(newTs, logs, windowHours, makeId = (ms) => defaultSessionId(ms)) {
    const t = toMs(newTs);
    const live = liveSorted(logs);
    let prev;
    for (const l of live) {
      if (toMs(l.logged_at_utc) <= t) prev = l;
      else break;
    }
    if (!prev || !prev.session_id) return { session_id: makeId(t), isNew: true, start: t };
    const sid = prev.session_id;
    let start = Infinity;
    for (const l of live) if (l.session_id === sid) start = Math.min(start, toMs(l.logged_at_utc));
    if (t - start < windowHours * HOUR_MS) return { session_id: sid, isNew: false, start };
    return { session_id: makeId(t), isNew: true, start: t };
  }
  function setNumber(entry, logs) {
    const probe = entry;
    let n = 1;
    for (const l of logs) {
      if (l.deleted || l.log_id === entry.log_id) continue;
      if (l.session_id !== entry.session_id || l.exercise_id !== entry.exercise_id) continue;
      if (compareLogs(l, probe) < 0) n++;
    }
    return n;
  }
  function renumber(logs, sessionIds) {
    var _a;
    const only = sessionIds ? new Set(sessionIds) : null;
    const counters = /* @__PURE__ */ new Map();
    const changes = [];
    for (const l of liveSorted(logs)) {
      if (!l.session_id || only && !only.has(l.session_id)) continue;
      const key = l.session_id + "\0" + l.exercise_id;
      const n = ((_a = counters.get(key)) != null ? _a : 0) + 1;
      counters.set(key, n);
      if (l.set_no !== n) changes.push({ log_id: l.log_id, session_id: l.session_id, set_no: n });
    }
    return changes;
  }
  function recomputeRange(logs, fromTs, windowHours, makeId = (ms) => defaultSessionId(ms)) {
    var _a;
    const from = toMs(fromTs);
    const windowMs = windowHours * HOUR_MS;
    const live = liveSorted(logs);
    const newSid = /* @__PURE__ */ new Map();
    const start = /* @__PURE__ */ new Map();
    const touched = /* @__PURE__ */ new Set();
    let prevSid;
    for (const l of live) {
      const t = toMs(l.logged_at_utc);
      let sid;
      if (t < from && l.session_id) {
        sid = l.session_id;
      } else {
        const prevStart = prevSid !== void 0 ? start.get(prevSid) : void 0;
        sid = prevSid !== void 0 && prevStart !== void 0 && t - prevStart < windowMs ? prevSid : makeId(t);
        touched.add(sid);
        if (l.session_id) touched.add(l.session_id);
      }
      newSid.set(l.log_id, sid);
      if (!start.has(sid)) start.set(sid, t);
      prevSid = sid;
    }
    const counters = /* @__PURE__ */ new Map();
    const changes = [];
    for (const l of live) {
      const sid = newSid.get(l.log_id);
      if (!touched.has(sid)) continue;
      const key = sid + "\0" + l.exercise_id;
      const n = ((_a = counters.get(key)) != null ? _a : 0) + 1;
      counters.set(key, n);
      if (sid !== l.session_id || n !== l.set_no) changes.push({ log_id: l.log_id, session_id: sid, set_no: n });
    }
    return changes;
  }
  return __toCommonJS(session_exports);
})();
