/**
 * Tree: the button hierarchy, one row per button. node_id is stable and never
 * reused; buttons are archived, never deleted, so old logs keep pointing at a
 * real exercise. The tab can be edited by hand; the app picks it up on next load.
 */

function parseNode_(r) {
  return {
    node_id: str_(r.node_id),
    parent_id: str_(r.parent_id),
    label: str_(r.label),
    kind: str_(r.kind).toLowerCase() === 'category' ? 'category' : 'exercise',
    sort: num_(r.sort, 0),
    archived: bool_(r.archived),
    _row: r._row,
    _vals: r._vals,
  };
}

function publicNode_(n) {
  return { node_id: n.node_id, parent_id: n.parent_id, label: n.label, kind: n.kind, sort: n.sort, archived: n.archived };
}

function readTree_() {
  var t = openTable_('Tree');
  var nodes = readAll_(t).map(parseNode_).filter(function (n) { return !!n.node_id; });
  return { table: t, nodes: nodes };
}

var NODE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function cleanNode_(n, i) {
  var where = 'nodes[' + i + ']';
  if (!n || typeof n !== 'object') throw apiError_('invalid', where + ' must be an object.');
  var id = typeof n.node_id === 'string' ? n.node_id.trim() : '';
  if (!NODE_ID_RE.test(id)) throw apiError_('invalid', where + ': node_id must be 1–64 letters, digits, - or _.');
  var label = typeof n.label === 'string' ? n.label.trim().replace(/\s+/g, ' ') : '';
  if (label.length < 1 || label.length > 40) throw apiError_('invalid', 'Label "' + label + '" must be 1–40 characters.');
  if (n.kind !== 'category' && n.kind !== 'exercise') throw apiError_('invalid', where + ': kind must be category or exercise.');
  var sort = Number(n.sort);
  if (!isFinite(sort)) throw apiError_('invalid', where + ': sort must be a number.');
  return {
    node_id: id,
    parent_id: typeof n.parent_id === 'string' ? n.parent_id.trim() : '',
    label: label,
    kind: n.kind,
    sort: sort,
    archived: n.archived === true,
  };
}

/** Throws `invalid` if the merged tree breaks a rule. */
function validateTree_(nodes, previous, loggedExercises) {
  var byId = {};
  nodes.forEach(function (n) { byId[n.node_id] = n; });

  // Kind changes first: their messages are the most specific.
  nodes.forEach(function (n) {
    var old = previous[n.node_id];
    if (!old || old.kind === n.kind) return;
    if (n.kind === 'exercise') {
      var hasChild = nodes.some(function (c) { return c.parent_id === n.node_id; });
      if (hasChild) throw apiError_('invalid', '"' + n.label + '" still has buttons inside, so it cannot become an exercise.');
    } else if (loggedExercises[n.node_id]) {
      throw apiError_('invalid', '"' + n.label + '" already has logged sets, so it cannot become a category. Add a child instead.');
    }
  });

  nodes.forEach(function (n) {
    if (!n.parent_id) return;
    var p = byId[n.parent_id];
    if (!p) throw apiError_('invalid', '"' + n.label + '" points at a parent that does not exist (' + n.parent_id + ').');
    if (p.kind !== 'category') throw apiError_('invalid', '"' + n.label + '" is inside "' + p.label + '", which is an exercise.');
  });

  nodes.forEach(function (n) {
    var seen = {};
    var cur = n;
    while (cur && cur.parent_id) {
      if (seen[cur.node_id]) throw apiError_('invalid', 'The tree has a cycle around "' + n.label + '".');
      seen[cur.node_id] = true;
      cur = byId[cur.parent_id];
    }
  });

  var siblings = {};
  nodes.forEach(function (n) {
    if (n.archived) return;
    var key = n.parent_id + '\u0000' + n.label.toLowerCase();
    if (siblings[key]) throw apiError_('invalid', 'Two buttons at the same level are both called "' + n.label + '".');
    siblings[key] = true;
  });
}

/**
 * Body: { baseVersion, nodes: [...] }. Nodes in the request replace the stored
 * ones with the same node_id; new ids are appended; nodes left out are kept as
 * they are (rows are never deleted).
 */
function apiSaveTree_(req) {
  var settings = readSettings_();
  if (Number(req.baseVersion) !== settings.tree_version) {
    throw apiError_('conflict', 'The buttons were changed somewhere else (version ' + settings.tree_version + '). Reload and try again.');
  }
  if (!Array.isArray(req.nodes) || !req.nodes.length) throw apiError_('invalid', 'nodes must be a non-empty array.');

  var tree = readTree_();
  var previous = {};
  tree.nodes.forEach(function (n) { previous[n.node_id] = n; });

  var incoming = {};
  req.nodes.forEach(function (raw, i) {
    var n = cleanNode_(raw, i);
    if (incoming[n.node_id]) throw apiError_('invalid', 'node_id ' + n.node_id + ' appears twice.');
    incoming[n.node_id] = n;
  });

  var merged = tree.nodes.map(function (n) { return incoming[n.node_id] || publicNode_(n); });
  Object.keys(incoming).forEach(function (id) { if (!previous[id]) merged.push(incoming[id]); });

  var logged = {};
  var lt = openTable_('Logs');
  readColumn_(lt, 'exercise_id').forEach(function (v) { logged[str_(v)] = true; });

  validateTree_(merged, previous, logged);

  var t = tree.table;
  var appends = [];
  merged.forEach(function (n) {
    var old = previous[n.node_id];
    var obj = publicNode_(n);
    if (!old) {
      appends.push(toRowValues_(t, obj));
    } else if (old.label !== n.label || old.parent_id !== n.parent_id || old.kind !== n.kind ||
      old.sort !== n.sort || old.archived !== n.archived) {
      writeRow_(t, old._row, toRowValues_(t, obj, old._vals));
    }
  });
  appendRows_(t, appends);

  var version = settings.tree_version + 1;
  writeSettings_({ tree_version: version });
  return { treeVersion: version, tree: merged.map(publicNode_) };
}
