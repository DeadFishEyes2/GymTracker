/**
 * Logs: one row per set, append-only. Edits change cells in place; deletes
 * set `deleted` = TRUE. Session assignment uses the shared SessionLogic
 * module (backend/Session.gs, generated from shared/session.ts).
 */

var CONTEXT_HOURS = 36; // how far before the earliest relevant set we load rows (24 h recompute + 2 × 5 h window + slack)

function parseLog_(r) {
  var iso = str_(r.logged_at_utc);
  return {
    log_id: str_(r.log_id),
    logged_at_utc: iso,
    ms: Date.parse(iso),
    date: str_(r.date),
    time: str_(r.time),
    session_id: str_(r.session_id),
    exercise_id: str_(r.exercise_id),
    exercise_name: str_(r.exercise_name),
    path: str_(r.path),
    weight_kg: num_(r.weight_kg, 0),
    reps: num_(r.reps, 0),
    set_no: num_(r.set_no, 0),
    deleted: bool_(r.deleted),
    _row: r._row,
    _vals: r._vals,
  };
}

function publicLog_(l) {
  return {
    log_id: l.log_id,
    logged_at_utc: l.logged_at_utc,
    date: l.date,
    time: l.time,
    session_id: l.session_id,
    exercise_id: l.exercise_id,
    exercise_name: l.exercise_name,
    path: l.path,
    weight_kg: l.weight_kg,
    reps: l.reps,
    set_no: l.set_no,
  };
}

function usable_(l) {
  return !isNaN(l.ms) && !!l.log_id;
}

/** Cheap scan of three columns: where each log_id lives, and the newest non-deleted timestamp. */
function scanLogs_(t) {
  var ids = readColumn_(t, 'log_id');
  var stamps = readColumn_(t, 'logged_at_utc');
  var dels = readColumn_(t, 'deleted');
  var idRow = {};
  var ms = [];
  var maxLiveMs = -Infinity;
  for (var i = 0; i < ids.length; i++) {
    var id = str_(ids[i]);
    if (id && !(id in idRow)) idRow[id] = i + 2;
    var m = Date.parse(str_(stamps[i]));
    ms.push(m);
    if (!isNaN(m) && !bool_(dels[i]) && m > maxLiveMs) maxLiveMs = m;
  }
  return { idRow: idRow, ms: ms, maxLiveMs: maxLiveMs };
}

/**
 * Every row whose timestamp is >= sinceMs, read as one contiguous block from the
 * first such row to the bottom (rows are appended roughly in time order).
 */
function readLogWindow_(t, scan, sinceMs) {
  var first = -1;
  for (var i = 0; i < scan.ms.length; i++) {
    if (!isNaN(scan.ms[i]) && scan.ms[i] >= sinceMs) { first = i + 2; break; }
  }
  if (first < 0) return [];
  return readRange_(t, first, t.lastRow).map(parseLog_).filter(usable_);
}

function checkLogId_(id) {
  var s = typeof id === 'string' ? id.trim() : '';
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(s)) throw apiError_('invalid', 'log_id must be 8–64 letters, digits, - or _.');
  return s;
}

function validWeight_(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') throw apiError_('invalid', 'weight_kg is required.');
  var w = Number(v);
  if (!isFinite(w) || w < 0 || w > 500) throw apiError_('invalid', 'weight_kg must be 0–500.');
  return Math.round(w * 1000) / 1000;
}

function validReps_(v) {
  var r = Number(v);
  if (v === null || v === '' || typeof v === 'boolean' || !isFinite(r) || Math.floor(r) !== r || r < 1 || r > 100) {
    throw apiError_('invalid', 'reps must be a whole number 1–100.');
  }
  return r;
}

function indexNodes_(nodes) {
  var byId = {};
  nodes.forEach(function (n) { byId[n.node_id] = n; });
  return byId;
}

/** "Push > Chest > Incline press" for Incline dumbbell press (ancestors only). */
function nodePath_(byId, node) {
  var labels = [];
  var seen = {};
  var cur = byId[node.parent_id];
  while (cur && !seen[cur.node_id]) {
    seen[cur.node_id] = true;
    labels.unshift(cur.label);
    cur = byId[cur.parent_id];
  }
  return labels.join(' > ');
}

