import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

let copies = 0;
let drafts = 0;
let interrupted = false;
let key = 'fixture';
const rows = [['Received At', 'Event ID', 'Type', 'Email', 'Result']];
const sheet = {
  getLastRow: () => rows.length,
  appendRow: row => rows.push(row),
  getRange(row, col) {
    return {
      getValue: () => rows[row - 1][col - 1],
      setValue: value => { rows[row - 1][col - 1] = value; },
      createTextFinder: value => ({ matchEntireCell() { return this; }, findNext() { const index = rows.findIndex(item => item[1] === value); return index < 0 ? null : { getRow: () => index + 1 }; } })
    };
  }
};
const context = vm.createContext({ console, Date, JSON, String, Object, Error,
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => key }) },
  SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }), flush() {} },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) },
  GmailApp: { createDraft() { drafts++; return { getId: () => 'draft_fixture' }; }, sendEmail() { throw new Error('Sending forbidden'); } }
});
vm.runInContext(readFileSync('ops/apps-script/master-audit/Code.js', 'utf8'), context);
context.createAuditDocument = () => { copies++; if (interrupted) throw new Error('Simulated interruption'); return { getUrl: () => 'https://example.com/fixture', getId: () => 'doc_fixture' }; };
context.logAuditRequest = () => {};
const request = id => ({ parameter: { key: 'fixture' }, postData: { contents: JSON.stringify({ submissionId: id, email: 'fixture@example.com', businessName: 'Fixture Business' }) } });
const first = request('a'.repeat(24));
assert.equal(context.doPost(first).success, true);
assert.equal(context.doPost(first).duplicate, true);
assert.equal(copies, 1);
assert.equal(drafts, 1);
assert.equal(JSON.parse(rows[1][4]).notification, 'DRAFT');
interrupted = true;
const second = request('b'.repeat(24));
assert.equal(context.doPost(second).success, false);
assert.equal(context.doPost(second).success, false);
assert.equal(copies, 2, 'Interrupted work is quarantined rather than duplicated');
assert.equal(context.doPost(request('invalid')).success, false);
key = '';
assert.equal(context.doPost(first).error, 'Unauthorized', 'Missing authentication fails closed');
assert.equal(context.neutralizeSheetFormula('=IMPORTXML("x")')[0], "'");
console.log('PASS: audit retries, interruption, draft-only notification and authorization');
