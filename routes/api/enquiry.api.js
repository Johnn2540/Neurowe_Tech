// routes/api/enquiry.api.js — POST /api/enquiry
//
// One endpoint for every "Enrol / Get a quote / Book" button on the site while
// there is no online payment gateway. The request is:
//   1. saved to `contacts` (visible in Admin → Contacts), always;
//   2. for a signed-in learner asking about a paid course, also queued in
//      `whatsapp_payments` so the admin can approve & enrol in one click;
//   3. emailed to the team when SMTP is configured.
// The browser then offers to continue the same conversation on WhatsApp.
'use strict';

const { Router }           = require('express');
const rateLimit            = require('express-rate-limit');
const db                   = require('../../db/postgres');
const { sendEnquiryAlert } = require('../../config/mailer');

const router = Router();

const limiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 8,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many requests. Please try again shortly, or chat with us on WhatsApp.' },
    skip: () => process.env.NODE_ENV === 'test',
});

const KINDS = {
    course:  'Course enrolment',
    kids:    'Kids course enrolment',
    service: 'Service order',
    general: 'General enquiry',
};

// Reference prefixes shown to the visitor and in the admin email: NW-ORD-000123
const REF_PREFIX = { course: 'ENR', kids: 'KID', service: 'ORD', general: 'ENQ' };

// Structured fields the modal may send, with the label used in Admin/email.
const DETAIL_FIELDS = {
    start:     'Preferred start',
    childName: "Child's name",
    childAge:  "Child's age",
    schedule:  'Preferred schedule',
    company:   'Business / organisation',
    timeline:  'Timeline',
    subject:   'Subject',
};

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

router.post('/', limiter, async (req, res) => {
    try {
        const b = req.body || {};
        // Honeypot: real visitors never fill this hidden field.
        if (b.website) return res.json({ success: true, message: 'Thank you!' });

        const kind    = KINDS[b.kind] ? b.kind : 'general';
        const name    = clean(b.name, 150);
        const phone   = clean(b.phone, 30);
        const email   = clean(b.email, 255).toLowerCase();
        const item    = clean(b.item, 200);
        const price   = clean(b.price, 40);
        const page    = clean(b.page, 300);
        const message = clean(b.message, 3000);
        const rawDetails = (b.details && typeof b.details === 'object') ? b.details : {};
        const details = Object.keys(DETAIL_FIELDS)
            .map(k => [DETAIL_FIELDS[k], clean(rawDetails[k], 150)])
            .filter(([, v]) => v);
        const company = clean(rawDetails.company, 150);
        const courseId = Number.isInteger(Number(b.courseId)) && Number(b.courseId) > 0 ? Number(b.courseId) : null;

        const errors = [];
        if (name.length < 2) errors.push('Please enter your name');
        const phoneDigits = phone.replace(/\D/g, '');
        if (phoneDigits.length < 9 || phoneDigits.length > 15) errors.push('Please enter a valid phone / WhatsApp number');
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Please enter a valid email or leave it blank');
        if (errors.length) return res.status(400).json({ success: false, message: errors.join('. ') + '.' });

        const kindLabel = KINDS[kind];
        const userId    = req.session?.userId || null;
        const fullMessage = [
            item && `${kindLabel}: ${item}${price ? ` (${price})` : ''}`,
            details.length && details.map(([k, v]) => `${k}: ${v}`).join('\n'),
            message,
            page && `Sent from: ${page}`,
            userId && `Signed-in account id: ${userId}`,
        ].filter(Boolean).join('\n\n');

        const ins = await db.query(
            `INSERT INTO contacts (name,email,phone,project_type,budget,message,company,status,created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,'new', NOW()) RETURNING id`,
            [name, email, phone, item ? `${kindLabel}: ${item}`.slice(0, 200) : kindLabel, price, fullMessage, company]
        );
        const contactId = ins.rows?.[0]?.id;
        const reference = contactId ? `NW-${REF_PREFIX[kind]}-${String(contactId).padStart(6, '0')}` : '';

        // Signed-in learner + real paid course → put it in the admin approval queue.
        let queued = false;
        if (userId && courseId && (kind === 'course' || kind === 'kids')) {
            try {
                const cR = await db.query('SELECT id, price FROM courses WHERE id=$1 AND published=true', [courseId]);
                if (cR.rows.length) {
                    const enrolled = await db.query(
                        'SELECT 1 FROM enrollments WHERE user_id=$1 AND course_id=$2', [userId, courseId]);
                    if (enrolled.rows.length) {
                        return res.json({ success: true, alreadyEnrolled: true,
                            redirect: `/learn/course/${courseId}/dashboard`,
                            message: 'You are already enrolled in this course.' });
                    }
                    const pending = await db.query(
                        "SELECT 1 FROM whatsapp_payments WHERE user_id=$1 AND course_id=$2 AND status='pending'",
                        [userId, courseId]);
                    if (!pending.rows.length) {
                        await db.query(
                            `INSERT INTO whatsapp_payments (user_id,course_id,amount,status,notes)
                             VALUES ($1,$2,$3,'pending',$4)`,
                            [userId, courseId, cR.rows[0].price,
                             `Requested via site${reference ? ` (${reference})` : ''}. Phone: ${phone}`]);
                    }
                    queued = true;
                }
            } catch (err) {
                console.error('[enquiry] queue error:', err.message);
            }
        }

        // Serverless: finish the email before responding, but never block > 4 s.
        await Promise.race([
            sendEnquiryAlert({
                kind: kindLabel, reference, item, price, name, phone, email, page, details,
                message: message || '(no note)',
                accountLabel: userId ? `user #${userId}${req.session.userName ? ` (${req.session.userName})` : ''}` : '',
            }).catch(err => console.error('[enquiry] email error:', err.message)),
            new Promise(r => setTimeout(r, 4000)),
        ]);

        return res.json({
            success: true,
            queued,
            reference,
            message: "Request received! We'll reach you on WhatsApp or phone shortly.",
        });
    } catch (err) {
        console.error('[enquiry] error:', err.message);
        return res.status(500).json({ success: false, message: 'Could not send right now. Please use the WhatsApp button instead.' });
    }
});

module.exports = router;
