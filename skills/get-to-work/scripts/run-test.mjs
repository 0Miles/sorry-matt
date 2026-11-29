#!/usr/bin/env node
// run-test: one test command of get-to-work's pipeline under its own time limit (#242). The implementation, fix and
// review agents run every targeted test command through it, as their spawn file writes it out (brief.mjs): the limit
// is the ledger's `budget: timeout-test <minutes>` (ASKING.md section 7, field 9), so no agent has to remember a
// `timeout` of its own. A test past its limit is killed with its whole process tree, written into the ticket's status
// record as "test timeout, skipped", and the agent goes on with the rest: a timeout is neither red nor an agent timeout.
// A test that ends — an assertion failure included — keeps its own exit code: only a timeout is skipped. Every run,
// whatever its result, is one line of the ticket's test record, with its start and end; the start (before the test
// runs) and the end also go into the worktree's test-run log (deadline.mjs `startTestRun` / `endTestRun`), from which
// #241 takes test time off the stage time limits, a test still running included. This header is the single source of truth for that record and the status-record line.
// No dependencies: runs on a bare Node 20+ with git (and gh, for a GitHub status record).
//
// Usage
//   node run-test.mjs run --worktree <dir> --record <test record> [--limit <minutes>] [--log <file>]
//                         [--status github:<owner>/<repo>#<n> | local:<ticket file>] [--shell <shell>] -- <command…>
//   node run-test.mjs summary --record <test record>
//
// run
//   <command…>  everything after `--`, run in --worktree through the shell (`commandLine`, #242 F4): the test command
//               as its words (`-- node --test --test-name-pattern="a b" scripts/x.test.mjs`) — the agent's own shell
//               has split and unquoted them, so each word is quoted for the shell that runs it (cmd.exe on Windows,
//               POSIX sh elsewhere; or the --shell given: a POSIX shell, cmd or PowerShell) and reaches the test as
//               one argument, spaces and quotes included — or one word that is the whole command line, run as it is
//               (`-- "npm test && npm run lint"`). The record's `command` is the line that ran.
//   --worktree  where the command runs; its `git rev-parse HEAD` is the SHA the run is recorded at (null when it has
//               none).
//   --record    the ticket's test record, a JSON-lines file, one line appended per run (its directory is made):
//                 { "command", "cwd", "result": "pass" | "fail" | "timeout", "exit": <code> | null,
//                   "signal": <name> | null, "limit": <minutes>, "start": "<UTC>", "end": "<UTC>",
//                   "elapsed": <seconds, one decimal>, "log": "<path>", "sha": "<sha>" | null }
//               tick writes it at `<run dir>/tick/tests/<ticket key>.jsonl`; a bundle has one, the lead's.
//   --limit     the time limit, a positive whole number of minutes; default 10 (ASKING.md's `budget: timeout-test`
//               default).
//   --log       where the command's stdout and stderr go, overwritten; default `<record without .jsonl>-<n>.log`
//               beside the record, n the run's number in it. The log is headed `$ <command>` and ends with
//               `exit <code>` or `timeout limit`. Read failing lines from it, never the whole of it.
//   --status    the ticket's status record (agents/implementer.md section 4), where a timeout is written:
//                 github:<owner>/<repo>#<n>  the issue's comment whose first line is `<!-- sorry-matt:status -->`
//                                            (`gh api`; made with that first line when the issue has none)
//                 local:<ticket file>        the ticket file's `## sorry-matt status` section (added at the end of
//                                            the file when it has none)
//               Without it nothing is written there.
//   --shell     the shell the command runs in, passed to Node's spawn as `shell`; default the platform's.
//   The limit kills the command's whole process tree — on Windows `taskkill /PID <pid> /T /F`, elsewhere its process
//   group — through the watcher below (`watched`, a child `node` process, so this script stays synchronous;
//   verify.mjs runs its checks through it too). On a timeout the status record gets one line inside its
//   test-timeouts block (made at the end of the record when missing; other text is kept as it is):
//     <!-- sorry-matt:test-timeouts -->
//     ### Test timeouts, skipped
//
//     - test timeout, skipped: `<command>` — limit <n> min, ran <s> s, log <path>, sha <sha>, at <UTC>
//     <!-- /sorry-matt:test-timeouts -->
//   Whoever rewrites the status record keeps that block as it is.
//   Output (stdout, JSON, format "sorry-matt/run-test@1"; fields are only ever added, never renamed):
//     { "format", ...the record line's fields, "record": "<path>",
//       "status": null                                 // no timeout, or no --status
//               | { "written": true, "where": "<ticket file>" | "<owner>/<repo>#<n> comment <id>" }
//               | { "written": false, "error": "<why>", "line": "<the line to write by hand>" } }
//   Exit codes: 0 pass; the command's own exit code when it fails (1 when it ended on a signal); 124 timeout (the
//   status record could not be written changes nothing: the skip stands and `status` says so); 1 the log, the record
//   or the watcher could not be written or started; 2 bad arguments. On 1 and 2 nothing is written to stdout. The JSON
//   `result` is what counts: a test may exit 124 or 2 of its own.
//
// summary
//   Reads the test record (none is no runs) and prints
//     { "format", "record", "runs": <n>, "sha": "<the SHA of the latest run>" | null,
//       "untested": [{ "command", "limit", "elapsed", "log", "sha", "at" }],   // commands whose latest run timed out,
//                                                                            // in the order of those runs
//       "noResult": true | false }    // every run at that SHA timed out: no verification result, never green
//   Exit codes: 0; 5 noResult; 1 the record could not be read; 2 bad arguments.
//   brief.mjs, integrate.mjs and tick.mjs read the same through `summarize`: the review's spawn file, the minimal
//   reviewer's brief, the PR body (integrate.mjs pr-open --untested) and the wrap-up list the untested commands as
//   "unverified (test timeout)", and an implementation or fix round recorded green while noResult is true is refused.
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError, failure, gh, parseJson, run, runIfEntry } from './cli.mjs';
import { startTestRun, endTestRun } from './deadline.mjs';

