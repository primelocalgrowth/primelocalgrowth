/**
 * Prime Local Growth - lead intake, follow-ups and payment evidence (v3)
 *
 * Website form   -> Vercel /api/submit-form    -> doPost -> PLG Lead Database + Scoreboard Follow-ups
 * Stripe webhook -> Vercel /api/stripe-webhook -> doPost (action: "record_payment") -> Event Log
 * Daily trigger  -> runOnboardingSequence      -> onboarding drafts for approved scopes, then missed follow-ups
 *
 * This script never sends email. The website sends the lead alert, the confirmation
 * and the automatic audit. Payment and draft logic is in PaymentWorkflow.js.
 */

const PLG_CONFIG = {
  SPREADSHEET_ID: "1VQUrCVsn97iGlO_lQoK_HHDQqneKDgPN7udZRJWRW-U",
  LEAD_SHEET: "PLG Lead Database",
  EVENT_SHEET: "Event Log",
  SCOREBOARD_ID: "1n56XLHuGI-iPjSsMA6zGOmQIxuTh_Id0lGtOgZdk5yY",
  FOLLOWUP_SHEET: "Follow-ups",
  FOLLOWUP_LAST_ROW: 200,     // the sheet's formulas and the Command Center both stop here
  FOLLOWUP_DELAY_DAYS: 2,     // the Command Center already shows the first reply as due now
  FOLLOWUP_LOOKBACK_DAYS: 7,
  DAILY_TRIGGER_HOUR: 8,
  SALES_OWNER: "Adam",
  DEDUPE_WINDOW_SECONDS: 600
};

const PLG_HEADERS = [
  "First Name", "Business Name", "Email", "Phone", "City", "Niche",
  "Lead Status", "Status", "Plan", "Start Date", "Onboarding Step",
  "Submitted At", "Source", "Website", "Main Service", "Visibility Concern",
  "Page URL", "Referrer", "Submission ID", "Payment ID", "Last Payment At",
  "Lead Stage", "Last Contact At", "Next Action At", "Expected MRR", "Owner", "Notes",
  // v2 columns (appended automatically, existing data untouched)
  "Onboarding Track", "Lead Score", "Submissions", "Timeline", "Budget",
  "Preferred Contact", "UTM Source", "UTM Medium", "UTM Campaign", "GCLID",
  "Nurture Step", "Last Nurture At", "Replied At"
];

const EVENT_HEADERS = ["Received At", "Event ID", "Type", "Email", "Result"];
const FOLLOWUP_HEADERS = ["Due", "Who", "Type", "Next step", "Last contact", "Status", "When", "Notes"];

/* ======================= WEB APP ======================= */

function doPost(e) {
  if (!isWebhookAuthorized(e)) {
    return jsonResponse({ success: false, error: "Unauthorized" });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return jsonResponse({ success: false, error: "System busy. Try again." });
  }

  try {
    const payload = parsePayload(e);
    const action = clean(payload.action).toLowerCase();

    if (action === "record_payment") {
      const payment = processPaymentEvidence(payload);
      return jsonResponse({ success: true, action, duplicate: payment.duplicate, result: payment.result });
    }
    if (action) return jsonResponse({ success: false, error: "Unknown action." });

    return jsonResponse(recordLead_(payload));
  } catch (err) {
    console.error(err);
    return jsonResponse({ success: false, error: err && err.message ? err.message : String(err) });
  } finally {
    lock.releaseLock();
  }
}

/** Fails closed: with no WEBHOOK_KEY script property, nothing is accepted. */
function isWebhookAuthorized(e) {
  const expected = clean(PropertiesService.getScriptProperties().getProperty("WEBHOOK_KEY"));
  return Boolean(expected) && clean(e && e.parameter && e.parameter.key) === expected;
}

function parsePayload(e) {
  if (!e || !e.postData || !e.postData.contents) return {};
  try {
    return JSON.parse(e.postData.contents);
  } catch (err) {
    return e.parameter || {}; // fall back to form-encoded posts
  }
}

/* ======================= LEAD INTAKE ======================= */

