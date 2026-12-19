import assert from 'node:assert/strict';
import { detectSpam, postedWithoutPage } from '../lib/spam-filter.js';

const flashSale = `This is your official invitation to our exclusive Flash Sale!
Our most popular luxury-inspired bags and precision watches are currently marked down for the next 24 hours only. View the sale items right now at www.decentgears.com.`;
const dataLicense = `Hi Adam,

We're looking to license high quality photos and datasets from small business sites like yours.`;

// real owners must pass
assert.equal(detectSpam({ situation: 'I run an HVAC company in Schertz and customers cannot find us on Google. We are getting outranked by two big franchises.' }), '');
assert.equal(detectSpam({ situation: 'Our site is https://rivera-roofing.example and we only get calls from referrals. What would you fix first?' }), '');
assert.equal(detectSpam({ situation: 'We moved locations last month. Hours and address are wrong on Google. Please help.', formAge: 41000 }), '');
assert.equal(detectSpam({ situation: '', formAge: undefined }), '');

// spam is dropped
assert.equal(detectSpam({ situation: flashSale }), 'sales_pitch');
assert.equal(detectSpam({ situation: dataLicense }), 'sales_pitch');
assert.equal(detectSpam({ situation: 'Need more traffic? We offer SEO and link building. See https://a.example https://b.example https://c.example' }), 'many_links');
assert.equal(detectSpam({ situation: 'We offer lead generation services for contractors' }), 'sales_pitch');
assert.equal(detectSpam({ situation: 'Please help', formAge: 600 }), 'filled_too_fast');
assert.equal(detectSpam({ businessName: 'Best deals www.spam.example' }), 'link_in_name');
assert.equal(detectSpam({ businessName: 'Irving Capital', phone: '(518) 201-8296' }), 'blocked_phone');
assert.equal(detectSpam({ businessName: 'Irving Capital', phone: '' }), 'blocked_business');
assert.equal(detectSpam({ situation: 'Hello, Broadtrade Group invites your quotation for the products and services in our RFQ. Priority Items: 5, 8, 15, 22 & 25.' }), 'sales_pitch');

// Dec 2026 spam that got past the filter, taken from the lead sheet
const familyOffice = `Hi,

My family office is looking for one internet marketing agency to partner with this year, and you came up because you do internet marketing.

Not a pitch, just seeing if it's worth a conversation. Who's the right person to talk to about it?`;
const privateBacking = `Hey, do you guys still do internet marketing?

We're being really flexible right now on private backing for internet marketing agencies, working capital or a backup line of credit, without giving up any equity.`;
assert.equal(detectSpam({ situation: familyOffice }), 'sales_pitch');
assert.equal(detectSpam({ situation: privateBacking }), 'sales_pitch');
assert.equal(detectSpam({ situation: 'Hey, do you guys still do internet marketing? Who is the right person to talk to?' }), 'sales_pitch');
assert.equal(detectSpam({ email: 'carolyn.taylor@team.nevinyorke.co', situation: 'Quick question for the owner.' }), 'spam_sender');
assert.equal(detectSpam({ email: 'virginia.collins@tl.hollowgate.co' }), 'spam_sender');
assert.equal(detectSpam({ situation: 'I am a freelance designer offering affordable white-label creative support for marketing agencies.' }), 'sales_pitch');
assert.equal(detectSpam({ situation: 'Using Reddit I use a network of my own accounts to recommend your brand.' }), 'sales_pitch');
assert.equal(detectSpam({ situation: 'Broadtrade Group invites your quotation for the products in our RFQ.' }), 'sales_pitch');
assert.equal(detectSpam({ situation: 'The $150,000,000 Jackpot https://telegra.ph/Win-a-jackpot' }), 'sales_pitch');
assert.equal(detectSpam({ situation: 'Главная задача процедуры безопасно прервать запой' }), 'foreign_script');

// real owners still pass the new rules
assert.equal(detectSpam({ email: 'willytech@hotmail.com', businessName: 'WillyTech LLC', situation: '' }), '');
assert.equal(detectSpam({ email: 'owner@riverateam.co', situation: 'We are a family-owned roofing company in Cibolo.' }), '');
assert.equal(detectSpam({ email: 'levi@coolboyz.net', situation: 'We post in a private Facebook group and get a request for quote now and then, but Google never calls.' }), '');
assert.equal(detectSpam({ situation: 'Necesito más clientes en Schertz. Mi perfil de Google no aparece.' }), '');

// posts made straight to the API, with no page, are dropped; every real form sends one
assert.equal(postedWithoutPage({}), true);
assert.equal(postedWithoutPage({ pagePath: '', pageUrl: '  ' }), true);
assert.equal(postedWithoutPage({ pagePath: '/free-visibility-audit' }), false);
assert.equal(postedWithoutPage({ pageUrl: 'https://www.primelocalgrowth.com/contact' }), false);

console.log('PASS spam filter: real owner notes pass, flash sales, data-licensing pitches, link dumps and instant posts, private-backing pitches, agency vendors, scam links, blocked spammers and page-less API posts are dropped.');