export const FORMAT = 'sorry-matt/run-test@1';
export const TIMEOUT_EXIT = 124;
export const NO_RESULT = 5;
export const LIMIT_DEFAULT = 10; // minutes: ASKING.md section 7's `budget: timeout-test` default
const STATUS_MARK = '<!-- sorry-matt:status -->';
const LOCAL_HEADING = '## sorry-matt status';
const START = '<!-- sorry-matt:test-timeouts -->';
const END = '<!-- /sorry-matt:test-timeouts -->';
const SPEC = { worktree: 'one', record: 'one', limit: 'one', log: 'one', status: 'one', shell: 'one' };

const formatTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** `s` as one markdown code span, whatever backticks it holds. */
function codeSpan(s) {
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  const pad = s.startsWith('`') || s.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${s}${pad}${fence}`;
}

/** The status-record line of a timed-out run. */
export const statusLine = (r) => `- test timeout, skipped: ${codeSpan(r.command)} — limit ${r.limit} min, ran ${r.elapsed} s, log ${r.log}, sha ${r.sha ?? 'unknown'}, at ${r.end}`;

/**
 * The status record `text` with `line` added to its test-timeouts block. With no block, one is made: at the end of the
 * `heading` section (up to the next `#`/`##` heading; the section is added at the end when missing), or at the end of
 * the text when there is no heading (a GitHub comment). Everything else is kept as it is.
 */
export function addTimeout(text, line, { heading = null } = {}) {
  const s = text.indexOf(START);
  const e = s < 0 ? -1 : text.indexOf(END, s);
  if (e > s) return `${text.slice(0, e).replace(/\n*$/, '\n')}${line}\n${text.slice(e)}`;
  const block = `${START}\n### Test timeouts, skipped\n\n${line}\n${END}`;
  if (!heading) return `${text.replace(/\s+$/, '')}\n\n${block}\n`;
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.trimEnd() === heading);
  if (at < 0) return `${text.replace(/\s+$/, '')}\n\n${heading}\n\n${block}\n`;
  const next = lines.findIndex((l, i) => i > at && /^#{1,2}\s/.test(l));
  const section = (next < 0 ? lines.slice(0) : lines.slice(0, next)).join('\n').replace(/\s+$/, '');
  return `${section}\n\n${block}\n${next < 0 ? '' : `\n${lines.slice(next).join('\n')}`}`;
}

/** The runs of a test record's text, oldest first; `name` names it in the error a line that is not JSON throws. */
export function parseRecords(text, name = 'the test record') {
  return String(text)
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l);
      } catch {
        throw new Error(`${name}: line ${i + 1} is not JSON`);
      }
    });
}

/** The runs of a test record, oldest first; a missing file has none. */
export const readRecords = (path) => (existsSync(path) ? parseRecords(readFileSync(path, 'utf8'), path) : []);