function validateNewLog_(b, id, byId, now) {
  var ms = Date.parse(typeof b.logged_at_utc === 'string' ? b.logged_at_utc : '');
  if (isNaN(ms)) throw apiError_('invalid', 'logged_at_utc must be an ISO-8601 timestamp.');
  if (ms > now + 10 * 60000) throw apiError_('invalid', 'logged_at_utc is more than 10 minutes in the future.');
  if (ms < now - 7 * 24 * HOUR_MS && b.backfill !== true) {
    throw apiError_('invalid', 'logged_at_utc is older than 7 days; send backfill: true to log it anyway.');
  }
  var weight = validWeight_(b.weight_kg);
  var reps = validReps_(b.reps);
  var node = byId[String(b.exercise_id || '')];
  if (!node) throw apiError_('not_found', 'Unknown exercise_id "' + b.exercise_id + '".');
  if (node.kind !== 'exercise') throw apiError_('invalid', '"' + node.label + '" is a category, not an exercise.');
  var iso = new Date(ms).toISOString().replace('.000Z', 'Z');
  return {
    log_id: id,
    logged_at_utc: iso,
    ms: ms,
    date: formatLocal_(ms, 'yyyy-MM-dd'),
    time: formatLocal_(ms, 'HH:mm'),
    session_id: '',
    exercise_id: node.node_id,
    exercise_name: node.label,
    path: nodePath_(byId, node),
    weight_kg: weight,
    reps: reps,
    set_no: 0,
    deleted: false,
    _new: true,
  };
}

/** Apply SessionLogic changes to loaded logs; records old and new session ids in `touched`. */
function applyAssignments_(logs, changes, touched) {
  var byId = {};
  logs.forEach(function (l) { byId[l.log_id] = l; });
  var changed = [];
  changes.forEach(function (c) {
    var l = byId[c.log_id];
    if (!l) return;
    if (l.session_id) touched[l.session_id] = true;
    touched[c.session_id] = true;
    l.session_id = c.session_id;
    l.set_no = c.set_no;
    if (!l._new) {
      l._dirty = true;
      changed.push(c);
    }
  });
  return changed;
}

function logRowObject_(l) {
  return {
    log_id: l.log_id,
    logged_at_utc: l.logged_at_utc,
    date: l.date,
    time: l.time,
    session_id: l.session_id,
    exercise_id: l.exercise_id,
    exercise_name: l.exercise_name,
    path: l.path,
    weight_kg: l.weight_kg,
    reps: l.reps,
    set_no: l.set_no,
    deleted: l.deleted,
  };
}

/** Write new rows and the session_id/set_no of changed existing rows. */
function flushLogs_(t, logs) {
  var appends = [];
  logs.forEach(function (l) {
    if (l._new) {
      appends.push(toRowValues_(t, logRowObject_(l)));
    } else if (l._dirty) {
      writeRow_(t, l._row, toRowValues_(t, { session_id: l.session_id, set_no: l.set_no, deleted: l.deleted }, l._vals));
      l._dirty = false;
    }
  });
  appendRows_(t, appends);
}

/**
 * Core of log and logBatch. Returns { results: [...one per input, in order], changed: [...] }
 * where `changed` lists existing logs whose session_id/set_no were rewritten.
 */
function writeLogs_(inputs) {
  var now = nowMs();
  var settings = readSettings_();
  var byId = indexNodes_(readTree_().nodes);
  var t = openTable_('Logs');
  var scan = scanLogs_(t);

  var results = new Array(inputs.length);
  var prepared = [];
  var seenInBatch = {};
  inputs.forEach(function (b, i) {
    try {
      if (!b || typeof b !== 'object') throw apiError_('invalid', 'Each log must be an object.');
      var id = checkLogId_(b.log_id);
      if (scan.idRow[id] || seenInBatch[id]) {
        prepared.push({ i: i, dup: id });
        return;
      }
      var l = validateNewLog_(b, id, byId, now);
      seenInBatch[id] = true;
      prepared.push({ i: i, log: l });
    } catch (err) {
      if (!err.apiCode) throw err;
      results[i] = { ok: false, log_id: b && b.log_id, error: err.apiCode, message: err.message };
    }
  });

  var news = prepared.filter(function (p) { return p.log; });
  var logs = [];
  var changed = [];
  if (news.length) {
    var minMs = Math.min.apply(null, news.map(function (p) { return p.log.ms; }));
    var since = Math.min(minMs, scan.maxLiveMs) - CONTEXT_HOURS * HOUR_MS;
    logs = readLogWindow_(t, scan, since);

    var windowH = settings.session_window_hours;
    var touched = {};
    news.forEach(function (p) {
      var l = p.log;
      var live = logs.filter(function (x) { return !x.deleted; });
      var maxLive = live.reduce(function (m, x) { return Math.max(m, x.ms); }, -Infinity);
      if (l.ms > maxLive) {
        // Normal case: strictly the newest set. Only the latest session matters.
        // (A tie with the newest set goes the full path: ordering then falls back to
        // log_id, which can put the new set before an existing one and renumber it.)
        l.session_id = SessionLogic.assignSession(l.ms, live, windowH, makeSessionId_).session_id;
        l.set_no = SessionLogic.setNumber(l, live);
        logs.push(l);
      } else {
        // Arrived out of order (offline queue flushed late) or tied: re-run the last 24 h.
        logs.push(l);
        var changes = SessionLogic.recomputeRange(logs, l.ms - 24 * HOUR_MS, windowH, makeSessionId_);
        changed = changed.concat(applyAssignments_(logs, changes, touched));
      }
      touched[l.session_id] = true;
    });

    flushLogs_(t, logs);
    updateSessions_(Object.keys(touched), logs);
  }

  var loaded = {};
  logs.forEach(function (l) { loaded[l.log_id] = l; });
  prepared.forEach(function (p) {
    var l = p.log || loaded[p.dup] || parseLog_(readRange_(t, scan.idRow[p.dup], scan.idRow[p.dup])[0]);
    results[p.i] = { ok: true, log_id: l.log_id, session_id: l.session_id, set_no: l.set_no, duplicate: !p.log };
  });

  // Keep only the final value per log in `changed`.
  var lastChange = {};
  changed.forEach(function (c) { lastChange[c.log_id] = loaded[c.log_id]; });
  changed = Object.keys(lastChange).map(function (id) {
    var l = lastChange[id];
    return { log_id: l.log_id, session_id: l.session_id, set_no: l.set_no };
  });

  return { results: results, changed: changed };
}

