// node --test scripts/tick-bundle.test.mjs
// Replays of get-to-work's wake-ups through tick.mjs: bundles, the sibling scope of a review, one observation ticket
// per line (#205), and that ticket as a follow-up ticket of the run under profile observations: follow-up (#244). The
// world they play in and the host's stand-in are in tick-world.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { world, distinct, stage, briefOf, write, numOf, REPO } from './tick-world.mjs';

const spawnsOf = (h, role) => distinct(h.log).filter((a) => a.kind === 'spawn' && a.spawn.description.startsWith(`${role} `));
const valuesOf = (a) => JSON.parse(readFileSync(briefOf(a).replace(/\.md$/, '.values.json'), 'utf8'));

test('#205: a bundle is one implementation, one review and one merge for both tickets', (t) => {
  const h = world(t);
  h.blockers['#2'] = ['#1']; // the member waits on the lead: inside the bundle, so it does not hold it up
  h.S('bundle', '#1', '#2');
  assert.equal(h.untilDone().then, 'done');
  const st = h.state();
  assert.deepEqual(Object.keys(st.tickets), ['#1']);
  assert.deepEqual(st.tickets['#1'].members, ['#2']);
  assert.equal(stage(h, '#1'), 'delivered');
  assert.equal(st.tickets['#1'].merges.length, 1);
  const implement = spawnsOf(h, 'implement');
  assert.deepEqual(implement.map((a) => a.spawn.description), ['implement #1 #2']);
  const reviews = spawnsOf(h, 'review');
  assert.deepEqual(reviews.map((a) => a.spawn.description), ['review #1 #2']);
  // the frontier is read for both tickets
  const fr = h.log.find((a) => a.step === 'frontier');
  assert.ok(fr.argv.includes('#1') && fr.argv.includes('#2'), fr.argv.join(' '));
  // each ticket's own snapshot, and the bundle's with each item naming its ticket
  const snap = JSON.parse(readFileSync(join(h.W, 'acceptance', '1.bundle.json'), 'utf8'));
  assert.deepEqual(snap.bundle, ['#1', '#2']);
  assert.deepEqual(snap.items.map((x) => [x.ticket, x.text]), [['#1', 'criterion of #1'], ['#2', 'criterion of #2']]);
  assert.ok(existsSync(join(h.W, 'acceptance', '2.json')));
  // the implementer reads the bundle's face and snapshot
  const iv = JSON.parse(readFileSync(join(h.W, 'tick', 'brief', '1-1.values.json'), 'utf8'));
  assert.equal(iv.snapshot, join(h.W, 'acceptance', '1.bundle.json'));
  const face = readFileSync(iv.bodyFile, 'utf8');
  assert.match(face, /^# Bundle #1, #2/);
  assert.match(face, /## Bundle ticket #1[\s\S]*The ticket text of #1[\s\S]*## Bundle ticket #2[\s\S]*The ticket text of #2/);
  // the review host: the bundle's values, a comparison over both tickets
  const rv = valuesOf(reviews[0]);
  assert.deepEqual(rv.bundle, ['#1', '#2']);
  assert.equal(rv.snapshot, join(h.W, 'acceptance', '1.bundle.json'));
  const cmp = JSON.parse(readFileSync(rv.against, 'utf8'));
  assert.deepEqual(Object.keys(cmp.tickets), ['#1', '#2']);
  assert.equal(cmp.check.changed, false);
  assert.match(readFileSync(briefOf(reviews[0]), 'utf8'), /- bundle: #1, #2 \(one review/);
});

test('#205: a bundle waits while a member is blocked by a ticket outside it', (t) => {
  const h = world(t);
  h.blockers['#2'] = ['#9']; // never done, outside the set
  h.S('bundle', '#1', '#2');
  h.wake();
  assert.equal(spawnsOf(h, 'implement').length, 0, 'nothing is dispatched');
  assert.equal(stage(h, '#1'), 'candidate');
});

test('#205: a review names the run\'s other open tickets as its sibling scope, and records the covered count', (t) => {
  const h = world(t);
  h.policy.review = (a) => (a.tickets[0] === '#1' ? { outcome: 'pass', covered: 2 } : 'pass');
  assert.equal(h.untilDone().then, 'done');
  const r1 = spawnsOf(h, 'review').find((a) => a.tickets[0] === '#1');
  const v = valuesOf(r1);
  // both tickets are dispatched together (their files differ), so #2 is still open when #1 is reviewed
  assert.ok(v.siblings, 'the review of #1 has a sibling scope');
  const text = readFileSync(v.siblings, 'utf8');
  assert.match(text, /^- #2 — Second thing \(/m);
  assert.match(text, /predicted files: b\.txt/);
  assert.match(text, /gh issue view 2 --repo o\/r/);
  assert.doesNotMatch(text, /^- #1/m);
  assert.match(readFileSync(briefOf(r1), 'utf8'), /- sibling scope: .*siblings\.md/);
  assert.equal(h.state().tickets['#1'].reviews[0].covered, 2);
  assert.equal(h.state().tickets['#2'].reviews[0].covered, undefined);
});

test('#205: observations of a line go to one raw ticket, one judge at a time, checked against the tip at the finish', (t) => {
  const h = world(t);
  h.policy.review = () => ({ outcome: 'pass', observations: 1, preExisting: 0 });
  const filed = [];
  h.policy.observations = (a) => {
    filed.push(a);
    if (filed.length === 2) {
      const other = h.tick('record', h.path, a.id, '--outcome', 'filed', '--value', '#91');
      assert.equal(other.code, 3, 'another issue id is refused for the line');
      assert.match(other.err, /line r1\/line-1 go to #90/);
    }
    return { outcome: 'filed', value: '#90' };
  };
  const finals = [];
  h.policy['observations-final'] = (a) => {
    finals.push(a);
    return 'checked';
  };
  assert.equal(h.untilDone().then, 'done');
  assert.equal(filed.length, 2);
  assert.match(filed[0].do, /file one raw ticket for line r1\/line-1/);
  assert.match(filed[1].do, /add its items to #90, the raw ticket of line r1\/line-1/);
  assert.match(filed[1].do, /not added again/);
  // never two at once on one line
  for (const out of h.wakes.flat()) assert.ok(out.actions.filter((a) => a.step === 'observations').length <= 1);
  assert.deepEqual(finals.map((a) => a.id), ['observations-final:r1/line-1']);
  assert.match(finals[0].do, /#90 holds the observations/);
  const steps = h.log.map((a) => a.step);
  assert.ok(steps.indexOf('observations-final') < steps.indexOf('wrap-up'));
});

// ---- #244: profile observations: follow-up ---------------------------------------------------------------------------

/**
 * A run whose line's observation ticket is #90 (a follow-up's own observations go to #95): the host files it at the
 * observations judge, writes a ticket's predicted files when the dispatch asks, and #90's agent changes c.js. The open
 * issues count 3 at the start and 2 at the end. `ledger` holds `budget:` lines for the run's limits.
 */
function followUpWorld(t, { profile = { observations: 'follow-up' }, ledger = null } = {}) {
  const h = world(t, { profile });
  if (ledger !== null) {
    const file = join(h.dir, 'runs', 'r1.md');
    write(file, `<!-- sorry-matt:run active -->\n${ledger}\n`);
    assert.equal(h.tick('setup', h.path, '--tracker', 'github', '--repo', REPO, '--root', h.repo, '--base', 'main', '--ledger', file, '--worktrees', join(h.dir, 'wts')).code, 0);
  }
  h.titles['#90'] = 'Observations of line 1';
  h.change['#90'] = { path: 'c.js' };
  h.policy.predict = (a) => {
    write(join(h.W, 'files', `${numOf(a.tickets[0])}.txt`), 'c.js\n');
    return 'written';
  };
  h.filed = [];
  h.policy.observations = (a) => {
    h.filed.push(a);
    return { outcome: 'filed', value: a.tickets[0] === '#90' ? '#95' : '#90' };
  };
  const counts = [3, 2];
  h.openIssues = () => counts.shift() ?? 2;
  return h;
}
const stepsOf = (h, step) => distinct(h.log).filter((a) => a.step === step);

test('#244: observations: file (the default) — the observation ticket stays a raw ticket and no follow-up is added', (t) => {
  const h = followUpWorld(t, { profile: null });
  h.policy.review = (a) => (a.tickets[0] === '#1' ? { outcome: 'pass', observations: 1, preExisting: 0 } : 'pass');
  assert.equal(h.untilDone().then, 'done');
  assert.equal(h.state().profile, null);
  assert.deepEqual(Object.keys(h.state().tickets), ['#1', '#2']);
  for (const step of ['follow-up', 'follow-up-close', 'open-issues']) assert.deepEqual(stepsOf(h, step), [], step);
  assert.deepEqual(stepsOf(h, 'observations-final').map((a) => a.id), ['observations-final:r1/line-1']);
  const wrap = h.log.find((a) => a.step === 'wrap-up');
  assert.equal(wrap.meta, undefined);
  assert.equal(h.openIssues(), 3, 'the open issues were not counted');
});

for (const integrate of ['aggregate-pr', 'ticket-pr']) {
  test(`#244: observations: follow-up (${integrate}) — the line's observation ticket becomes a follow-up ticket once the line's tickets are merged, walks the same pipeline and is closed`, (t) => {
    const h = followUpWorld(t, { profile: { observations: 'follow-up', ...(integrate === 'ticket-pr' ? { integrate } : {}) } });
    h.policy.review = (a) => (a.tickets[0] === '#1' ? { outcome: 'pass', observations: 2, preExisting: 1 } : 'pass');
    h.policy['follow-up'] = () => {
      h.atFollowUp = ['#1', '#2'].map((id) => [stage(h, id), h.state().tickets[id].merges.length]);
      return 'added';
    };
    assert.equal(h.untilDone().then, 'done');
    const st = h.state();
    assert.deepEqual(Object.keys(st.tickets), ['#1', '#2', '#90']);
    assert.equal(st.tickets['#90'].derived, 'observations');
    for (const id of ['#1', '#2']) assert.equal(st.tickets[id].derived, undefined, id);
    assert.equal(st.tickets['#90'].line, st.tickets['#1'].line);
    for (const id of ['#1', '#2', '#90']) assert.equal(stage(h, id), 'delivered', id);
    assert.equal(st.tickets['#90'].merges.length, 1);
    // one follow-up judge for the line, handed out only once both frozen tickets are merged
    const fu = stepsOf(h, 'follow-up');
    assert.deepEqual(fu.map((a) => a.id), [`follow-up:${st.tickets['#1'].line}`]);
    assert.equal(fu[0].meta.ticket, '#90');
    assert.match(fu[0].do, /first stage/);
    assert.deepEqual(h.atFollowUp, [['delivered', 1], ['delivered', 1]]);
    // the same pipeline: predicted files, an implementation agent, a review and a merge
    assert.ok(stepsOf(h, 'predict').some((a) => a.id === 'predict:#90'));
    assert.ok(distinct(h.log).some((a) => a.kind === 'spawn' && a.spawn.description === 'implement #90'));
    assert.equal(st.tickets['#90'].reviews.length, 1);
    // closed on the observation ticket with the result; the line's observation ticket is a ticket of the run now
    const close = stepsOf(h, 'follow-up-close');
    assert.deepEqual(close.map((a) => a.id), ['follow-up-close:#90']);
    assert.deepEqual(close[0].outcomes, ['closed', 'kept-open']);
    assert.match(close[0].do, /Comment on #90 with that result/);
    assert.deepEqual(stepsOf(h, 'observations-final'), []);
    // the wrap-up: frozen tickets and follow-ups apart, and the open issues at the start and at the end
    const wrap = h.log.find((a) => a.step === 'wrap-up');
    assert.deepEqual(wrap.meta.followUps.added.map((x) => [x.ticket, x.line, x.stage, x.close]), [['#90', st.tickets['#90'].line, 'delivered', 'closed']]);
    assert.deepEqual(wrap.meta.followUps.notAdded, []);
    assert.deepEqual(wrap.meta.openIssues, { start: 3, end: 2 });
    if (integrate === 'ticket-pr') assert.deepEqual(wrap.meta.tickets.map((x) => x.ticket), ['#1', '#2']);
    const steps = h.log.map((a) => a.step);
    assert.ok(steps.indexOf('follow-up-close') < steps.indexOf('wrap-up'));
    assert.ok(steps.lastIndexOf('open-issues') < steps.indexOf('wrap-up'));
  });
}

test("#244: a follow-up's own observations go to a raw ticket of their own and derive no further follow-up", (t) => {
  const h = followUpWorld(t);
  h.policy.review = (a) => (['#1', '#90'].includes(a.tickets[0]) ? { outcome: 'pass', observations: 1, preExisting: 0 } : 'pass');
  assert.equal(h.untilDone().then, 'done');
  assert.deepEqual(Object.keys(h.state().tickets), ['#1', '#2', '#90']);
  assert.deepEqual(h.filed.map((a) => a.id), ['observations:#1:1', 'observations:#90:1']);
  assert.match(h.filed[1].do, /file one raw ticket for the follow-ups of line r1\/line-1/);
  assert.match(h.filed[1].do, /never becomes a follow-up/);
  assert.deepEqual(stepsOf(h, 'follow-up').map((a) => a.id), ['follow-up:r1/line-1']);
  const finals = stepsOf(h, 'observations-final');
  assert.deepEqual(finals.map((a) => a.id), ['observations-final:r1/line-1:follow-ups']);
  assert.match(finals[0].do, /#95 holds the observations/);
  assert.deepEqual(h.state().tick.flags['follow-ups:r1/line-1'].observationsIssue, '#95');
  assert.deepEqual(h.state().tick.flags['line:r1/line-1'].observationsIssue, '#90');
});

for (const [ledger, why] of [
  ['- budget: follow-ups 0', /follow-up cap \(budget: follow-ups 0\)/],
  ['- budget: spawns 19', /budget: spawns 19/],
]) {
  test(`#244: ${ledger.slice(2)} — no follow-up is added; the observation ticket stays raw and the wrap-up says why`, (t) => {
    const h = followUpWorld(t, { ledger });
    h.policy.review = (a) => (a.tickets[0] === '#1' ? { outcome: 'pass', observations: 1, preExisting: 0 } : 'pass');
    assert.equal(h.untilDone().then, 'done');
    assert.deepEqual(Object.keys(h.state().tickets), ['#1', '#2']);
    assert.deepEqual(stepsOf(h, 'follow-up'), []);
    assert.deepEqual(stepsOf(h, 'observations-final').map((a) => a.id), ['observations-final:r1/line-1']);
    const wrap = h.log.find((a) => a.step === 'wrap-up');
    assert.deepEqual(wrap.meta.followUps.added, []);
    assert.deepEqual(wrap.meta.followUps.notAdded.map((x) => [x.line, x.issue]), [['r1/line-1', '#90']]);
    assert.match(wrap.meta.followUps.notAdded[0].reason, why);
  });
}
