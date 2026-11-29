// node --test scripts/run-test.test.mjs
// Drives get-to-work's run-test.mjs (#242) through main() with the minute shortened (deps.minuteMs), in a temp git
// repo, and once as a process. Each test command is a `node -e` one-liner: one that passes, one whose assertion fails,
// one that never ends. The expected status-record lines and summaries are written out by hand here; GitHub is a fake
// `gh api` over one issue's comments.
import './git-env.mjs'; // first: the git processes below skip automatic maintenance
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main, defaultDeps, summarize, addTimeout, statusLine, readRecords, NO_RESULT } from '../src/skills/get-to-work/scripts/run-test.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'src/skills/get-to-work/scripts/run-test.mjs');
const fwd = (p) => p.replace(/\\/g, '/');

const PASS = `node -e "console.log('ok 1 - adds')"`;
const FAIL = `node -e "require('assert').strictEqual(1, 2)"`;
const HANG = `node -e "setInterval(()=>{},1e9)"`;

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sorry-matt-run-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const wt = join(dir, 'wt');
  mkdirSync(wt);
  const git = (...args) => execFileSync('git', args, { cwd: wt, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  writeFileSync(join(wt, 'ticket.md'), '# A ticket\n\nbody\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  const record = join(dir, 'tests', '7.jsonl');
  return { dir, wt, git, record, sha: git('rev-parse', 'HEAD') };
}

// minuteMs 3000: `--limit 1` is 3 s, wide enough that a node start-up in a loaded parallel run is never cut
const deps = (more = {}) => ({ ...defaultDeps(), minuteMs: 3000, ...more });
const runTest = (r, command, { limit = '1', status = null, log = null, d = deps() } = {}) => {
  const res = main(['run', '--worktree', r.wt, '--limit', limit, '--record', r.record, ...(status ? ['--status', status] : []), ...(log ? ['--log', log] : []), '--', command], d);
  return { ...res, json: res.out ? JSON.parse(res.out) : null };
};

test('a passing test: result pass, exit 0, one record with its start and end, nothing in the status record', (t) => {
  const r = setup(t);
  const log = join(r.dir, 'logs', 'pass.log');
  const res = runTest(r, PASS, { status: `local:${join(r.wt, 'ticket.md')}`, log });
  assert.equal(res.code, 0, res.err);
  assert.equal(res.json.format, 'sorry-matt/run-test@1');
  assert.deepEqual([res.json.result, res.json.exit, res.json.signal, res.json.command, res.json.limit, res.json.log, res.json.sha, res.json.status], ['pass', 0, null, PASS, 1, log, r.sha, null]);
  assert.match(readFileSync(log, 'utf8'), /ok 1 - adds/, 'the test output is in the log');
  const [rec] = readRecords(r.record);
  assert.deepEqual([rec.command, rec.result, rec.exit, rec.sha, rec.log], [PASS, 'pass', 0, r.sha, log]);
  assert.ok(Date.parse(rec.end) >= Date.parse(rec.start) && typeof rec.elapsed === 'number', 'start and end are recorded');
  assert.equal(readFileSync(join(r.wt, 'ticket.md'), 'utf8'), '# A ticket\n\nbody\n', 'the status record is untouched');
});

test('an assertion failure is red, not a timeout: its exit code, no status-record line, not untested', (t) => {
  const r = setup(t);
  const res = runTest(r, FAIL, { status: `local:${join(r.wt, 'ticket.md')}` });
  assert.equal(res.code, 1, 'the exit code of the test');
  assert.deepEqual([res.json.result, res.json.exit, res.json.status], ['fail', 1, null]);
  assert.match(readFileSync(res.json.log, 'utf8'), /AssertionError/);
  assert.doesNotMatch(readFileSync(join(r.wt, 'ticket.md'), 'utf8'), /test timeout/);
  const s = summarize(readRecords(r.record));
  assert.deepEqual([s.untested, s.noResult], [[], false], 'a red test has a result');
});

test('a test past its limit is killed with its process tree, recorded on the status record and skipped; the next one runs', (t) => {
  const r = setup(t);
  const pidFile = join(r.dir, 'pids');
  // the test (under the shell) starts a long-lived grandchild and writes "<its own pid> <the grandchild's pid>"
  const tree = `node -e "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e9)'],{stdio:'ignore'});require('fs').writeFileSync('${fwd(pidFile)}',process.pid+' '+c.pid);setInterval(()=>{},1e9)"`;
  const ticket = join(r.wt, 'ticket.md');
  const started = Date.now();
  const res = runTest(r, tree, { status: `local:${ticket}` });
  const pids = existsSync(pidFile) ? readFileSync(pidFile, 'utf8').trim().split(' ').map(Number) : [];
  const gone = (pid) => {
    try {
      process.kill(pid, 0);
      return false;
    } catch (e) {
      return e.code === 'ESRCH';
    }
  };
  try {
    assert.equal(res.code, 124, res.err);
    assert.ok(Date.now() - started < 20_000, 'killed at the limit, not left to run');
    assert.deepEqual([res.json.result, res.json.exit, res.json.limit, res.json.sha], ['timeout', null, 1, r.sha]);
    assert.ok(res.json.elapsed >= 3, `it ran its limit: ${res.json.elapsed} s`);
    assert.deepEqual(res.json.status, { written: true, where: ticket });
    assert.equal(pids.length, 2, 'the grandchild started before the limit');
    const until = Date.now() + 10_000;
    while (pids.some((p) => !gone(p)) && Date.now() < until) execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},100)']);
    assert.deepEqual(pids.filter((p) => !gone(p)), [], 'the test and its grandchild are gone');
  } finally {
    for (const pid of pids) if (!gone(pid)) process.kill(pid, 'SIGKILL');
  }
  // the status record: a section with the command, the limit, the time it ran, the log and the SHA
  const text = readFileSync(ticket, 'utf8');
  assert.ok(text.startsWith('# A ticket\n\nbody\n\n## sorry-matt status\n\n<!-- sorry-matt:test-timeouts -->\n### Test timeouts, skipped\n\n- test timeout, skipped: '), text);
  for (const part of [tree, 'limit 1 min', `ran ${res.json.elapsed} s`, `log ${res.json.log}`, `sha ${r.sha}`]) assert.ok(text.includes(part), `the line names ${part}`);
  assert.ok(text.endsWith('<!-- /sorry-matt:test-timeouts -->\n'));
  // the rest goes on: the next test runs and passes; only the timed-out one is untested
  assert.equal(runTest(r, PASS).code, 0);
  const s = summarize(readRecords(r.record));
  assert.deepEqual(s.untested.map((u) => [u.command, u.limit, u.sha]), [[tree, 1, r.sha]]);
  assert.equal(s.noResult, false, 'one test has a result');
});

