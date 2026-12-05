/** Durable payment evidence and scope-approved onboarding drafts; never sends. */
function processPaymentEvidence(payload) {
  const paymentId = clean(payload.paymentId);
  const eventId = clean(payload.eventId);
  const email = clean(payload.email).toLowerCase();
  if (!/^(cs_|in_|pi_)[A-Za-z0-9_]+$/.test(paymentId) || !/^evt_[A-Za-z0-9_]+$/.test(eventId)) throw new Error('Invalid payment identity');
  if (!Number.isSafeInteger(payload.amountPaid) || payload.amountPaid < 0 || !/^[a-z]{3}$/.test(clean(payload.currency))) throw new Error('Invalid payment amount or currency');
  if (email && !isValidEmail(email)) throw new Error('Invalid payment email');
  const ss = getPLGSpreadsheet();
  const key = 'payment:' + paymentId;
  const previous = findWorkflowRecord_(ss, key);
  if (previous) {
    const prior = JSON.parse(previous.result);
    if (prior.email !== email || prior.amountPaid !== payload.amountPaid || prior.currency !== payload.currency) throw new Error('Payment identity conflict requires review');
    return { duplicate: true, result: prior };
  }
  const scope = approvedScope_(payload);
  const evidence = {
    paymentId, eventId, email, amountPaid: payload.amountPaid, currency: payload.currency,
    paidAt: clean(payload.paidAt), billingReason: clean(payload.billingReason),
    scopeId: clean(payload.scopeId), scopeVersion: clean(payload.scopeVersion),
    productId: clean(payload.productId), clientId: clean(payload.clientId),
    approvalReference: clean(payload.approvalReference),
    reviewRequired: !scope, onboarding: scope ? 'APPROVED-SCOPE-DRAFT-PENDING' : 'PAYMENT-SCOPE-REVIEW',
    clientStatusChanged: false, draftId: ''
  };
  appendWorkflowRecord_(ss, key, 'payment', email, evidence);
  // Payment recording is the durable boundary. Gmail work is performed by the
  // daily job; a draft failure cannot make an already-recorded payment disappear.
  return { duplicate: false, result: evidence };
}

function approvedScope_(candidate) {
  if (!candidate.scopeId || !candidate.scopeVersion || !candidate.clientId || !candidate.productId || !candidate.approvalReference) return null;
  let scopes;
  try { scopes = JSON.parse(PropertiesService.getScriptProperties().getProperty('PLG_APPROVED_SCOPES') || '{}'); } catch { return null; }
  const scope = scopes[candidate.scopeId + '@' + candidate.scopeVersion];
  if (!scope || scope.approved !== true || scope.capacityConfirmed !== true) return null;
  for (const field of ['clientId', 'productId', 'approvalReference']) if (scope[field] !== candidate[field]) return null;
  if (clean(scope.email).toLowerCase() !== clean(candidate.email).toLowerCase()) return null;
  if (!['one_time', 'recurring', 'existing_client'].includes(scope.engagementType)) return null;
  if (!scope.name || !Array.isArray(scope.deliverables) || !scope.deliverables.length || !Array.isArray(scope.inputs)) return null;
  if ([scope.name, ...scope.deliverables, ...scope.inputs].some(value => typeof value !== 'string' || value.length > 2000)) return null;
  return scope;
}

function findWorkflowRecord_(ss, key) {
  const sheet = getOrCreateSheet(ss, PLG_CONFIG.EVENT_SHEET, EVENT_HEADERS);
  if (sheet.getLastRow() < 2) return null;
  const hit = sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).createTextFinder(key).matchEntireCell(true).findNext();
  if (!hit) return null;
  const row = hit.getRow();
  return { sheet, row, result: sheet.getRange(row, 5).getValue() };
}

function appendWorkflowRecord_(ss, key, type, email, result) {
  const sheet = getOrCreateSheet(ss, PLG_CONFIG.EVENT_SHEET, EVENT_HEADERS);
  const json = JSON.stringify(result);
  if (json.length > 20000) throw new Error('Workflow record too large');
  sheet.appendRow([new Date(), neutralizeSheetFormula(key), type, neutralizeSheetFormula(email), json]);
  SpreadsheetApp.flush();
}

function prepareApprovedOnboardingDrafts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const ss = getPLGSpreadsheet();
    const sheet = getOrCreateSheet(ss, PLG_CONFIG.EVENT_SHEET, EVENT_HEADERS);
    if (sheet.getLastRow() < 2) return;
    const records = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
    const localDay = Utilities.formatDate(new Date(), 'America/Chicago', 'yyyy-MM-dd');
    let created = records.filter(row => row[2] === 'onboarding_draft').filter(row => {
      try { return JSON.parse(row[4]).createdDay === localDay; } catch { return false; }
    }).length;
    for (const row of records) {
      if (created >= 3 || row[2] !== 'payment') continue;
      let payment;
      try { payment = JSON.parse(row[4]); } catch { continue; }
      const scope = approvedScope_(payment);
      // Renewals and existing-client payments are evidence, never fresh onboarding.
      if (!scope || scope.engagementType === 'existing_client' || /^subscription_(cycle|update)$/.test(payment.billingReason || '')) continue;
      const key = ['onboarding', payment.clientId, payment.scopeId, payment.scopeVersion].join(':');
      if (findWorkflowRecord_(ss, key)) continue;
      const content = approvedScopeContent_(scope);
      createWorkflowDraft_(ss, key, payment.email, content, localDay);
      created++;
    }
  } finally { lock.releaseLock(); }
}

function approvedScopeContent_(scope) {
  const lines = [
    'Hi ' + (clean(scope.firstName) || 'there') + ',', '',
    'Here are the next steps for the agreed ' + scope.name + ' work.', '',
    'Agreed work:', ...scope.deliverables.map(value => '- ' + value), ''
  ];
  if (scope.inputs.length) lines.push('Needed from you:', ...scope.inputs.map(value => '- ' + value), '', 'Can you provide these items, or let me know which one needs help?');
  else lines.push('Is there anything I should know before preparing the agreed work?');
  lines.push('', 'I will confirm timing by email once the required inputs are in place.', '', 'Adam Rome', 'Prime Local Growth', 'adam@primelocalgrowth.com');
  return { subject: 'Next steps for ' + scope.name, body: lines.join('\n') };
}

function createWorkflowDraft_(ss, key, email, content, createdDay) {
  // Persist intent before Gmail. An interrupted create is quarantined for manual
  // reconciliation instead of risking a second draft or repeated customer contact.
  appendWorkflowRecord_(ss, key, 'onboarding_draft', email, { state: 'CREATING-REVIEW-IF-INTERRUPTED', createdDay });
  const record = findWorkflowRecord_(ss, key);
  const draft = GmailApp.createDraft(email, content.subject, content.body);
  record.sheet.getRange(record.row, 5).setValue(JSON.stringify({ state: 'DRAFT-FOR-MANUAL-REVIEW', draftId: draft.getId(), messageId: draft.getMessage().getId(), createdDay }));
  SpreadsheetApp.flush();
  return draft.getId();
}
