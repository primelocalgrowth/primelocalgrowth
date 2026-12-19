/**
 * Email utilities — shared across all API handlers
 * Eliminates duplication, ensures consistency, optimizes for cost/speed
 * Lives in lib/, not api/utils/, so Vercel Hobby does not count it as a serverless function.
 */

import { brandedEmail, esc as brandEsc, p as brandP, h2 as brandH2, signature, ctaPanel, C as BRAND } from './email-brand.js';

const RESEND_BASE = 'https://api.resend.com/emails';
const FROM_ADAM = 'Adam Rome <adam@primelocalgrowth.com>';
const FROM_PLG = 'Prime Local Growth <adam@primelocalgrowth.com>';

/**
 * Standard unsubscribe footer for all emails
 */
export function getEmailFooter() {
  return `
    <hr style="border:none;border-top:1px solid #e5e5e5;margin:28px 0 20px;">
    <div style="font-size:12px;color:#999;text-align:center;">
      <p style="margin:0;padding:0;line-height:1.6;">
        Prime Local Growth · <a href="tel:210-646-1436" style="color:#0ea5e9;text-decoration:none;">210-646-1436</a> ·
        <a href="mailto:adam@primelocalgrowth.com" style="color:#0ea5e9;text-decoration:none;">adam@primelocalgrowth.com</a>
      </p>
      <p style="margin:4px 0 0;padding:0;">
        <a href="https://www.primelocalgrowth.com/privacy" style="color:#0ea5e9;text-decoration:none;">Privacy Policy</a>
      </p>
    </div>
  `;
}

/**
 * Send email via Resend API
 * @param {Object} config - { to, from, subject, html, replyTo? }
 * @returns {Promise}
 */
export async function sendEmail(config) {
  const { to, from, subject, html, replyTo, scheduledAt } = config;

  if (!process.env.RESEND_API_KEY) {
    console.warn('No RESEND_API_KEY — email skipped:', subject);
    return null;
  }

  try {
    const response = await fetch(RESEND_BASE, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(to) ? to : [to],
        subject,
        html,
        ...(replyTo && { reply_to: replyTo }),
        ...(scheduledAt && { scheduled_at: scheduledAt })
      })
    });

    if (!response.ok) {
      throw new Error(`Resend error HTTP ${response.status}`);
    }

    const result = await response.json();
    if (typeof result?.id !== 'string' || !result.id) {
      throw new Error('Resend did not acknowledge the message');
    }
    return result;
  } catch (err) {
    console.error('Email send failed:', err.message);
    throw err;
  }
}

/**
 * Send notification to Adam about form submission
 */
