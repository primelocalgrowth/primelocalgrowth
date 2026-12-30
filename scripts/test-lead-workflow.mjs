import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function fakeSheet(name, rows = [], size = 0) {
  const cell = (r, c) => rows[r - 1]?.[c - 1] ?? '';
  const put = (r, c, value) => {
    if (sheet.readOnlyColumn === c) throw new Error('Wrote to a formula column');
    while (rows.length < r) rows.push([]);
    while (rows[r - 1].length < c) rows[r - 1].push('');
    rows[r - 1][c - 1] = value;
  };
  const sheet = {
    rows, getName: () => name, setFrozenRows() {}, getFrozenRows: () => 1,
    getLastRow: () => Math.max(rows.length, size),
    getLastColumn: () => Math.max(0, ...rows.map(row => row.length)),
    appendRow: row => { rows.push([...row]); },
    getRange: (row, col, count = 1, width = 1) => ({
      getValue: () => cell(row, col),
      setValue: value => put(row, col, value),
      getValues: () => Array.from({ length: count }, (_, r) => Array.from({ length: width }, (_, c) => cell(row + r, col + c))),
      setValues: values => values.forEach((line, r) => line.forEach((value, c) => put(row + r, col + c, value))),
      createTextFinder: key => ({ matchEntireCell() { return this; }, findNext() {
        for (let r = row; r < row + count; r++) if (cell(r, col) === key) return { getRow: () => r };
        return null;
      } })
    })
  };
  return sheet;
}

function setup({ key = 'fixture-key', followUps = [] } = {}) {
  const book = {};
  const header = ['Due', 'Who', 'Type', 'Next step', 'Last contact', 'Status', 'When', 'Notes'];
  const board = fakeSheet('Follow-ups', [header, ...followUps], 200);
  board.readOnlyColumn = 7;
  const state = { board, boardMissing: false, cache: new Map() };
  const triggers = ['runOnboardingSequence', 'onLeadSheetEdit'].map(name => ({ getHandlerFunction: () => name }));
  const context = vm.createContext({
    console: { log() {}, error() {}, warn() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: name => (name === 'WEBHOOK_KEY' ? key : null) }) },
    CacheService: { getScriptCache: () => ({ get: k => state.cache.get(k) || null, put: (k, v) => state.cache.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Session: { getScriptTimeZone: () => 'America/Chicago' },
    Utilities: {
      DigestAlgorithm: { MD5: 'md5' },
      computeDigest: (_, text) => [...createHash('md5').update(text).digest()].map(b => (b > 127 ? b - 256 : b)),
      formatDate: date => date.toISOString().slice(0, 10)
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) },
    SpreadsheetApp: { flush() {}, openById: id => (id.startsWith('1n56')
      ? { getSheetByName: () => (state.boardMissing ? null : board) }
      : { getSheetByName: name => book[name] || null, insertSheet: name => (book[name] = fakeSheet(name)) }) },
    ScriptApp: {
      getProjectTriggers: () => [...triggers],
      deleteTrigger: trigger => triggers.splice(triggers.indexOf(trigger), 1),
      newTrigger: name => { const chain = { timeBased: () => chain, atHour: () => chain, everyDays: () => chain, create: () => triggers.push({ getHandlerFunction: () => name }) }; return chain; }
    }
  });
  for (const file of ['Code.js', 'PaymentWorkflow.js']) vm.runInContext(readFileSync(`ops/apps-script/lead-database/${file}`, 'utf8'), context);
  const post = (payload, auth = 'fixture-key') => context.doPost({ parameter: { key: auth }, postData: { contents: JSON.stringify(payload) } });
  const leads = () => {
    const [head, ...rows] = book['PLG Lead Database']?.rows || [[]];
    return rows.map(row => Object.fromEntries(head.map((name, i) => [name, row[i]])));
  };
  return { context, state, board, book, post, leads, triggers };
}

// Same field names that api/submit-form.js sends.
const lead = (over = {}) => ({
  firstName: 'Maria', name: 'Maria Lopez', businessName: 'Lopez Plumbing', email: 'Maria@Lopez.test', phone: '+1 210 555 0100',
  city: 'Cibolo', niche: 'plumber', leadStatus: 'New Lead', status: 'Lead', plan: '', startDate: '', onboardingStep: 0,
  timestamp: new Date().toISOString(), source: 'audit-form', main_service: 'plumber', visibility_concern: 'Not on the map',
  submission_id: 'a'.repeat(24), notes: 'Not on the map\n\n{}', ...over
});