/** What a test record says: the untested commands (their latest run timed out), and whether the latest SHA has no result. */
export function summarize(records) {
  if (!records.length) return { runs: 0, sha: null, untested: [], noResult: false };
  const sha = records.at(-1).sha ?? null;
  const latest = new Map();
  for (const r of records) {
    latest.delete(r.command);
    latest.set(r.command, r);
  }
  const untested = [...latest.values()].filter((r) => r.result === 'timeout').map((r) => ({ command: r.command, limit: r.limit, elapsed: r.elapsed, log: r.log, sha: r.sha ?? null, at: r.end }));
  const atSha = records.filter((r) => (r.sha ?? null) === sha);
  return { runs: records.length, sha, untested, noResult: atSha.every((r) => r.result === 'timeout') };
}

// The watcher of one command (a test here, a check of verify.mjs). It runs in a child `node -e`, never in this
// module: its source is sent as text, so it is CommonJS and uses nothing from outside itself. fd 3 is the log. It
// starts the command with the log as stdout and stderr, kills its process tree when it outlives `limitMs` or the log
// stops growing for `idleMs`, and prints one JSON line: { status, signal } | { timeout: 'limit' | 'idle' } | { error }.
function watch({ command, cwd, shell, limitMs, idleMs }) {
  const { spawn, spawnSync } = require('node:child_process');
  const { fstatSync } = require('node:fs');
  const win = process.platform === 'win32';
  let ended = false;
  const done = (body) => {
    if (ended) return;
    ended = true;
    process.stdout.write(`${JSON.stringify(body)}\n`, () => process.exit(0));
  };
  let timeout = null;
  // detached on POSIX: the check leads its own process group, so one kill reaches every process it started
  const child = spawn(command, { cwd, shell, stdio: ['ignore', 3, 3], windowsHide: true, detached: !win });
  const kill = (kind) => {
    if (timeout || child.pid === undefined) return;
    timeout = kind;
    if (win) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    }
    try {
      child.kill('SIGKILL');
    } catch {}
  };
  let size = fstatSync(3).size;
  let grew = Date.now();
  setTimeout(() => kill('limit'), limitMs);
  setInterval(() => {
    const now = fstatSync(3).size;
    if (now !== size) {
      size = now;
      grew = Date.now();
    } else if (Date.now() - grew >= idleMs) kill('idle');
  }, Math.max(10, Math.min(1000, Math.floor(idleMs / 10))));
  child.on('error', (e) => done({ error: e.message }));
  child.on('exit', (status, signal) => done(timeout ? { timeout } : { status, signal }));
}

/**
 * Run one command under the watcher, its stdout and stderr going to the open log `fd`; synchronous. Returns
 * { status, signal } or { timeout: 'limit' | 'idle' }; throws when it could not be watched or started. verify.mjs
 * runs each check of a local verification through it too.
 */
export function watched({ command, cwd, shell, limitMs, idleMs }, fd) {
  const opts = { command, cwd, shell: shell ?? true, limitMs, idleMs };
  // the log is the watcher's fd 3, one file description with this fd: their writes share one offset
  const w = spawnSync(process.execPath, ['-e', `(${watch.toString()})(${JSON.stringify(opts)})`], {
    stdio: ['ignore', 'pipe', 'pipe', fd],
    encoding: 'utf8',
    windowsHide: true,
  });
  if (w.error) throw new Error(`could not watch ${JSON.stringify(command)} (${w.error.message})`);
  let r;
  try {
    r = JSON.parse(w.stdout.trim().split('\n').at(-1));
  } catch {
    throw new Error(`the watcher of ${JSON.stringify(command)} gave no result (exit ${w.status ?? w.signal}): ${w.stderr.trim()}`);
  }
  if (r.error) throw new Error(`could not run ${JSON.stringify(command)} (${r.error})`);
  return r;
}

const SELF = fileURLToPath(import.meta.url);

/**
 * The runner command a spawn file writes out (brief.mjs): this script's `run` with every flag filled, the agent's test
 * command to go in place of `<test command>`. `status` is the --status spec, or null for none.
 */
export const runnerCommand = ({ worktree, limit, record, status }) =>
  `node "${SELF}" run --worktree ${worktree ? `"${worktree}"` : '<the worktree the test runs in>'} --limit ${limit} --record "${record}"${status ? ` --status "${status}"` : ''} -- <test command>`;

/** The --status spec of a ticket: github:<owner>/<repo>#<n>, or local:<ticket file>. */
export const statusSpec = (tracker, { repo, id, file }) => (tracker === 'github' ? `github:${repo}#${String(id).replace(/^#/, '')}` : `local:${file}`);

/** The "unverified (test timeout)" list of a summary, one markdown item per command; [] when none. */
export const untestedLines = (untested) => untested.map((u) => `- ${codeSpan(u.command)} — limit ${u.limit} min, ran ${u.elapsed} s, sha ${u.sha ?? 'unknown'}, log ${u.log}`);