test('every test at the latest SHA timed out: no verification result, never green', (t) => {
  const r = setup(t);
  assert.equal(runTest(r, PASS).code, 0, 'a pass at an earlier SHA');
  writeFileSync(join(r.wt, 'x.txt'), 'x\n');
  r.git('add', '.');
  r.git('commit', '-q', '-m', 'two');
  const one = `${HANG} one`;
  const two = `${HANG} two`;
  assert.equal(runTest(r, one).code, 124);
  assert.equal(runTest(r, two).code, 124);
  const s = summarize(readRecords(r.record));
  assert.equal(s.sha, r.git('rev-parse', 'HEAD'));
  assert.equal(s.noResult, true, 'both tests at the head timed out');
  assert.deepEqual(s.untested.map((u) => u.command), [one, two]);
  // the summary command says so, with its own exit code
  const out = main(['summary', '--record', r.record]);
  assert.equal(out.code, NO_RESULT);
  assert.deepEqual(JSON.parse(out.out).noResult, true);
  // a test that timed out and then passed at the head is verified again
  assert.equal(runTest(r, `node -e "0" one`).code, 0);
  const again = summarize(readRecords(r.record));
  assert.deepEqual([again.noResult, again.untested.map((u) => u.command)], [false, [one, two]]);
  assert.equal(main(['summary', '--record', r.record]).code, 0);
});

test('summarize: no records is no result to judge; the latest run of a command is the one that counts', () => {
  assert.deepEqual(summarize([]), { runs: 0, sha: null, untested: [], noResult: false });
  const at = (command, result, sha) => ({ command, result, sha, limit: 10, elapsed: 600, log: `/l/${command}`, start: '2026-11-29T00:00:00Z', end: '2026-11-29T00:10:00Z' });
  const s = summarize([at('a', 'timeout', 's1'), at('a', 'pass', 's1'), at('b', 'timeout', 's1'), at('c', 'fail', 's2')]);
  assert.deepEqual(s.untested.map((u) => u.command), ['b']);
  assert.deepEqual([s.sha, s.noResult, s.runs], ['s2', false, 4]);
  assert.equal(summarize([at('a', 'timeout', 's1')]).noResult, true);
});