function recordLead_(payload) {
  const lead = normalizeLead(payload);
  const validationError = validateLead(lead);
  if (validationError) return { success: false, error: validationError };

  const ss = getPLGSpreadsheet();
  const eventId = getLeadEventId_(lead);
  if (isDuplicateEvent(ss, eventId)) return { success: true, duplicate: true };

  const sheet = getOrCreateSheet(ss, PLG_CONFIG.LEAD_SHEET, PLG_HEADERS);
  const outcome = upsertLead(sheet, getHeaderMap(sheet), lead);
  recordEvent(ss, eventId, "lead", lead.email, outcome.type + " row " + outcome.row);

  // The lead is saved. A follow-up problem must not fail it: the daily run tries again.
  if (outcome.type !== "active-client") {
    try { addLeadFollowUp_(ss, lead); } catch (err) { console.error("Follow-up not added: " + err); }
  }
  return { success: true };
}

function getLeadEventId_(lead) {
  if (lead.submissionId) return "lead:" + lead.submissionId;
  // No ID supplied: fingerprint the request; blocks double-clicks and proxy retries.
  const basis = [lead.email, lead.businessName.toLowerCase(), lead.phone, lead.notes].join("|");
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, basis)
    .map(b => ((b + 256) % 256).toString(16).padStart(2, "0")).join("");
  return "lead:fp:" + digest;
}

function isDuplicateEvent(ss, eventId) {
  if (CacheService.getScriptCache().get(eventId)) return true;
  return eventId.indexOf(":fp:") === -1 && Boolean(findWorkflowRecord_(ss, eventId));
}

function recordEvent(ss, eventId, type, email, result) {
  CacheService.getScriptCache().put(eventId, "1", PLG_CONFIG.DEDUPE_WINDOW_SECONDS);
  if (eventId.indexOf(":fp:") !== -1) return; // fingerprints only live in cache
  const sheet = getOrCreateSheet(ss, PLG_CONFIG.EVENT_SHEET, EVENT_HEADERS);
  sheet.appendRow([new Date(), eventId, type, clean(email), String(result || "").slice(0, 500)]);
}

function normalizeLead(payload) {
  const name = clean(payload.name || payload.contactName);
  const mainService = clean(payload.mainService || payload.main_service);
  const businessType = clean(payload.businessType || payload.business_type);
  const lead = {
    firstName: clean(payload.firstName || name.split(/\s+/)[0]),
    businessName: clean(payload.businessName || payload.business_name),
    email: clean(payload.email).toLowerCase(),
    phone: clean(payload.phone),
    city: clean(payload.city),
    niche: clean(payload.niche || mainService || businessType || "local-service"),
    submittedAt: clean(payload.submittedAt || payload.timestamp || new Date().toISOString()),
    source: clean(payload.source || "Website"),
    website: clean(payload.website),
    mainService,
    visibilityConcern: clean(payload.visibilityConcern || payload.visibility_concern),
    pageUrl: clean(payload.pageUrl || payload.page_url),
    referrer: clean(payload.referrer),
    submissionId: clean(payload.submissionId || payload.submission_id),
    notes: clean(payload.notes || payload.situation || payload.message)
      .split("\n").filter(line => !/^\s*(\{\s*\}|\[\s*\])\s*$/.test(line)).join("\n").trim(),
    utmSource: clean(payload.utmSource || payload.utm_source),
    utmMedium: clean(payload.utmMedium || payload.utm_medium),
    utmCampaign: clean(payload.utmCampaign || payload.utm_campaign),
    gclid: clean(payload.gclid)
  };
  lead.leadScore = scoreLead(lead);
  return lead;
}

/** 0-100 from what the website form collects. Higher = contact first. */
function scoreLead(lead) {
  let score = 20;
  if (lead.phone) score += 15;
  if (lead.website) score += 10;
  if (lead.city) score += 5;
  if (lead.notes.length > 40 || lead.visibilityConcern.length > 20) score += 10;
  if (/cpc|ppc|paid/i.test(lead.utmMedium) || lead.gclid) score += 5;
  if (/@(gmail|yahoo|hotmail|outlook|aol|icloud)\./i.test(lead.email)) score -= 5;
  return score;
}

