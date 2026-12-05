import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const rows = [['Received At', 'Event ID', 'Type', 'Email', 'Result']];
let drafts = 0;
let crash = false;
const sheet = {
  getLastRow: () => rows.length,
  appendRow: row => rows.push(row),
  getRange(row, col, count = 1, width = 1) {
    return {
      getValue: () => rows[row - 1][col - 1],
      setValue: value => { rows[row - 1][col - 1] = value; },
      getValues: () => rows.slice(row - 1, row - 1 + count).map(values => values.slice(col - 1, col - 1 + width)),
      createTextFinder: key => ({ matchEntireCell() { return this; }, findNext() { const found = rows.findIndex((values, index) => index >= row - 1 && values[col - 1] === key); return found < 0 ? null : { getRow: () => found + 1 }; } })
    };
  }
};
const scope = { approved: true, capacityConfirmed: true, clientId: 'client_fixture', email: 'fixture@example.com', productId: 'custom', approvalReference: 'fixture-approved-record', engagementType: 'one_time', name: 'Booking inquiry improvements', deliverables: ['Document the agreed booking-path fixes'], inputs: ['Confirm the booking URL'] };
const scopes = { 'booking@1': scope };
const context = vm.createContext({ console, Date, JSON, Number, String, Object, Array, Error,
  PropertiesService: { getScriptProperties: () => ({ getProperty: name => name === 'PLG_APPROVED_SCOPES' ? JSON.stringify(scopes) : 'fixture-secret' }) },
  SpreadsheetApp: { flush() {} },
  Utilities: { formatDate: () => '2026-10-04' },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  GmailApp: { createDraft() { drafts++; if (crash) throw new Error('Simulated interruption'); return { getId: () => 'draft-' + drafts, getMessage: () => ({ getId: () => 'message-' + drafts }) }; }, sendEmail() { throw new Error('Tests forbid sends'); } },
  fixtureSheet: sheet
});
vm.runInContext(readFileSync('ops/apps-script/lead-database/Code.js', 'utf8'), context);
vm.runInContext(readFileSync('ops/apps-script/lead-database/PaymentWorkflow.js', 'utf8'), context);
vm.runInContext('getPLGSpreadsheet = () => ({}); getOrCreateSheet = () => fixtureSheet;', context);
const base = { paymentId: 'in_fixture1', eventId: 'evt_fixture1', email: 'fixture@example.com', amountPaid: 55000, currency: 'usd' };
let result = context.processPaymentEvidence(base);
assert.equal(result.result.reviewRequired, true, 'Amount never establishes scope');
assert.equal(result.result.clientStatusChanged, false);
assert.equal(context.processPaymentEvidence({ ...base, eventId: 'evt_retry' }).duplicate, true, 'Resource dedup survives different event IDs');
assert.throws(() => context.processPaymentEvidence({ ...base, amountPaid: 99700 }), /conflict/);
context.prepareApprovedOnboardingDrafts();
assert.equal(drafts, 0, 'Unknown scope never creates customer onboarding');
const approved = { ...base, paymentId: 'in_fixture2', scopeId: 'booking', scopeVersion: '1', clientId: 'client_fixture', productId: 'custom', approvalReference: 'fixture-approved-record', billingReason: 'manual' };
assert.equal(context.processPaymentEvidence(approved).result.reviewRequired, false);
context.runOnboardingSequence();
assert.equal(drafts, 1);
context.runOnboardingSequence();
assert.equal(drafts, 1, 'Daily retries reuse the scope draft');
context.processPaymentEvidence({ ...approved, paymentId: 'in_renewal', billingReason: 'subscription_cycle' });
context.runOnboardingSequence();
assert.equal(drafts, 1, 'Renewals never restart onboarding');
assert.throws(() => context.sendOnboardingEmail(1, {}), /disabled/);
assert.throws(() => context.getOnboardingContent(1, {}), /not approved/);
const content = context.approvedScopeContent_(scope);
assert.match(content.body, /booking-path fixes/);
assert.doesNotMatch(content.body, /sprint|5-star|starts today|is live|24 hours/);
scopes['second@1'] = { ...scope, clientId: 'client_second' };
context.processPaymentEvidence({ ...approved, paymentId: 'in_second', clientId: 'client_second', scopeId: 'second' });
crash = true;
assert.throws(() => context.runOnboardingSequence(), /interruption/);
crash = false;
context.runOnboardingSequence();
assert.equal(drafts, 2, 'Ambiguous draft creation must not be repeated');
scopes['third@1'] = { ...scope, clientId: 'client_third', capacityConfirmed: false };
assert.equal(context.processPaymentEvidence({ ...approved, paymentId: 'in_third', clientId: 'client_third', scopeId: 'third' }).result.reviewRequired, true);
console.log('PASS durable payment/scope workflow: replay, conflict, unknown scope, renewals, capacity gate, unsent drafts, interrupted create');