test('addTimeout: a new section, a section without the block, a block that has lines already', () => {
  const line = '- test timeout, skipped: `x`';
  const block = (...ls) => `<!-- sorry-matt:test-timeouts -->\n### Test timeouts, skipped\n\n${ls.join('\n')}\n<!-- /sorry-matt:test-timeouts -->`;
  assert.equal(addTimeout('# T\n', line, { heading: '## sorry-matt status' }), `# T\n\n## sorry-matt status\n\n${block(line)}\n`);
  assert.equal(
    addTimeout('# T\n\n## sorry-matt status\n\nprogress: half\n\n## Notes\n\nn\n', line, { heading: '## sorry-matt status' }),
    `# T\n\n## sorry-matt status\n\nprogress: half\n\n${block(line)}\n\n## Notes\n\nn\n`,
    'the block goes at the end of the status section, before the next heading',
  );
  const has = `<!-- sorry-matt:status -->\nprogress: half\n\n${block('- test timeout, skipped: `a`')}\n\nmore\n`;
  assert.equal(addTimeout(has, line, {}), `<!-- sorry-matt:status -->\nprogress: half\n\n${block('- test timeout, skipped: `a`', line)}\n\nmore\n`);
  assert.equal(addTimeout('<!-- sorry-matt:status -->\nprogress\n', line, {}), `<!-- sorry-matt:status -->\nprogress\n\n${block(line)}\n`, 'GitHub: at the end of the comment');
  assert.equal(statusLine({ command: 'a `b`', limit: 10, elapsed: 600.2, log: '/l', sha: 'abc', end: '2026-11-29T00:10:00Z' }), '- test timeout, skipped: `` a `b` `` — limit 10 min, ran 600.2 s, log /l, sha abc, at 2026-11-29T00:10:00Z');
});

/** A fake `gh api` over one issue's comments: GET lists them, PATCH and POST change them. */
function fakeGh(comments, { fail = false } = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    if (fail) throw Object.assign(new Error('gh: network down'), { stderr: 'network down' });
    const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : 'GET';
    const input = args.includes('--input') ? JSON.parse(readFileSync(args[args.indexOf('--input') + 1], 'utf8')) : null;
    if (method === 'GET') return comments.map((c) => JSON.stringify(c)).join('\n');
    if (method === 'PATCH') {
      const id = Number(args.find((a) => a.includes('/issues/comments/')).split('/').at(-1));
      comments.find((c) => c.id === id).body = input.body;
      return '{}';
    }
    comments.push({ id: 99, body: input.body });
    return JSON.stringify({ id: 99 });
  };
  return { gh, calls, comments };
}

test('GitHub: the line goes into the status comment, which is made when there is none; a gh failure is reported, the skip stands', (t) => {
  const r = setup(t);
  const existing = fakeGh([{ id: 5, body: 'unrelated' }, { id: 6, body: '<!-- sorry-matt:status -->\nprogress: half' }]);
  const res = runTest(r, HANG, { status: 'github:acme/widgets#7', d: deps({ gh: existing.gh }) });
  assert.equal(res.code, 124);
  assert.deepEqual(res.json.status, { written: true, where: 'acme/widgets#7 comment 6' });
  assert.match(existing.comments[1].body, /^<!-- sorry-matt:status -->\nprogress: half\n\n<!-- sorry-matt:test-timeouts -->\n[\s\S]*- test timeout, skipped: /);
  assert.equal(existing.comments[0].body, 'unrelated');
  assert.ok(existing.calls[0].join(' ').includes('repos/acme/widgets/issues/7/comments'), 'it reads the issue comments');

  const none = fakeGh([]);
  const made = runTest(r, HANG, { status: 'github:acme/widgets#7', d: deps({ gh: none.gh }) });
  assert.deepEqual(made.json.status, { written: true, where: 'acme/widgets#7 comment 99' });
  assert.match(none.comments[0].body, /^<!-- sorry-matt:status -->\n\n<!-- sorry-matt:test-timeouts -->/);

  const down = fakeGh([], { fail: true });
  const failed = runTest(r, HANG, { status: 'github:acme/widgets#7', d: deps({ gh: down.gh }) });
  assert.equal(failed.code, 124, 'still a skip');
  assert.equal(failed.json.status.written, false);
  assert.match(failed.json.status.error, /network down/);
  assert.match(failed.json.status.line, /^- test timeout, skipped: /, 'the line to write by hand');
  assert.equal(summarize(readRecords(r.record)).untested.length, 1, 'the record has it either way');
});