function apiLog_(req) {
  var r = writeLogs_([req]);
  var x = r.results[0];
  if (!x.ok) throw apiError_(x.error, x.message);
  return { log_id: x.log_id, session_id: x.session_id, set_no: x.set_no, duplicate: x.duplicate, changed: r.changed };
}

function apiLogBatch_(req) {
  if (!Array.isArray(req.logs)) throw apiError_('invalid', 'logs must be an array.');
  if (req.logs.length > MAX_BATCH) throw apiError_('invalid', 'At most ' + MAX_BATCH + ' logs per batch.');
  if (!req.logs.length) return { results: [], changed: [] };
  return writeLogs_(req.logs);
}

function findLogRow_(t, id) {
  var ids = readColumn_(t, 'log_id');
  for (var i = 0; i < ids.length; i++) if (str_(ids[i]) === id) return i + 2;
  return 0;
}

function apiEditLog_(req) {
  var id = checkLogId_(req.log_id);
  var t = openTable_('Logs');
  var row = findLogRow_(t, id);
  if (!row) throw apiError_('not_found', 'No log with id ' + id + '.');
  var l = parseLog_(readRange_(t, row, row)[0]);
  if (l.deleted) throw apiError_('not_found', 'That set was deleted.');
  var upd = {};
  if (req.weight_kg !== undefined) upd.weight_kg = validWeight_(req.weight_kg);
  if (req.reps !== undefined) upd.reps = validReps_(req.reps);
  var moved = false;
  if (req.exercise_id !== undefined && String(req.exercise_id) !== l.exercise_id) {
    // Move the set to another exercise: new name and path, then renumber its session.
    var byId = indexNodes_(readTree_().nodes);
    var node = byId[String(req.exercise_id)];
    if (!node) throw apiError_('not_found', 'Unknown exercise_id "' + req.exercise_id + '".');
    if (node.kind !== 'exercise') throw apiError_('invalid', '"' + node.label + '" is a category, not an exercise.');
    upd.exercise_id = node.node_id;
    upd.exercise_name = node.label;
    upd.path = nodePath_(byId, node);
    moved = true;
  } else if (req.exercise_id !== undefined && !Object.keys(upd).length) {
    return { log: publicLog_(l), changed: [] };
  }
  if (!Object.keys(upd).length) throw apiError_('invalid', 'Send weight_kg, reps and/or exercise_id.');
  writeRow_(t, row, toRowValues_(t, upd, l._vals));
  Object.assign(l, upd);
  if (!moved || isNaN(l.ms) || !l.session_id) return { log: publicLog_(l), changed: [] };

  var scan = scanLogs_(t);
  var logs = readLogWindow_(t, scan, l.ms - 6 * HOUR_MS);
  var touched = {};
  touched[l.session_id] = true;
  var changed = applyAssignments_(logs, SessionLogic.renumber(logs, [l.session_id]), touched);
  flushLogs_(t, logs);
  updateSessions_([l.session_id], logs);
  logs.forEach(function (x) { if (x.log_id === id) l.set_no = x.set_no; });
  return { log: publicLog_(l), changed: changed };
}