/** The status record spec: { tracker: 'github', repo, n } or { tracker: 'local', file }. */
function parseStatus(spec) {
  const gh = /^github:([^/\s]+\/[^/\s#]+)#(\d+)$/.exec(spec);
  if (gh) return { tracker: 'github', repo: gh[1], n: gh[2] };
  if (spec.startsWith('local:') && spec.length > 6) return { tracker: 'local', file: resolve(spec.slice(6)) };
  throw new UsageError(`--status: expected github:<owner>/<repo>#<n> or local:<ticket file>, got ${JSON.stringify(spec)}`);
}

/** Write `line` into the status record; returns where. */
function writeStatus(status, line, deps) {
  if (status.tracker === 'local') {
    const text = readFileSync(status.file, 'utf8');
    writeFileSync(status.file, addTimeout(text, line, { heading: LOCAL_HEADING }));
    return status.file;
  }
  const comments = String(deps.gh(['api', '--paginate', `repos/${status.repo}/issues/${status.n}/comments`, '--jq', '.[] | {id, body}']))
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => parseJson(l));
  const found = comments.find((c) => String(c.body ?? '').replace(/^﻿/, '').startsWith(STATUS_MARK));
  const dir = mkdtempSync(join(tmpdir(), 'sorry-matt-run-test-'));
  try {
    const input = join(dir, 'body.json');
    writeFileSync(input, JSON.stringify({ body: addTimeout(found ? String(found.body) : `${STATUS_MARK}\n`, line) }));
    if (found) {
      deps.gh(['api', '--method', 'PATCH', `repos/${status.repo}/issues/comments/${found.id}`, '--input', input]);
      return `${status.repo}#${status.n} comment ${found.id}`;
    }
    const made = deps.gh(['api', '--method', 'POST', `repos/${status.repo}/issues/${status.n}/comments`, '--input', input]);
    let id = 'new';
    try {
      id = parseJson(made).id ?? id;
    } catch {}
    return `${status.repo}#${status.n} comment ${id}`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const flags = {};
  const dash = argv.indexOf('--');
  const head = dash < 0 ? argv : argv.slice(0, dash);
  for (let i = 0; i < head.length; i += 1) {
    const a = head[i];
    if (!a.startsWith('--')) throw new UsageError(`unexpected ${JSON.stringify(a)} (the command goes after --)`);
    const name = a.slice(2);
    if (!(name in SPEC)) throw new UsageError(`unknown flag ${a}`);
    if (name in flags) throw new UsageError(`${a} is given twice`);
    if (i + 1 >= head.length) throw new UsageError(`${a} needs a value`);
    flags[name] = head[(i += 1)];
  }
  return { flags, words: dash < 0 ? null : argv.slice(dash + 1) };
}

/** The quoting the shell `shell` (spawn's value: a name, or the platform's default) reads: posix, cmd or powershell. */
function quoting(shell) {
  if (typeof shell !== 'string') return process.platform === 'win32' ? 'cmd' : 'posix';
  const name = shell.replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.exe$/, '');
  return name === 'cmd' ? 'cmd' : name === 'powershell' || name === 'pwsh' ? 'powershell' : 'posix';
}

/** `word` as one argument for that shell: as it is when nothing in it is special, else quoted. */
function quoteWord(word, style) {
  if (word !== '' && /^[A-Za-z0-9_\-+=.,/:@]+$/.test(word)) return word;
  if (style === 'posix') return `'${word.replace(/'/g, `'\\''`)}'`;
  if (style === 'powershell') return `'${word.replace(/'/g, "''")}'`;
  if (word !== '' && /^[A-Za-z0-9_\-+=.,/:@\\]+$/.test(word)) return word; // a Windows path
  // cmd.exe hands the line to the program, which splits it by the Windows C runtime's rules: a quote is \", and the
  // backslashes before a quote (or the closing one) are doubled
  let out = '"';
  let slashes = 0;
  for (const ch of word) {
    if (ch === '\\') slashes += 1;
    else {
      out += ch === '"' ? `${'\\'.repeat(slashes * 2 + 1)}"` : `${'\\'.repeat(slashes)}${ch}`;
      slashes = 0;
    }
  }
  return `${out}${'\\'.repeat(slashes * 2)}"`;
}

/**
 * #242 F4: the command line of the words after `--`. One word is a whole command line, run by the shell as it is;
 * several are what the agent's own shell already split and unquoted, so each is quoted for the shell that runs them
 * and reaches the test as one argument, spaces and quotes included.
 */