test('bad arguments exit 2 and run nothing', (t) => {
  const r = setup(t);
  const base = ['--worktree', r.wt, '--record', r.record];
  for (const argv of [
    ['run', ...base, '--limit', '1'], // no command
    ['run', ...base, '--limit', '0', '--', PASS],
    ['run', ...base, '--limit', '1.5', '--', PASS],
    ['run', '--record', r.record, '--limit', '1', '--', PASS], // no worktree
    ['run', ...base, '--limit', '1', '--status', 'jira:7', '--', PASS],
    ['run', ...base, '--limit', '1', '--bogus', 'x', '--', PASS],
    ['summary'],
    ['nope'],
  ]) {
    const res = main(argv, deps());
    assert.equal(res.code, 2, `${argv.join(' ')}: ${res.err}`);
    assert.equal(res.out, '');
  }
  assert.equal(existsSync(r.record), false, 'nothing was recorded');
});

// #242 F4: the agent's own shell has already split and unquoted its test command; each word must reach the test as it is.
test('the words after -- reach the test as they are, spaces and quotes included; one word is a whole command line', (t) => {
  const r = setup(t);
  const out = join(r.dir, 'argv.json');
  const echo = join(r.dir, 'argv.js');
  writeFileSync(echo, `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)))\n`);
  const words = ['--test-name-pattern=a b', `it's`, 'say "hi"', 'x.mjs', 'plain'];
  const argvOf = (argv, more = []) => {
    const res = main(['run', '--worktree', r.wt, '--limit', '1', '--record', r.record, ...more, '--', ...argv], deps());
    assert.equal(res.code, 0, `${res.err}${res.out}`);
    return JSON.parse(readFileSync(out, 'utf8'));
  };
  // as the agent's shell hands them over: one argument each
  assert.deepEqual(argvOf(['node', echo, ...words]), words);
  // one argument is the whole command line, run by the shell as it is
  assert.deepEqual(argvOf([`node "${fwd(echo)}" one two`]), ['one', 'two']);
  // under a POSIX shell named with --shell the same words arrive the same
  const bash = spawnSync('bash', ['-c', 'exit 0']);
  if (bash.status === 0) assert.deepEqual(argvOf(['node', fwd(echo), ...words], ['--shell', 'bash']), words);
  // the record keeps the command line that ran, the words quoted
  const [rec] = readRecords(r.record);
  assert.ok(rec.command.includes('a b') && rec.command.startsWith('node '), rec.command);
});

test('--limit defaults to 10 minutes; as a process it prints the JSON and exits with the test', (t) => {
  const r = setup(t);
  const res = main(['run', '--worktree', r.wt, '--record', r.record, '--', PASS], deps({ minuteMs: 60_000 }));
  assert.equal(JSON.parse(res.out).limit, 10);
  const p = spawnSync(process.execPath, [script, 'run', '--worktree', r.wt, '--limit', '5', '--record', r.record, '--', FAIL], { encoding: 'utf8' });
  assert.equal(p.status, 1, p.stderr);
  assert.equal(JSON.parse(p.stdout).result, 'fail');
});

// #241: the worktree's test-run log, which deadline.mjs reads to take test time off the agent's time limit
test('#241: a run writes its start into the worktree test-run log before the test runs, and its end after', (t) => {
  const r = setup(t);
  const logPath = join(r.wt, '.git', 'sorry-matt-test-runs.jsonl');
  // the test itself prints the log as it stands while it runs: the start is there, the end not yet
  const PEEK = `node -e "process.stdout.write(require('fs').readFileSync('.git/sorry-matt-test-runs.jsonl','utf8'))"`;
  const res = runTest(r, PEEK, { limit: '2' });
  assert.equal(res.code, 0, res.err);
  const during = readFileSync(res.json.log, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  assert.deepEqual(during.map((e) => [e.format, e.event, e.limit, e.command]), [['sorry-matt/test-run@1', 'start', 2, PEEK]]);
  const after = readFileSync(logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(after.map((e) => [e.event, e.id]), [['start', during[0].id], ['end', during[0].id]]);
  assert.deepEqual([after[1].exit, after[1].timedOut], [0, false]);
  assert.equal(r.git('status', '--porcelain'), '', 'the log is outside the working tree');
  // a timeout ends its run too, marked timed out
  runTest(r, HANG);
  const last = readFileSync(logPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);
  assert.deepEqual([last.event, last.exit, last.timedOut], ['end', null, true]);
});

test('#241: a --worktree that is not a git worktree still runs the test, with no test-run log', (t) => {
  const r = setup(t);
  const plain = join(r.dir, 'plain');
  mkdirSync(plain);
  const res = main(['run', '--worktree', plain, '--limit', '1', '--record', r.record, '--', PASS], deps());
  assert.equal(res.code, 0, res.err);
  assert.equal(existsSync(join(plain, '.git')), false);
});