// 1. A lead is saved once and gets one follow-up, two days out, on the first free row.
{
  const t = setup({ followUps: [['x', 'Someone, Else', 'PLG lead', 'y', '', 'Open', '', '']] });
  assert.equal(t.post(lead()).success, true);
  const [saved] = t.leads();
  assert.equal(saved.Email, 'maria@lopez.test');
  assert.equal(saved.Phone, "'+1 210 555 0100", 'Values that look like formulas are neutralized');
  assert.equal(saved.Status, 'Lead');
  assert.equal(saved['Lead Stage'], 'New');
  assert.equal(saved['Expected MRR'], '', 'No revenue is guessed');
  assert.equal(saved.Notes, 'Not on the map');
  const row = t.board.rows[2];
  assert.deepEqual([...row.slice(1, 6)], ['Maria, Lopez Plumbing', 'PLG lead', 'Check for a reply and follow up', '', 'Open']);
  const due = new Date(); due.setHours(0, 0, 0, 0); due.setDate(due.getDate() + 2);
  assert.equal(row[0].getTime(), due.getTime());
  assert.match(row[7], /maria@lopez\.test/);

  assert.equal(t.post(lead()).duplicate, true, 'A retry is acknowledged, not repeated');
  t.state.cache.clear();
  assert.equal(t.post(lead()).duplicate, true, 'The Event Log still catches it after the cache expires');
  t.context.runOnboardingSequence();
  assert.equal(t.leads().length, 1);
  assert.equal(t.board.rows.length, 3);
}

// 2. A second request merges into the lead and does not add a second open follow-up.
{
  const t = setup();
  t.post(lead());
  t.post(lead({ submission_id: 'b'.repeat(24), phone: '', notes: 'Any update?' }));
  const [saved, ...others] = t.leads();
  assert.equal(others.length, 0);
  assert.equal(saved.Submissions, 2);
  assert.equal(saved['Lead Status'], 'Re-engaged Lead');
  assert.equal(saved.Phone, "'+1 210 555 0100", 'Blank fields never erase data');
  assert.match(saved.Notes, /Any update\?/);
  assert.equal(t.board.rows.length, 2);
  t.board.rows[1][5] = 'Dropped';
  t.post(lead({ submission_id: 'c'.repeat(24) }));
  assert.equal(t.board.rows.length, 3, 'A closed follow-up does not hide a new request');
}

// 3. A Scoreboard problem never fails the lead, and the daily run repairs it.
{
  const t = setup();
  t.state.boardMissing = true;
  assert.equal(t.post(lead()).success, true);
  assert.equal(t.leads().length, 1);
  assert.throws(() => t.context.runOnboardingSequence(), /not found/, 'A lasting failure reaches Google failure emails');
  t.state.boardMissing = false;
  t.context.runOnboardingSequence();
  t.context.runOnboardingSequence();
  assert.equal(t.board.rows.length, 2);
  t.board.rows[0][3] = 'Renamed';
  t.post(lead({ submission_id: 'd'.repeat(24), email: 'new@shop.test', businessName: 'New Shop' }));
  assert.equal(t.leads().length, 2);
  assert.equal(t.board.rows.length, 2, 'Changed columns stop the write');
}

// 4. Tests, our own addresses, old leads and clients never become next steps.
{
  const t = setup();
  t.post(lead({ businessName: 'PLG Test 2', submission_id: 'e'.repeat(24) }));
  t.post(lead({ email: 'adam@primelocalgrowth.com', submission_id: 'f'.repeat(24) }));
  assert.equal(t.leads().length, 2);
  assert.equal(t.board.rows.length, 1);
  assert.equal(t.context.isInternalLead_({ email: 'a@b.co', businessName: 'Test Prep Austin' }), false);
  const old = setup();
  old.state.boardMissing = true;
  old.post(lead({ timestamp: new Date(Date.now() - 9 * 86400000).toISOString() }));
  old.state.boardMissing = false;
  old.context.runOnboardingSequence();
  assert.equal(old.board.rows.length, 1);
  const client = setup();
  client.post(lead({ businessName: 'Test' }));
  const sheet = client.book['PLG Lead Database'];
  sheet.rows[1][sheet.rows[0].indexOf('Status')] = 'Active';
  client.post(lead({ submission_id: '1'.repeat(24) }));
  assert.equal(client.leads()[0].Status, 'Active');
  assert.equal(client.board.rows.length, 1);
}

// 5. The web app fails closed and rejects anything it does not know.
{
  assert.equal(setup({ key: '' }).post(lead(), '').error, 'Unauthorized');
  const t = setup();
  assert.equal(t.post(lead(), 'wrong').error, 'Unauthorized');
  assert.equal(t.post({ ...lead(), action: 'update_status' }).error, 'Unknown action.');
  assert.match(t.post({ email: 'nope' }).error, /email/);
  assert.match(t.post(lead({ businessName: '' })).error, /Business name/);
  assert.equal(t.leads().length, 0);
}

// 6. Setup removes the old edit trigger and leaves one daily run.
{
  const t = setup();
  t.post(lead());
  t.context.setupPLGSystem();
  assert.deepEqual(t.triggers.map(x => x.getHandlerFunction()), ['runOnboardingSequence']);
  const health = t.context.healthCheck();
  assert.equal(health.webhookKeySet && health.followUpsReady && health.missingLeadColumns.length === 0, true);
}

console.log('PASS lead workflow: intake, retries, merge, follow-ups, repair, exclusions, fail-closed auth, setup');