function validateLead(lead) {
  if (!lead.email || !isValidEmail(lead.email)) return "Valid email is required.";
  if (!lead.businessName) return "Business name is required.";
  return "";
}

/**
 * Returns { type: "new" | "repeat" | "active-client", row }.
 * Repeat submissions MERGE: blank fields never erase data, manual sales fields
 * (Lead Stage, Owner, Next Action, Expected MRR) are preserved, notes are appended.
 */
function upsertLead(sheet, headerMap, lead) {
  const existingRow = findLeadRowByEmail(sheet, headerMap, lead.email);

  if (!existingRow) {
    sheet.appendRow(buildLeadRow(sheet, headerMap, lead));
    return { type: "new", row: sheet.getLastRow() };
  }

  const range = sheet.getRange(existingRow, 1, 1, sheet.getLastColumn());
  const row = range.getValues()[0];
  const get = h => (h in headerMap ? row[headerMap[h]] : "");
  const isActive = clean(get("Status")).toLowerCase() === "active";

  const mergeIfBlankOrNewer = {
    "First Name": lead.firstName, "Business Name": lead.businessName, "Phone": lead.phone,
    "City": lead.city, "Website": lead.website, "Main Service": lead.mainService,
    "Visibility Concern": lead.visibilityConcern, "Page URL": lead.pageUrl,
    "Referrer": lead.referrer, "Submission ID": lead.submissionId,
    "Submitted At": lead.submittedAt, "UTM Source": lead.utmSource,
    "UTM Medium": lead.utmMedium, "UTM Campaign": lead.utmCampaign, "GCLID": lead.gclid
  };
  Object.keys(mergeIfBlankOrNewer).forEach(h => {
    const v = mergeIfBlankOrNewer[h];
    if (v && h in headerMap) row[headerMap[h]] = neutralizeSheetFormula(v);
  });

  if ("Submissions" in headerMap) row[headerMap["Submissions"]] = (Number(get("Submissions")) || 1) + 1;
  if ("Lead Score" in headerMap) row[headerMap["Lead Score"]] = Math.max(Number(get("Lead Score")) || 0, lead.leadScore);

  if (lead.notes && "Notes" in headerMap) {
    const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
    const prior = clean(get("Notes"));
    if (prior.indexOf(lead.notes) === -1) {
      row[headerMap["Notes"]] = neutralizeSheetFormula(prior ? `${prior}\n[${stamp}] ${lead.notes}` : lead.notes);
    }
  }

  if (!isActive) {
    if ("Lead Status" in headerMap) row[headerMap["Lead Status"]] = "Re-engaged Lead";
    if ("Next Action At" in headerMap) row[headerMap["Next Action At"]] = defaultNextActionAt();
  }

  range.setValues([row]);
  return { type: isActive ? "active-client" : "repeat", row: existingRow };
}

function buildLeadRow(sheet, headerMap, lead) {
  const row = new Array(sheet.getLastColumn()).fill("");
  const values = {
    "First Name": lead.firstName, "Business Name": lead.businessName, "Email": lead.email,
    "Phone": lead.phone, "City": lead.city, "Niche": lead.niche, "Lead Status": "New Lead",
    "Status": "Lead", "Onboarding Step": 0, "Submitted At": lead.submittedAt, "Source": lead.source,
    "Website": lead.website, "Main Service": lead.mainService, "Visibility Concern": lead.visibilityConcern,
    "Page URL": lead.pageUrl, "Referrer": lead.referrer, "Submission ID": lead.submissionId,
    "Lead Stage": "New", "Next Action At": defaultNextActionAt(), "Owner": PLG_CONFIG.SALES_OWNER,
    "Notes": lead.notes, "Lead Score": lead.leadScore, "Submissions": 1, "UTM Source": lead.utmSource,
    "UTM Medium": lead.utmMedium, "UTM Campaign": lead.utmCampaign, "GCLID": lead.gclid
  };
  Object.keys(values).forEach(h => setRowValue(row, headerMap, h, values[h]));
  return row;
}

function defaultNextActionAt() {
  const next = new Date();
  next.setDate(next.getDate() + 1);
  return next.toISOString();
}

