// Local stand-in for the deployed Apps Script web app: runs the real backend/*.gs
// against an in-memory Sheet (tests/gas/fake-gas.mjs) and serves it over HTTP.
//
//   npm run mock -- [--port 8787] [--latency 1200] [--fresh] [--seed]
//
// URL for the app's Settings: http://localhost:8787/exec   token: dev-token
// State is saved to .mock-sheet.json between runs unless --fresh is given.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBackend, FakeSpreadsheet } from '../tests/gas/fake-gas.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

const PORT = Number(opt('port', 8787));
const LATENCY = Number(opt('latency', 0));
const TOKEN = opt('token', 'dev-token');
const STATE = resolve(root, '.mock-sheet.json');
const persist = !flag('fresh');

const spreadsheet = persist && existsSync(STATE) ? FakeSpreadsheet.fromJSON(JSON.parse(readFileSync(STATE, 'utf8'))) : undefined;
const backend = createBackend({ token: TOKEN, spreadsheet });
backend.setup();

if (flag('seed')) {
  // A previous Push session two days ago, so "Last time" has something to show.
  const start = Date.now() - 2 * 24 * 3600_000;
  const sets = [
    ['ex_incline_db_press', 30, 10], ['ex_incline_db_press', 30, 9], ['ex_incline_db_press', 27.5, 10],
    ['ex_bb_bench_press', 70, 8], ['ex_bb_bench_press', 70, 7], ['ex_dips', 0, 12],
  ];
  const logs = sets.map(([exercise_id, weight_kg, reps], i) => ({
    log_id: `seed-${start}-${i}`, logged_at_utc: new Date(start + i * 4 * 60_000).toISOString(), exercise_id, weight_kg, reps,
  }));
  const r = backend.post({ action: 'logBatch', token: TOKEN, logs });
  console.log(`seeded ${r.results.filter((x) => x.ok && !x.duplicate).length} sets`);
}

const save = () => {
  if (persist) writeFileSync(STATE, JSON.stringify(backend.ss.toJSON()));
};

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
  if (req.method === 'OPTIONS') {
    // Apps Script cannot answer preflights; fail loudly so the app never relies on one.
    res.writeHead(405, cors).end('Apps Script does not answer CORS preflight. Send POST as text/plain.');
    return;
  }
  if (url.pathname !== '/exec') {
    res.writeHead(404, cors).end('Use /exec');
    return;
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    setTimeout(() => {
      let out;
      if (req.method === 'GET') {
        // Like Apps Script's e.parameter: a repeated parameter keeps its FIRST value.
        const params = {};
        for (const [k, v] of url.searchParams) if (!(k in params)) params[k] = v;
        out = backend.get(params);
      } else {
        out = backend.post(body);
        save();
      }
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(out));
    }, LATENCY);
  });
});

server.listen(PORT, () => {
  console.log(`mock Apps Script API on http://localhost:${PORT}/exec  token: ${TOKEN}${LATENCY ? `  latency ${LATENCY} ms` : ''}`);
});