function apiDeleteLog_(req) {
  var id = checkLogId_(req.log_id);
  var t = openTable_('Logs');
  var scan = scanLogs_(t);
  var row = scan.idRow[id];
  if (!row) throw apiError_('not_found', 'No log with id ' + id + '.');
  var target = parseLog_(readRange_(t, row, row)[0]);
  if (target.deleted) return { log_id: id, changed: [], alreadyDeleted: true };

  if (isNaN(target.ms)) {
    writeRow_(t, row, toRowValues_(t, { deleted: true }, target._vals));
    return { log_id: id, changed: [] };
  }

  // The whole session lies within 5 h either side of this set.
  var logs = readLogWindow_(t, scan, target.ms - 6 * HOUR_MS);
  var mine = null;
  logs.forEach(function (l) { if (l.log_id === id) mine = l; });
  mine.deleted = true;
  mine._dirty = true;
  var touched = {};
  touched[mine.session_id] = true;
  var changed = applyAssignments_(logs, SessionLogic.renumber(logs, [mine.session_id]), touched);
  flushLogs_(t, logs);
  updateSessions_([mine.session_id], logs);
  return { log_id: id, changed: changed };
}

function apiHistory_(req) {
  var ex = str_(req.exercise_id);
  if (!ex) throw apiError_('invalid', 'exercise_id is required.');
  var limit = Math.max(1, Math.min(500, Math.floor(num_(req.limit, 50))));
  var t = openTable_('Logs');
  var logs = readAll_(t).map(parseLog_).filter(function (l) {
    return usable_(l) && !l.deleted && l.exercise_id === ex;
  });
  logs.sort(function (a, b) { return b.ms - a.ms; });
  return { exercise_id: ex, sets: logs.slice(0, limit).map(publicLog_) };
}

/** Recompute the Sessions rows for the given session ids from the loaded logs. */
function updateSessions_(ids, logs) {
  ids = ids.filter(function (id) { return !!id; });
  if (!ids.length) return;
  var want = {};
  ids.forEach(function (id) { want[id] = true; });

  var bySid = {};
  logs.forEach(function (l) {
    if (!l.deleted && want[l.session_id]) (bySid[l.session_id] = bySid[l.session_id] || []).push(l);
  });

  var t = openTable_('Sessions');
  var keep = readAll_(t).filter(function (r) { return !want[str_(r.session_id)]; }).map(function (r) { return r._vals; });
  var fresh = Object.keys(bySid).map(function (sid) {
    var ls = bySid[sid].sort(function (a, b) { return a.ms - b.ms; });
    var first = ls[0];
    var last = ls[ls.length - 1];
    return toRowValues_(t, {
      session_id: sid,
      start_utc: first.logged_at_utc,
      end_utc: last.logged_at_utc,
      date: formatLocal_(first.ms, 'yyyy-MM-dd'),
      start_time: formatLocal_(first.ms, 'HH:mm'),
      sets: ls.length,
      split: first.path ? first.path.split(' > ')[0] : first.exercise_name,
    });
  });

  var startCol = t.col.start_utc;
  var all = keep.concat(fresh).map(function (v) { return v.slice(0, t.width); });
  all.sort(function (a, b) {
    var x = Date.parse(str_(a[startCol]));
    var y = Date.parse(str_(b[startCol]));
    return (isNaN(x) ? 0 : x) - (isNaN(y) ? 0 : y);
  });
  rewriteRows_(t, all);
}

function apiBootstrap_() {
  var settings = readSettings_();
  var tree = readTree_();
  var t = openTable_('Logs');
  var logs = readAll_(t).map(parseLog_).filter(function (l) {
    return usable_(l) && !l.deleted && l.session_id;
  });
  logs.sort(function (a, b) { return a.ms - b.ms; });

  var now = nowMs();
  var current = null;
  if (logs.length) {
    var newest = logs[logs.length - 1];
    var sLogs = logs.filter(function (l) { return l.session_id === newest.session_id; });
    var start = sLogs[0].ms;
    if (now - start < settings.session_window_hours * HOUR_MS) {
      current = {
        id: newest.session_id,
        start: sLogs[0].logged_at_utc,
        sets: sLogs.length,
        logs: sLogs.map(publicLog_),
      };
    }
  }

  // Sets of the most recent session (other than the open one) per exercise: "Last time" and pre-fill.
  var lastByExercise = {};
  for (var i = logs.length - 1; i >= 0; i--) {
    var l = logs[i];
    if (current && l.session_id === current.id) continue;
    var e = lastByExercise[l.exercise_id];
    if (!e) e = lastByExercise[l.exercise_id] = { session_id: l.session_id, date: l.date, sets: [] };
    if (e.session_id === l.session_id) {
      e.sets.unshift({ log_id: l.log_id, weight_kg: l.weight_kg, reps: l.reps, set_no: l.set_no, logged_at_utc: l.logged_at_utc });
    }
  }

  return {
    tree: tree.nodes.map(publicNode_),
    treeVersion: settings.tree_version,
    settings: settings,
    currentSession: current,
    lastByExercise: lastByExercise,
    serverTime: new Date(now).toISOString(),
    // 2: editLog can move a set to another exercise (exercise_id).
    apiVersion: 2,
  };
}