function findLeadRowByEmail(sheet, headerMap, email) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2 || !("Email" in headerMap)) return null;
  const values = sheet.getRange(2, headerMap["Email"] + 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    if (clean(values[i][0]).toLowerCase() === email) return i + 2;
  }
  return null;
}

/* ======================= SCOREBOARD FOLLOW-UPS ======================= */

/**
 * Adds one "check for a reply" row per website request to the Follow-ups tab,
 * the single next-steps list the Command Center reads. Column G is one array
 * formula for the whole tab, so it is never written.
 */
function addLeadFollowUp_(ss, lead) {
  const key = "followup:" + (lead.submissionId || lead.email);
  if (isInternalLead_(lead) || findWorkflowRecord_(ss, key)) return "skipped";

  const sheet = SpreadsheetApp.openById(PLG_CONFIG.SCOREBOARD_ID).getSheetByName(PLG_CONFIG.FOLLOWUP_SHEET);
  if (!sheet) throw new Error("Follow-ups tab not found");
  const rows = sheet.getRange(1, 1, PLG_CONFIG.FOLLOWUP_LAST_ROW, FOLLOWUP_HEADERS.length).getValues();
  if (FOLLOWUP_HEADERS.some((header, i) => rows[0][i] !== header)) throw new Error("Follow-ups columns have changed");

  const business = lead.businessName.toLowerCase();
  const alreadyOpen = rows.slice(1).some(row => {
    if (!clean(row[1]) || /^(done|dropped)$/i.test(clean(row[5]))) return false;
    const text = (row[1] + " " + row[7]).toLowerCase();
    return text.includes(lead.email) || (business.length > 3 && text.includes(business));
  });
  if (alreadyOpen) {
    recordEvent(ss, key, "followup", lead.email, "already open");
    return "already open";
  }

  let last = rows.length;
  while (last > 1 && !clean(rows[last - 1][1])) last--;
  const row = last + 1;
  if (row > PLG_CONFIG.FOLLOWUP_LAST_ROW) throw new Error("Follow-ups tab is full");

  const due = new Date();
  due.setHours(0, 0, 0, 0);
  due.setDate(due.getDate() + PLG_CONFIG.FOLLOWUP_DELAY_DAYS);
  const notes = [
    "Website request " + Utilities.formatDate(parseSheetDate(lead.submittedAt) || new Date(), "America/Chicago", "MMM d, yyyy") + ".",
    lead.email, lead.phone, lead.mainService, lead.city, lead.visibilityConcern.slice(0, 200)
  ].filter(Boolean).join(" | ");
  const who = [lead.firstName, lead.businessName].filter(Boolean).join(", ");

  sheet.getRange(row, 8).setValue(neutralizeSheetFormula(notes));
  sheet.getRange(row, 1, 1, 6).setValues([[due, neutralizeSheetFormula(who), "PLG lead", "Check for a reply and follow up", "", "Open"]]);
  SpreadsheetApp.flush();
  recordEvent(ss, key, "followup", lead.email, "row " + row);
  return "added";
}

/** Tests and our own submissions stay in the lead sheet but never become a next step. */
function isInternalLead_(lead) {
  return /@(primelocalgrowth\.com|example\.(com|org|net))$/i.test(lead.email) ||
    /^(plg\s+)?test(\s+(lead|business|company|submission))?\s*\d*$/i.test(lead.businessName);
}

/** Catches any recent lead whose follow-up failed when it came in. */
function syncLeadFollowUps_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    const ss = getPLGSpreadsheet();
    const sheet = getOrCreateSheet(ss, PLG_CONFIG.LEAD_SHEET, PLG_HEADERS);
    if (sheet.getLastRow() < 2) return;
    const headerMap = getHeaderMap(sheet);
    const since = Date.now() - PLG_CONFIG.FOLLOWUP_LOOKBACK_DAYS * 86400000;
    sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues().forEach(row => {
      const get = header => clean(row[headerMap[header]]);
      const submitted = parseSheetDate(row[headerMap["Submitted At"]]);
      if (!submitted || submitted.getTime() < since || get("Status").toLowerCase() !== "lead") return;
      if (!isValidEmail(get("Email")) || !get("Business Name")) return;
      addLeadFollowUp_(ss, {
        firstName: get("First Name"), businessName: get("Business Name"), email: get("Email").toLowerCase(),
        phone: get("Phone"), city: get("City"), mainService: get("Main Service"),
        visibilityConcern: get("Visibility Concern"), submissionId: get("Submission ID"), submittedAt: submitted
      });
    });
  } finally {
    lock.releaseLock();
  }
}