export function commandLine(words, shell) {
  if (words.length === 1) return words[0].trim();
  const style = quoting(shell);
  return words.map((w) => quoteWord(w, style)).join(' ');
}

const json = (code, body) => ({ code, out: `${JSON.stringify({ format: FORMAT, ...body }, null, 2)}\n`, err: '' });

function runOne(flags, command, deps) {
  if (!command) throw new UsageError('run needs the test command after --');
  if (flags.worktree === undefined) throw new UsageError('--worktree <dir> is required');
  if (flags.record === undefined) throw new UsageError('--record <test record> is required');
  if (flags.limit !== undefined && !/^[1-9]\d*$/.test(flags.limit)) throw new UsageError(`--limit: expected a positive whole number of minutes, got ${JSON.stringify(flags.limit)}`);
  const status = flags.status === undefined ? null : parseStatus(flags.status);
  const limit = Number(flags.limit ?? LIMIT_DEFAULT);
  const limitMs = limit * (deps.minuteMs ?? 60_000);
  const cwd = resolve(flags.worktree);
  const record = resolve(flags.record);
  const log = resolve(flags.log ?? `${record.replace(/\.jsonl$/, '')}-${readRecords(record).length + 1}.log`);

  mkdirSync(dirname(log), { recursive: true });
  const fd = openSync(log, 'w');
  const start = deps.clock();
  // #241: the start and end go into the worktree's test-run log too, which deadline.mjs reads to take the test time
  // off the agent's stage time limit; a --worktree that is no git worktree has none, and the test runs all the same
  let testRun = null;
  try {
    testRun = startTestRun(cwd, { command, limit, now: start });
  } catch {}
  let r;
  try {
    writeSync(fd, `$ ${command}\n`);
    // only the limit bounds a test: the idle bound is set past it
    r = watched({ command, cwd, shell: flags.shell, limitMs, idleMs: limitMs + 60_000 }, fd);
    writeSync(fd, r.timeout ? 'timeout limit\n' : `exit ${r.status ?? r.signal}\n`);
  } finally {
    closeSync(fd);
  }
  const end = deps.clock();
  if (testRun !== null) {
    try {
      endTestRun(cwd, testRun, { exit: r.timeout ? null : (r.status ?? null), timedOut: r.timeout, now: end });
    } catch {}
  }
  let sha = null;
  try {
    sha = run('git', ['rev-parse', 'HEAD'], cwd).trim() || null;
  } catch {}
  const result = r.timeout ? 'timeout' : r.status === 0 ? 'pass' : 'fail';
  const line = {
    command,
    cwd,
    result,
    exit: r.timeout ? null : r.status ?? null,
    signal: r.timeout ? null : r.signal ?? null,
    limit,
    start: formatTime(start),
    end: formatTime(end),
    elapsed: Math.round((end - start) / 100) / 10,
    log,
    sha,
  };
  mkdirSync(dirname(record), { recursive: true });
  appendFileSync(record, `${JSON.stringify(line)}\n`);

  let written = null;
  if (result === 'timeout' && status) {
    const text = statusLine(line);
    try {
      written = { written: true, where: writeStatus(status, text, deps) };
    } catch (e) {
      written = { written: false, error: String((e.stderr && String(e.stderr).trim()) || e.message), line: text };
    }
  }
  const code = result === 'pass' ? 0 : result === 'timeout' ? TIMEOUT_EXIT : r.status || 1;
  return json(code, { ...line, record, status: written });
}

export function defaultDeps() {
  // minuteMs is the limit's unit: tests shorten it, the CLI never does
  return { clock: () => Date.now(), minuteMs: 60_000, gh: (args) => gh(args) };
}

// Returns { code, out, err } instead of touching the process, so tests can drive it.
export function main(argv, deps = defaultDeps()) {
  try {
    const [kind, ...rest] = argv;
    if (kind === 'run') {
      const { flags, words } = parseArgs(rest);
      return runOne(flags, words === null ? null : commandLine(words, flags.shell), deps);
    }
    if (kind === 'summary') {
      const { flags, words } = parseArgs(rest);
      if (words !== null || Object.keys(flags).some((f) => f !== 'record')) throw new UsageError('summary takes --record <test record> alone');
      if (flags.record === undefined) throw new UsageError('summary needs --record <test record>');
      const record = resolve(flags.record);
      const s = summarize(readRecords(record));
      return json(s.noResult ? NO_RESULT : 0, { record, ...s });
    }
    throw new UsageError('expected run or summary');
  } catch (e) {
    return failure('run-test', e);
  }
}

runIfEntry(import.meta.url, main);
