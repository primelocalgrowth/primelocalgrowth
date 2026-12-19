/**
 * Drops cold pitches and bot posts before they become fake leads.
 *
 * Real submissions on this site are short notes from owners about their own
 * Google profile. Spam that has reached the forms so far is sales copy (flash
 * sales, data licensing, white-label design, RFQs), "private backing" finance
 * pitches sent from rotating team.<name>.co addresses, link dumps, and posts
 * made straight to the API without ever loading a page. The checks are
 * deliberately narrow so a real owner who pastes their website link still
 * gets through: one link is fine, a sales phrase or several links are not.
 * Lives in lib/, not api/: Vercel counts every .js under api/ as a function.
 */

const MIN_FORM_AGE_MS = 2500;

const PITCH = [
  /flash sale/i,
  /exclusive (offer|invitation|deal)/i,
  /official invitation/i,
  /limited (stock|time offer)/i,
  /marked down/i,
  /\b\d{2}% off\b/i,
  /up to \d{2}% less/i,
  /view the sale/i,
  /looking to licen[sc]e/i,
  /licen[sc]e (your|our) (data|content|images|photos)/i,
  /(buy|purchase|sell) (backlinks|guest posts?|followers|traffic)/i,
  /guest post(ing)? (opportunit|service)/i,
  /we (offer|provide|specialize in) (seo|lead generation|web design|link building)/i,
  /(lead generation|link building|cold email) (service|compan|agency)/i,
  /\b(forex|crypto(currency)?|casino|viagra|loan offer)\b/i,
  /reply (stop|unsubscribe)/i,
  /click here to (claim|win|get)/i,
  // "Private backing" finance pitches (Irving Capital, New York Savings, Dec 2026)
  /family office/i,
  /private (backing|lender|funding)/i,
  /working capital/i,
  /backup line of credit/i,
  /without giving up (any )?equity/i,
  /do you (guys )?still do (internet|digital|online) marketing/i,
  // Vendors selling to agencies, not owners asking for help
  /white[- ]label/i,
  /\bRFQ\b|invites? your quotation/i,
  /network of (my|our) own accounts/i,
  // Lottery and scam links
  /telegra\.ph/i,
  /\bjackpot\b/i,
  /earn \$[\d,]{4,}/i,
];

// Rotating sender subdomains used by the finance pitches above
// (team.nevinyorke.co, tl.hollowgate.co, team.quarryvantage.co, ...).
const SENDER = /@(team|tl)\.[a-z0-9-]+\.co$/i;

// Local Texas owners do not write to us in Cyrillic; the spam that does is drug-clinic ads.
const CYRILLIC = /[\u0400-\u04FF]{6,}/;

const BLOCKED_PHONES = new Set(['5182018296']);
const BLOCKED_BUSINESS_NAMES = [/^irving capital$/i];

const linkCount = (text) => (String(text || '').match(/https?:\/\/|www\./gi) || []).length;

/** Returns a short reason string when the submission looks like spam, otherwise ''. */
export function detectSpam({ situation = '', visibilityConcern = '', name = '', businessName = '', email = '', phone = '', formAge } = {}) {
  if (typeof formAge === 'number' && Number.isFinite(formAge) && formAge >= 0 && formAge < MIN_FORM_AGE_MS) return 'filled_too_fast';

  if (SENDER.test(String(email || '').trim())) return 'spam_sender';

  const digits = String(phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (digits && BLOCKED_PHONES.has(digits)) return 'blocked_phone';

  const cleanBiz = String(businessName || '').trim();
  for (const re of BLOCKED_BUSINESS_NAMES) {
    if (re.test(cleanBiz)) return 'blocked_business';
  }

  const body = `${situation}\n${visibilityConcern}`;
  if (CYRILLIC.test(`${body} ${name} ${businessName}`)) return 'foreign_script';
  if (linkCount(body) >= 3) return 'many_links';

  for (const re of PITCH) {
    if (re.test(body)) return 'sales_pitch';
  }

  if (linkCount(`${name} ${businessName}`) >= 1) return 'link_in_name';
  return '';
}

/**
 * Every form on the site (site-form.js, exit-intent.js, premium.html) sends the
 * page it was submitted from. A request with neither pagePath nor pageUrl was
 * posted straight to /api/submit-form by a script, which also skips the
 * honeypot and the timing check because both are added in the browser.
 */
export function postedWithoutPage({ pagePath = '', pageUrl = '' } = {}) {
  return !String(pagePath || '').trim() && !String(pageUrl || '').trim();
}