/* ======================= DAILY RUN AND SETUP ======================= */

/** The daily trigger is bound to this name, so the name stays. */
function runOnboardingSequence() {
  try {
    prepareApprovedOnboardingDrafts();
  } finally {
    syncLeadFollowUps_();
  }
}

/** Run once after deploying. Leaves exactly one trigger: the daily run. */
function setupPLGSystem() {
  ScriptApp.getProjectTriggers().forEach(trigger => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger("runOnboardingSequence")
    .timeBased().atHour(PLG_CONFIG.DAILY_TRIGGER_HOUR).everyDays(1).create();
  healthCheck();
}

/** Run from the editor to check the wiring. Changes nothing. */
function healthCheck() {
  const leads = getPLGSpreadsheet().getSheetByName(PLG_CONFIG.LEAD_SHEET);
  const followUps = SpreadsheetApp.openById(PLG_CONFIG.SCOREBOARD_ID).getSheetByName(PLG_CONFIG.FOLLOWUP_SHEET);
  const headerMap = leads ? getHeaderMap(leads) : {};
  const report = {
    webhookKeySet: Boolean(clean(PropertiesService.getScriptProperties().getProperty("WEBHOOK_KEY"))),
    missingLeadColumns: PLG_HEADERS.filter(header => !(header in headerMap)),
    followUpsReady: Boolean(followUps) &&
      followUps.getRange(1, 1, 1, FOLLOWUP_HEADERS.length).getValues()[0].join() === FOLLOWUP_HEADERS.join(),
    triggers: ScriptApp.getProjectTriggers().map(trigger => trigger.getHandlerFunction())
  };
  console.log(JSON.stringify(report, null, 2));
  return report;
}

/* ======================= SHEET HELPERS ======================= */

function getPLGSpreadsheet() {
  return SpreadsheetApp.openById(PLG_CONFIG.SPREADSHEET_ID);
}

function getOrCreateSheet(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) sheet = ss.insertSheet(sheetName);
  ensureHeaders(sheet, headers);
  return sheet;
}

function ensureHeaders(sheet, headers) {
  const lastCol = sheet.getLastColumn();
  const currentHeaders = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
  const existing = currentHeaders.map(h => String(h || "").trim());

  if (!existing.some(Boolean)) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return;
  }

  const missing = headers.filter(h => !existing.includes(h));
  if (missing.length) {
    sheet.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
  }
  if (sheet.getFrozenRows() !== 1) sheet.setFrozenRows(1);
}

function getHeaderMap(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const map = {};
  headers.forEach((header, index) => {
    const key = String(header || "").trim();
    if (key && !(key in map)) map[key] = index;
  });
  return map;
}

function setRowValue(row, headerMap, header, value) {
  if (header in headerMap) row[headerMap[header]] = neutralizeSheetFormula(value);
}

function neutralizeSheetFormula(value) {
  if (typeof value === "string" && /^[\s]*[=+\-@]/.test(value)) return "'" + value;
  return value;
}

/** Timezone-safe: "2026-10-04" is treated as local midnight, not UTC. */
function parseSheetDate(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  if (!value) return null;
  const s = String(value).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const parsed = new Date(s);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function clean(value) {
  if (value == null) return "";
  if (typeof value === "object" && !(value instanceof Date)) {
    if (Array.isArray(value)) return value.map(clean).filter(Boolean).join(", ");
    return Object.keys(value).map(k => (clean(value[k]) ? `${k}: ${clean(value[k])}` : ""))
      .filter(Boolean).join("; ");
  }
  const s = String(value).trim();
  return /^(\{\s*\}|\[\s*\]|null|undefined)$/.test(s) ? "" : s;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
