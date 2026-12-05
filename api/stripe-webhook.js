/**
 * Stripe Webhook Handler
 * Fires on: checkout.session.completed, invoice.paid
 * Actions: durable payment evidence; approved scopes drive manual onboarding drafts.
 * Beehiiv is intentionally excluded because payment is not newsletter consent.
 *
 * Setup in Vercel env:
 *   STRIPE_SECRET_KEY
 *   STRIPE_WEBHOOK_SECRET  (from Stripe Dashboard > Webhooks)
 *   RESEND_API_KEY         (shared with submit-form.js)
 *   GOOGLE_SHEETS_WEBHOOK_URL
 */

import { escapeHtml } from './utils/email.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!sig || !webhookSecret) {
    console.error('Missing Stripe signature or webhook secret');
    return res.status(400).json({ error: 'Missing signature' });
  }

  let event;
  try {
    const rawBody = await getRawBody(req);
    event = await verifyStripeWebhook(rawBody, sig, webhookSecret);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).json({ error: 'Invalid signature' });
  }

  try {
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      await handleCheckoutComplete(event.data.object, event.id);
    } else if (event.type === 'invoice.paid') {
      await handleInvoicePaid(event.data.object, event.id);
    }
  } catch (err) {
    // Failed durable updates must remain retryable by Stripe.
    console.error(`Handler error for ${event.type}:`, err.message);
    return res.status(500).json({ error: 'Processing failed' });
  }

  return res.status(200).json({ received: true });
}

async function handleCheckoutComplete(session, eventId) {
  if (session.payment_status !== 'paid') return;
  const email = session.customer_details?.email || session.customer_email;
  const name = session.customer_details?.name || '';

  const invoiceId = typeof session.invoice === 'string' ? session.invoice : session.invoice?.id;
  await recordPayment(email, name, invoiceId || session.id, eventId, session.amount_total, session.currency, session.metadata || {}, session.mode === 'subscription' ? 'subscription_checkout' : 'checkout');
}

// Renewals record payment evidence but never restart onboarding. The Apps Script
// consumer deduplicates Checkout and invoice events by the invoice resource ID.
async function handleInvoicePaid(invoice, eventId) {
  const email = invoice.customer_email;
  const name = invoice.customer_name || '';
  await recordPayment(email, name, invoice.id, eventId, invoice.amount_paid, invoice.currency, invoice.metadata || {}, invoice.billing_reason || 'unknown');
}

async function recordPayment(email, name, paymentId, eventId, amountPaid, currency, metadata, billingReason) {
  if (!paymentId || !eventId || !Number.isSafeInteger(amountPaid) || amountPaid < 0 || !/^[a-z]{3}$/.test(currency || '')) throw new Error('Invalid payment evidence');
  const webhookUrl = process.env.GOOGLE_SHEETS_WEBHOOK_URL;
  if (!webhookUrl) throw new Error('GOOGLE_SHEETS_WEBHOOK_URL is not configured');

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      action: 'record_payment',
      email,
      name,
      paymentId,
      eventId,
      amountPaid,
      currency,
      billingReason,
      scopeId: metadata.scope_id || '',
      scopeVersion: metadata.scope_version || '',
      productId: metadata.product_id || '',
      clientId: metadata.client_id || '',
      approvalReference: metadata.approval_reference || '',
      paidAt: new Date().toISOString(),
      source: 'stripe-webhook'
    })
  });

  const text = await res.text();
  let result = {};
  try { result = text ? JSON.parse(text) : {}; } catch { result = {}; }
  if (!res.ok || result?.success !== true || result.action !== 'record_payment') {
    throw new Error(`Sheets update failed: HTTP ${res.status}; missing success acknowledgement`);
  }
}

function logRejectedFollowUps(results, eventId) {
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(JSON.stringify({ event: 'stripe_follow_up_failed', eventId, taskIndex: index, error: result.reason?.message || 'unknown' }));
    }
  });
}

async function notifyAdamOfNewClient(customer, plan, amountTotal) {
  const { sendEmail } = await import('./utils/email.js');
  const dollars = amountTotal ? `$${(amountTotal / 100).toFixed(0)}` : 'unknown amount';

  await sendEmail({
    to: 'adam@primelocalgrowth.com',
    from: 'Prime Local Growth <adam@primelocalgrowth.com>',
    subject: `New client payment: ${customer.name || customer.email} — ${plan}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
        <div style="background:#0f172a;color:#fff;padding:20px;border-radius:8px 8px 0 0;">
          <h2 style="margin:0;color:#22c55e;">New Client Payment Received</h2>
        </div>
        <div style="background:#fff;padding:20px;border:1px solid #e5e5e5;border-top:none;">
          <p><strong>Name:</strong> ${escapeHtml(customer.name || 'N/A')}</p>
          <p><strong>Email:</strong> <a href="mailto:${escapeHtml(customer.email)}">${escapeHtml(customer.email)}</a></p>
          <p><strong>Plan:</strong> ${escapeHtml(plan)}</p>
          <p><strong>Amount:</strong> ${dollars}</p>
          <p><strong>Time:</strong> ${new Date().toLocaleString()}</p>
          <hr style="margin:16px 0;border:none;border-top:1px solid #e5e5e5;">
          <p style="font-size:13px;color:#666;">Sheets acknowledged the Active Client update. Check delivery records for welcome email and onboarding checklist status.</p>
        </div>
      </div>
    `
  });
}

// Delegates to the shared pricing source so plan names can never drift from
// what the site advertises. Fallback only: an explicit metadata.plan wins.

async function getRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function verifyStripeWebhook(rawBody, sig, secret) {
  // Manual HMAC verification — avoids requiring stripe npm package on Vercel Edge
  const { createHmac, timingSafeEqual } = await import('crypto');

  const parts = sig.split(',').reduce((acc, part) => {
    const [key, val] = part.split('=');
    acc[key] = val;
    return acc;
  }, {});

  const timestamp = parts.t;
  const expectedSig = parts.v1;

  if (!/^\d+$/.test(timestamp || '') || !/^[a-f0-9]{64}$/i.test(expectedSig || '')) throw new Error('Malformed stripe-signature header');

  const tolerance = 300; // 5 minutes
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - parseInt(timestamp)) > tolerance) {
    throw new Error('Timestamp too old — possible replay attack');
  }

  const payload = `${timestamp}.${rawBody}`;
  const hmac = createHmac('sha256', secret).update(payload).digest('hex');

  const hmacBuf = Buffer.from(hmac, 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');
  if (hmacBuf.length !== expectedBuf.length || !timingSafeEqual(hmacBuf, expectedBuf)) {
    throw new Error('Signature mismatch');
  }

  return JSON.parse(rawBody);
}