export async function notifyAdamOfLead(lead) {
  const { name, email, phone, businessName, businessType, website, mainService, visibilityConcern, situation, pagePath, pageUrl, referrer, attribution = {}, timestamp } = lead;
  const sourceLabel = attribution.utm_source || attribution.gclid || attribution.fbclid || referrer || 'direct / unknown';

  const row = (k, v) => v ? `<tr><td valign="top" style="padding:9px 12px 9px 0;border-bottom:1px solid ${BRAND.line};font-family:Arial,Helvetica,sans-serif;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${BRAND.mist};white-space:nowrap;">${k}</td><td style="padding:9px 0;border-bottom:1px solid ${BRAND.line};font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:${BRAND.ink};">${v}</td></tr>` : '';
  const rows = [
    row('Business', brandEsc(businessName)),
    row('Name', brandEsc(name)),
    row('Email', `<a href="mailto:${brandEsc(email)}" style="color:${BRAND.forest};font-weight:700;">${brandEsc(email)}</a>`),
    row('Phone', phone ? `<a href="tel:${brandEsc(phone)}" style="color:${BRAND.forest};">${brandEsc(phone)}</a>` : ''),
    row('City', brandEsc(lead.city || '')),
    row('Website', website ? brandEsc(website) : ''),
    row('Main service', brandEsc(mainService || '')),
    row('Concern', brandEsc(visibilityConcern || '')),
    row('Situation', brandEsc(situation || '')),
    row('Type', brandEsc(businessType)),
    row('Source', brandEsc(sourceLabel)),
    row('Heard from', brandEsc(lead.heardFrom || '')),
    row('Link', attribution.utm_content ? brandEsc(attribution.utm_content) : ''),
    row('Page', brandEsc(pagePath || pageUrl || 'N/A')),
    row('Campaign', attribution.utm_campaign ? brandEsc(attribution.utm_campaign) : ''),
    row('Submitted', brandEsc(new Date(timestamp).toLocaleString('en-US', { timeZone: 'America/Chicago' }) + ' CT')),
  ].join('');
  const html = brandedEmail({
    preheader: `${businessName} (${email}) just asked for an audit.`,
    label: 'New lead',
    content: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:700;color:${BRAND.forest};margin:0 0 4px;">${brandEsc(businessName)}</div><div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:${BRAND.mist};margin:0 0 18px;">New request from ${brandEsc(name)}. Reply to this email to answer them directly.</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`,
  });

  return sendEmail({
    to: 'adam@primelocalgrowth.com',
    from: FROM_PLG,
    subject: `New Lead: ${name} — ${businessName}`,
    html,
    replyTo: email
  });
}

/**
 * Send auto-reply to lead with next steps
 */
export async function sendLeadAutoReply(lead) {
  const { name, email, businessName, businessType } = lead;
  const firstName = name.split(' ')[0];

  const html = brandedEmail({
    preheader: `Got your request for ${businessName}. Here is what happens next.`,
    label: 'Request received',
    content: [
      brandP(`Hi ${brandEsc(firstName)},`),
      brandP(`Got your request for <strong>${brandEsc(businessName)}</strong>. I read it myself and will reply by email with the next useful step, usually within 24 hours.`),
      brandH2('What happens next'),
      brandP('1. I look at your Google profile and the businesses customers see before you.<br>2. I email you the findings in plain English.<br>3. If you want help, we agree on the work and timing by email before anything starts.'),
      ctaPanel({
        title: 'Want a sharper audit?',
        body: 'Reply with 2 or 3 competitors customers see before you, plus your top service areas. Audits with competitor targets find the biggest gaps.',
        label: 'Reply with my competitors',
        href: 'mailto:adam@primelocalgrowth.com?subject=' + encodeURIComponent('Competitors for ' + businessName),
      }),
      signature(),
    ].join(''),
  });

  return sendEmail({
    to: email,
    from: FROM_ADAM,
    subject: `Your request was received, ${firstName}`,
    html,
    replyTo: 'adam@primelocalgrowth.com'
  });
}

/**
 * Send welcome email after manual onboarding approval
 */
export async function sendCustomerWelcome(customer, productId) {
  const { email, name } = customer;
  const firstName = name ? name.split(' ')[0] : 'there';
  const videoUrl = 'https://primelocalgrowth.com/welcome-video';
  const guideUrl = 'https://primelocalgrowth.com/downloads/gbp-access-guide';

  const noAccessProducts = ['audit'];
  const sendGuide = !noAccessProducts.includes(productId);

  const html = `
    <div style="font-family:Georgia,serif;max-width:600px;margin:0 auto;color:#1a1a1a;font-size:16px;line-height:1.7;">
      <div style="background:#0f1419;padding:24px 32px;border-radius:8px 8px 0 0;margin-bottom:0;">
        <p style="margin:0;font-family:Arial,sans-serif;font-size:18px;font-weight:700;color:#fff;">Prime <span style="color:#f59e0b;">Local</span> Growth</p>
      </div>
      <div style="background:#fff;padding:32px;border:1px solid #e5e5e5;border-top:none;border-radius:0 0 8px 8px;">
        <p>Hi ${escapeHtml(firstName)},</p>
        <p>Welcome — I'm excited to get started on your Google listing.</p>
        <p><strong>Step 1 — Watch this 2-minute video</strong> so you know exactly what we're doing:</p>
        <p style="margin:16px 0;">
          <a href="${videoUrl}" style="display:inline-block;background:#1a1f26;color:#f59e0b;border:1px solid rgba(245,158,11,0.4);text-decoration:none;font-family:Arial,sans-serif;font-weight:600;font-size:14px;padding:10px 22px;border-radius:6px;">
            ▶ Watch the 2-Minute Walkthrough →
          </a>
        </p>
        ${sendGuide ? `
          <p><strong>Step 2 — Grant Manager access (3 minutes):</strong></p>
          <p style="margin:20px 0;">
            <a href="${guideUrl}" style="display:inline-block;background:#f59e0b;color:#000;text-decoration:none;font-family:Arial,sans-serif;font-weight:700;font-size:15px;padding:14px 32px;border-radius:6px;">
              Open the Step-by-Step Access Guide →
            </a>
          </p>
          <p style="font-size:14px;color:#666;">Add <strong>adam@primelocalgrowth.com</strong> as a <strong>Manager</strong> (not Owner). You stay in full control.</p>
        ` : ''}
        <p><strong>What happens next:</strong></p>
        <ul style="padding-left:20px;">
          <li><strong>Days 1–3:</strong> I accept access, capture the baseline, and confirm the highest-value gaps</li>
          <li><strong>Days 4–21:</strong> I complete the agreed profile, review-process, and mobile call-path fixes</li>
          <li><strong>Day 30:</strong> We review the before-and-after scorecard and decide whether anything should continue</li>
        </ul>
        <p style="background:#1a1f26;border-left:3px solid #f59e0b;padding:14px 18px;border-radius:0 6px 6px 0;font-size:14px;color:#d1d5db;">You stay the Primary Owner. Manager access means I can optimize — I cannot transfer or delete your listing.</p>
        <p style="font-size:14px;color:#666;">Questions? Hit reply — I read every email personally.<br>— Adam Rome · Prime Local Growth · adam@primelocalgrowth.com</p>
        ${getEmailFooter()}
      </div>
    </div>
  `;

  return sendEmail({
    to: email,
    from: FROM_ADAM,
    subject: `Welcome to PLG — watch this first (2 min)`,
    html,
    replyTo: 'adam@primelocalgrowth.com'
  });
}

/**
 * Send onboarding checklist email after manual approval
 */
export async function sendOnboardingChecklist(customer, productId) {
  const { email, name } = customer;
  const firstName = name ? name.split(' ')[0] : 'there';

  const html = `
    <div style="font-family:Georgia,serif;max-width:600px;margin:0 auto;color:#1a1a1a;">
      <div style="background:#0f1419;padding:24px 32px;border-radius:8px 8px 0 0;">
        <h2 style="margin:0;color:#fff;font-size:24px;">Here's What Happens Next</h2>
        <p style="margin:8px 0 0;color:#f59e0b;font-size:14px;">Your onboarding timeline</p>
      </div>
      <div style="background:#fff;padding:32px;border:1px solid #e5e5e5;border-top:none;border-radius:0 0 8px 8px;font-size:16px;line-height:1.7;">
        <p>Hi ${escapeHtml(firstName)},</p>
        <p>Your request is confirmed. Here's exactly what happens from here:</p>

        <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;">
          <tr>
            <td style="background:#fffbeb;border-left:4px solid #f59e0b;padding:16px;border-radius:6px;margin-bottom:16px;">
              <p style="margin:0 0 8px;font-weight:bold;color:#92400e;font-size:14px;text-transform:uppercase;">Days 1–3</p>
              <p style="margin:0;color:#1a1a1a;">Use the access guide to add me as Manager. I capture the baseline for the three searches we agreed to review.</p>
            </td>
          </tr>
          <tr>
            <td style="background:#fffbeb;border-left:4px solid #f59e0b;padding:16px;border-radius:6px;margin-bottom:16px;margin-top:16px;">
              <p style="margin:0 0 8px;font-weight:bold;color:#92400e;font-size:14px;text-transform:uppercase;">Days 4–10</p>
              <p style="margin:0;color:#1a1a1a;">I complete the highest-impact Google profile fixes and document what changed.</p>
            </td>
          </tr>
          <tr>
            <td style="background:#fffbeb;border-left:4px solid #f59e0b;padding:16px;border-radius:6px;margin-bottom:16px;margin-top:16px;">
              <p style="margin:0 0 8px;font-weight:bold;color:#92400e;font-size:14px;text-transform:uppercase;">Days 11–21</p>
              <p style="margin:0;color:#1a1a1a;">I install the review-request process and check the mobile path from search to phone call.</p>
            </td>
          </tr>
          <tr>
            <td style="background:#fffbeb;border-left:4px solid #f59e0b;padding:16px;border-radius:6px;margin-top:16px;">
              <p style="margin:0 0 8px;font-weight:bold;color:#92400e;font-size:14px;text-transform:uppercase;">Day 30</p>
              <p style="margin:0;color:#1a1a1a;">We review the before-and-after scorecard. Ongoing management starts only if the evidence justifies it and you approve it.</p>
            </td>
          </tr>
        </table>

        <p><strong>Reply to this email if:</strong></p>
        <ul style="padding-left:20px;">
          <li>You have questions about the process</li>
          <li>Your GBP login isn't working</li>
          <li>You need to reschedule the Manager handoff</li>
          <li>Anything else comes up</li>
        </ul>

        <p>I read and respond to every email personally — usually within an hour.</p>

        <p style="font-size:14px;color:#666;margin:0;">
          — Adam Rome · Prime Local Growth · adam@primelocalgrowth.com
        </p>
        ${getEmailFooter()}
      </div>
    </div>
  `;

  return sendEmail({
    to: email,
    from: FROM_ADAM,
    subject: `Your onboarding timeline (starts today)`,
    html,
    replyTo: 'adam@primelocalgrowth.com'
  });
}

/**
 * HTML escape utility
 */
export function escapeHtml(text) {
  if (!text) return '';
  const map = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return text.replace(/[&<>"']/g, m => map[m]);
}

/**
 * Send review request to customer
 */
export async function sendReviewRequest(customer) {
  const { email, name } = customer;
  const firstName = name ? name.split(' ')[0] : 'there';
  const reviewUrl = 'https://g.page/r/CSRlPk-HmJb0EBM/review';

  const html = `
    <div style="font-family:Georgia,serif;max-width:600px;margin:0 auto;color:#1a1a1a;font-size:16px;line-height:1.7;">
      <div style="background:#0f1419;padding:24px 32px;border-radius:8px 8px 0 0;">
        <p style="margin:0;font-family:Arial,sans-serif;font-size:18px;font-weight:700;color:#fff;">Prime <span style="color:#f59e0b;">Local</span> Growth</p>
      </div>
      <div style="background:#fff;padding:32px;border:1px solid #e5e5e5;border-top:none;border-radius:0 0 8px 8px;">
        <p>Hi ${escapeHtml(firstName)},</p>
        <p>Your Google listing is live and optimized. If your business is getting results, we'd love a review to help others find you.</p>
        <p style="margin:24px 0;">
          <a href="${reviewUrl}" style="display:inline-block;background:#f59e0b;color:#000;text-decoration:none;font-family:Arial,sans-serif;font-weight:700;font-size:15px;padding:14px 32px;border-radius:6px;">
            Leave a Review on Google →
          </a>
        </p>
        <p>It only takes 60 seconds and makes a huge difference in helping local customers find you.</p>
        <p style="font-size:14px;color:#666;margin:0;">— Adam Rome · Prime Local Growth · adam@primelocalgrowth.com</p>
        ${getEmailFooter()}
      </div>
    </div>
  `;

  return sendEmail({
    to: email,
    from: 'Adam Rome <adam@primelocalgrowth.com>',
    subject: `${firstName}, your Google listing is ready for reviews`,
    html,
    replyTo: 'adam@primelocalgrowth.com'
  });
}
