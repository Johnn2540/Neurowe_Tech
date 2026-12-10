/* public/js/enquire.js — site-wide request / order modal
 *
 * There is no online payment gateway yet, so every "Enrol", "Order" or "Get a
 * quote" action opens this modal. Each request type has its own form, an order
 * summary, and a reference number on success. The visitor can:
 *   • submit in-site       → POST /api/enquiry (Admin → Contacts, + approval queue
 *                            for signed-in learners requesting a paid course)
 *   • send via WhatsApp    → wa.me with a structured, pre-filled request
 *
 * Usage
 *   <button data-enquire="course" data-item="Full Stack Development" data-price="15000"
 *           data-course-id="14">Enrol</button>
 *   NWEnquire.open({ kind:'service', item:'E-commerce store — Growth package', price:'KSh 34,999' })
 *   kind: course | kids | service | general
 */
(function () {
  'use strict';
  if (window.NWEnquire) return;

  var WA_NUMBER = '254769329340';
  var STORE_KEY = 'nw_enquiry_contact';
  var HOURS = 'Mon – Fri, 9:00 am – 6:00 pm EAT';

  function opts_(list) { return list.map(function (v) { return '<option>' + v + '</option>'; }).join(''); }
  var AGES = []; for (var a = 5; a <= 17; a++) AGES.push(String(a));

  /* ── Request types ─────────────────────────────────────────────────────────
     fields: extra inputs rendered under "Request details"
     note:   the free-text box (label, placeholder, required, min length)        */
  var KIND = {
    course: {
      kick: 'Enrolment request', icon: 'fa-graduation-cap', itemLabel: 'Course', priceLabel: 'Programme fee',
      fallbackTitle: 'Course enrolment', cta: 'Submit enrolment request',
      nameLabel: 'Full name',
      fields: [
        { key: 'start', label: 'Preferred start', type: 'select', options: ['As soon as possible', 'Within 2 weeks', 'Next month', 'Just exploring for now'] },
      ],
      note: { label: 'Anything we should know?', optional: true, placeholder: 'e.g. your current level, preferred class times…' },
      okTitle: 'Enrolment request received',
      steps: [
        'We confirm your seat and start date — usually within one business hour.',
        'You receive the payment details and an official invoice on WhatsApp.',
        'Once payment is confirmed, the course unlocks in your account.',
      ],
    },
    kids: {
      kick: 'Kids enrolment request', icon: 'fa-child', itemLabel: 'Programme', priceLabel: 'Programme fee',
      fallbackTitle: 'Kids Coding Academy', cta: 'Submit enrolment request',
      nameLabel: 'Parent / guardian name',
      fields: [
        { key: 'childName', label: "Child's first name", type: 'text', max: 80 },
        { key: 'childAge', label: "Child's age", type: 'select', options: AGES, placeholder: 'Select age' },
        { key: 'schedule', label: 'Preferred schedule', type: 'select', options: ['Weekends', 'Weekday evenings', 'School holiday camp', 'Flexible'], full: true },
      ],
      note: { label: 'Anything we should know?', optional: true, placeholder: "e.g. your child's interests or prior experience…" },
      okTitle: 'Enrolment request received',
      steps: [
        'We confirm the right class level and schedule for your child.',
        'You receive the payment details and an invoice on WhatsApp.',
        "Your child's login and class link are shared before the first lesson.",
      ],
    },
    service: {
      kick: 'Service order', icon: 'fa-briefcase', itemLabel: 'Service', priceLabel: 'Package price',
      fallbackTitle: 'Project request', cta: 'Place order request',
      nameLabel: 'Full name',
      fields: [
        { key: 'company', label: 'Business / organisation', type: 'text', max: 150, optional: true },
        { key: 'timeline', label: 'Timeline', type: 'select', options: ['As soon as possible', 'Within 1 month', '1 – 3 months', 'Flexible'] },
      ],
      note: { label: 'Project brief', min: 20, placeholder: 'What do you need? Goals, key features or pages, and any reference sites…' },
      okTitle: 'Order request received',
      steps: [
        'A project lead reviews your brief and replies within one business hour.',
        'You receive a written scope, timeline and quotation.',
        'Work starts once the scope is approved and the deposit is confirmed.',
      ],
    },
    general: {
      kick: 'Enquiry', icon: 'fa-comments', itemLabel: 'Topic', priceLabel: 'Price',
      fallbackTitle: 'How can we help?', cta: 'Send enquiry',
      nameLabel: 'Full name',
      fields: [
        { key: 'subject', label: 'Subject', type: 'text', max: 150, full: true },
      ],
      note: { label: 'Your message', min: 10, placeholder: 'How can we help?' },
      okTitle: 'Enquiry received',
      steps: [
        'A member of our team replies within one business hour (' + HOURS + ').',
      ],
    },
  };

  var css = '' +
    '.nwq-bg{position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.6);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;visibility:hidden;transition:opacity .2s,visibility .2s}' +
    '.nwq-bg.open{opacity:1;visibility:visible}' +
    '.nwq{width:100%;max-width:500px;max-height:calc(100vh - 32px);overflow:auto;background:#fff;color:#1f2937;border-radius:14px;box-shadow:0 24px 64px rgba(0,0,0,.3);transform:translateY(12px);transition:transform .22s cubic-bezier(.2,.8,.2,1);font-size:14px;line-height:1.45}' +
    '.nwq-bg.open .nwq{transform:none}' +
    '@media(max-width:520px){.nwq-bg{padding:0;align-items:flex-end}.nwq{max-height:94vh;border-radius:16px 16px 0 0}}' +
    '.nwq-hd{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:12px;padding:16px 20px;background:#1c2b4a;color:#fff}' +
    '.nwq-hd-ic{width:38px;height:38px;flex:none;border-radius:10px;background:rgba(255,255,255,.12);display:flex;align-items:center;justify-content:center;font-size:1rem}' +
    '.nwq-kick{display:block;font-size:.7rem;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#cbd5e1}' +
    '.nwq-title{margin:2px 0 0;font-size:1.05rem;font-weight:700;line-height:1.3;color:#fff}' +
    '.nwq-x{margin-left:auto;flex:none;width:34px;height:34px;border-radius:50%;border:0;background:rgba(255,255,255,.12);color:#fff;font-size:.95rem;cursor:pointer;display:flex;align-items:center;justify-content:center}' +
    '.nwq-x:hover{background:rgba(255,255,255,.24)}' +
    '.nwq-bd{padding:18px 20px 20px}' +
    '.nwq-sum{border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;margin-bottom:16px}' +
    '.nwq-sum-row{display:flex;justify-content:space-between;gap:12px;padding:9px 14px;font-size:.84rem;border-top:1px solid #f1f5f9}' +
    '.nwq-sum-row:first-child{border-top:0}' +
    '.nwq-sum-row span{color:#6b7280}' +
    '.nwq-sum-row strong{color:#111827;font-weight:500;text-align:right}' +
    '.nwq-sum-row.price strong{font-weight:700;font-size:.95rem;color:#e05c2a}' +
    '.nwq-sum-row.pay{background:#f8fafc}' +
    '.nwq-sum-row.pay strong{color:#15803d;font-weight:500}' +
    '.nwq-sec{font-size:.72rem;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#6b7280;margin:4px 0 10px}' +
    '.nwq-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}' +
    '.nwq-grid .full{grid-column:1/-1}' +
    '@media(max-width:520px){.nwq-grid{grid-template-columns:1fr}}' +
    '.nwq label{display:block;font-size:.78rem;font-weight:500;color:#374151;margin:0 0 5px}' +
    '.nwq label .opt{color:#9ca3af;font-weight:400}' +
    '.nwq label .req{color:#e05c2a}' +
    '.nwq-f{margin-bottom:12px}' +
    '.nwq input,.nwq select,.nwq textarea{width:100%;box-sizing:border-box;border:1px solid #d1d5db;border-radius:8px;padding:10px 12px;font:inherit;font-size:.9rem;color:#111827;background:#fff;transition:border-color .15s,box-shadow .15s}' +
    '.nwq select{appearance:none;-webkit-appearance:none;background-image:url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'8\'%3E%3Cpath fill=\'%236b7280\' d=\'M1 1l5 5 5-5\'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 12px center;padding-right:32px}' +
    '.nwq textarea{min-height:84px;resize:vertical}' +
    '.nwq input:focus,.nwq select:focus,.nwq textarea:focus{outline:none;border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.14)}' +
    '.nwq .bad{border-color:#dc2626!important;box-shadow:0 0 0 3px rgba(220,38,38,.1)!important}' +
    '.nwq-hp{position:absolute!important;left:-9999px!important;width:1px;height:1px;opacity:0}' +
    '.nwq-err{display:none;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:8px;padding:9px 12px;font-size:.82rem;margin-bottom:12px}' +
    '.nwq-err.show{display:block}' +
    '.nwq-actions{display:grid;gap:8px;margin-top:6px}' +
    '.nwq-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;border:0;border-radius:8px;padding:12px 18px;font:inherit;font-size:.92rem;font-weight:500;cursor:pointer;text-decoration:none;transition:background .15s,opacity .15s}' +
    '.nwq-btn[disabled]{opacity:.65;cursor:wait}' +
    '.nwq-send{background:#e05c2a;color:#fff}' +
    '.nwq-send:hover{background:#c94e20}' +
    '.nwq-wa{background:#fff;color:#128c3e;border:1px solid #25D366}' +
    '.nwq-wa:hover{background:#f0fdf4;color:#128c3e}' +
    '.nwq-wa.solid{background:#25D366;color:#fff;border-color:#25D366}' +
    '.nwq-wa.solid:hover{background:#1ebe5b;color:#fff}' +
    '.nwq-foot{display:flex;align-items:center;justify-content:center;gap:6px;text-align:center;font-size:.74rem;color:#6b7280;margin-top:12px}' +
    '.nwq-ok{display:none}' +
    '.nwq-ok.show{display:block}' +
    '.nwq-ok-top{text-align:center;margin-bottom:16px}' +
    '.nwq-ok-ic{width:56px;height:56px;border-radius:50%;background:#dcfce7;color:#16a34a;display:flex;align-items:center;justify-content:center;font-size:1.4rem;margin:2px auto 10px}' +
    '.nwq-ok h4{margin:0 0 4px;font-size:1.08rem;font-weight:700;color:#111827}' +
    '.nwq-ref{display:inline-block;margin-top:4px;font-size:.8rem;color:#374151;background:#f3f4f6;border-radius:6px;padding:4px 10px}' +
    '.nwq-ref b{font-weight:700;letter-spacing:.03em}' +
    '.nwq-steps{list-style:none;margin:0 0 16px;padding:0;counter-reset:s}' +
    '.nwq-steps li{position:relative;padding:0 0 12px 36px;font-size:.85rem;color:#374151;counter-increment:s}' +
    '.nwq-steps li:before{content:counter(s);position:absolute;left:0;top:-1px;width:24px;height:24px;border-radius:50%;background:#eff6ff;color:#1d4ed8;font-size:.75rem;font-weight:700;display:flex;align-items:center;justify-content:center}' +
    '.nwq-link{display:block;margin:10px auto 0;background:none;border:0;color:#6b7280;font:inherit;font-size:.82rem;cursor:pointer;text-decoration:underline}' +
    /* dark mode */
    'body.dark .nwq,html.dark .nwq,[data-theme="dark"] .nwq{background:#111827;color:#e5e7eb}' +
    'body.dark .nwq input,body.dark .nwq select,body.dark .nwq textarea,html.dark .nwq input,html.dark .nwq select,html.dark .nwq textarea,[data-theme="dark"] .nwq input,[data-theme="dark"] .nwq select,[data-theme="dark"] .nwq textarea{background:#0b1220;border-color:#374151;color:#e5e7eb}' +
    'body.dark .nwq label,html.dark .nwq label,[data-theme="dark"] .nwq label{color:#d1d5db}' +
    'body.dark .nwq-sum,html.dark .nwq-sum,[data-theme="dark"] .nwq-sum{border-color:#374151}' +
    'body.dark .nwq-sum-row,html.dark .nwq-sum-row,[data-theme="dark"] .nwq-sum-row{border-color:#1f2937}' +
    'body.dark .nwq-sum-row strong,body.dark .nwq-ok h4,html.dark .nwq-sum-row strong,html.dark .nwq-ok h4,[data-theme="dark"] .nwq-sum-row strong,[data-theme="dark"] .nwq-ok h4{color:#f9fafb}' +
    'body.dark .nwq-sum-row.pay,html.dark .nwq-sum-row.pay,[data-theme="dark"] .nwq-sum-row.pay{background:#0b1220}' +
    'body.dark .nwq-steps li,body.dark .nwq-ref,html.dark .nwq-steps li,html.dark .nwq-ref,[data-theme="dark"] .nwq-steps li,[data-theme="dark"] .nwq-ref{color:#d1d5db}' +
    'body.dark .nwq-ref,html.dark .nwq-ref,[data-theme="dark"] .nwq-ref{background:#1f2937}' +
    'body.dark .nwq-wa:not(.solid),html.dark .nwq-wa:not(.solid),[data-theme="dark"] .nwq-wa:not(.solid){background:transparent;color:#4ade80}';

  var state = { opts: {}, sent: false, lastFocus: null, ref: '' };
  var el = {};

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function build() {
    if (el.bg) return;
    var style = document.createElement('style');
    style.id = 'nwq-style';
    style.textContent = css;
    document.head.appendChild(style);

    el.bg = document.createElement('div');
    el.bg.className = 'nwq-bg';
    el.bg.setAttribute('role', 'dialog');
    el.bg.setAttribute('aria-modal', 'true');
    el.bg.setAttribute('aria-labelledby', 'nwqTitle');
    el.bg.innerHTML =
      '<div class="nwq">' +
        '<div class="nwq-hd">' +
          '<div class="nwq-hd-ic"><i id="nwqIcon" class="fas fa-comments"></i></div>' +
          '<div><span class="nwq-kick" id="nwqKick"></span><h3 class="nwq-title" id="nwqTitle"></h3></div>' +
          '<button type="button" class="nwq-x" data-nwq-close aria-label="Close"><i class="fas fa-times"></i></button>' +
        '</div>' +
        '<div class="nwq-bd">' +
          '<form id="nwqForm" novalidate>' +
            '<div class="nwq-sum" id="nwqSum"></div>' +
            '<div class="nwq-err" id="nwqErr" role="alert"></div>' +
            '<div class="nwq-sec">Your details</div>' +
            '<div class="nwq-grid">' +
              '<div class="nwq-f full"><label for="nwqName"><span id="nwqNameLbl">Full name</span> <span class="req">*</span></label><input id="nwqName" autocomplete="name" maxlength="150"></div>' +
              '<div class="nwq-f"><label for="nwqPhone">Phone / WhatsApp <span class="req">*</span></label><input id="nwqPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="07XX XXX XXX" maxlength="30"></div>' +
              '<div class="nwq-f"><label for="nwqEmail">Email <span class="opt">(optional)</span></label><input id="nwqEmail" type="email" autocomplete="email" maxlength="255" placeholder="name@example.com"></div>' +
            '</div>' +
            '<div class="nwq-sec">Request details</div>' +
            '<div class="nwq-grid" id="nwqExtra"></div>' +
            '<div class="nwq-f"><label for="nwqMsg" id="nwqMsgLbl"></label><textarea id="nwqMsg" maxlength="3000"></textarea></div>' +
            '<input class="nwq-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
            '<div class="nwq-actions">' +
              '<button type="submit" class="nwq-btn nwq-send" id="nwqSend"><i class="fas fa-paper-plane"></i> <span id="nwqSendTxt"></span></button>' +
              '<a class="nwq-btn nwq-wa" id="nwqWa" href="#" target="_blank" rel="noopener noreferrer"><i class="fab fa-whatsapp"></i> Send via WhatsApp instead</a>' +
            '</div>' +
            '<div class="nwq-foot"><i class="fas fa-lock"></i> Your details are only used to respond to this request · ' + HOURS + '</div>' +
          '</form>' +
          '<div class="nwq-ok" id="nwqOk" aria-live="polite">' +
            '<div class="nwq-ok-top">' +
              '<div class="nwq-ok-ic"><i class="fas fa-check"></i></div>' +
              '<h4 id="nwqOkTitle"></h4>' +
              '<div class="nwq-ref" id="nwqRef"></div>' +
            '</div>' +
            '<div class="nwq-sum" id="nwqOkSum"></div>' +
            '<div class="nwq-sec">What happens next</div>' +
            '<ol class="nwq-steps" id="nwqSteps"></ol>' +
            '<a class="nwq-btn nwq-wa solid" id="nwqWa2" href="#" target="_blank" rel="noopener noreferrer"><i class="fab fa-whatsapp"></i> Get a faster reply on WhatsApp</a>' +
            '<button type="button" class="nwq-link" data-nwq-close>Done</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(el.bg);

    ['Icon', 'Kick', 'Title', 'Sum', 'Form', 'Err', 'Name', 'NameLbl', 'Phone', 'Email', 'Extra', 'Msg', 'MsgLbl',
     'Send', 'SendTxt', 'Wa', 'Wa2', 'Ok', 'OkTitle', 'Ref', 'OkSum', 'Steps']
      .forEach(function (k) { el[k] = $('nwq' + k); });

    el.bg.addEventListener('click', function (e) {
      if (e.target === el.bg || e.target.closest('[data-nwq-close]')) close();
    });
    el.Form.addEventListener('submit', function (e) { e.preventDefault(); submit(); });
    el.Form.addEventListener('input', function (e) { if (e.target.classList) e.target.classList.remove('bad'); updateWa(); });
    el.Form.addEventListener('change', updateWa);
    el.Wa.addEventListener('click', onWhatsApp);
    document.addEventListener('keydown', function (e) {
      if (!el.bg.classList.contains('open')) return;
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') trapFocus(e);
    });
  }

  function trapFocus(e) {
    var f = el.bg.querySelectorAll('button:not([disabled]),a[href],input:not(.nwq-hp),select,textarea');
    var vis = Array.prototype.filter.call(f, function (n) { return n.offsetParent !== null; });
    if (!vis.length) return;
    var first = vis[0], last = vis[vis.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function kind() { return KIND[state.opts.kind] || KIND.general; }

  function renderExtra(k) {
    el.Extra.innerHTML = k.fields.map(function (f) {
      var id = 'nwqX_' + f.key;
      var lbl = '<label for="' + id + '">' + esc(f.label) + (f.optional ? ' <span class="opt">(optional)</span>' : ' <span class="req">*</span>') + '</label>';
      var input = f.type === 'select'
        ? '<select id="' + id + '" data-key="' + f.key + '"><option value="">' + esc(f.placeholder || 'Select…') + '</option>' + opts_(f.options) + '</select>'
        : '<input id="' + id + '" data-key="' + f.key + '" maxlength="' + (f.max || 150) + '">';
      return '<div class="nwq-f' + (f.full ? ' full' : '') + '">' + lbl + input + '</div>';
    }).join('');
    var n = k.note;
    el.MsgLbl.innerHTML = esc(n.label) + (n.optional ? ' <span class="opt">(optional)</span>' : ' <span class="req">*</span>');
    el.Msg.placeholder = n.placeholder || '';
    el.Msg.value = state.opts.message || '';
  }

  function details() {
    var out = {};
    Array.prototype.forEach.call(el.Extra.querySelectorAll('[data-key]'), function (n) {
      var v = (n.value || '').trim(); if (v) out[n.getAttribute('data-key')] = v;
    });
    return out;
  }

  function summaryRows(includeContact) {
    var o = state.opts, k = kind(), rows = [];
    if (o.item) rows.push(['', k.itemLabel, o.item]);
    if (o.price) rows.push(['price', k.priceLabel, o.price]);
    if (includeContact) {
      var d = details();
      k.fields.forEach(function (f) { if (d[f.key]) rows.push(['', f.label, f.key === 'childAge' ? d[f.key] + ' years' : d[f.key]]); });
      rows.push(['', 'Contact', el.Name.value.trim() + ' · ' + el.Phone.value.trim()]);
    }
    if (o.kind !== 'general') rows.push(['pay', 'Payment', 'Arranged with our team — no card needed']);
    return rows.map(function (r) {
      return '<div class="nwq-sum-row ' + r[0] + '"><span>' + esc(r[1]) + '</span><strong>' + esc(r[2]) + '</strong></div>';
    }).join('');
  }

  /* Structured WhatsApp message — reads like a proper order, not a chat line */
  function waText() {
    var o = state.opts, k = kind(), d = details(), L = [];
    L.push('*' + k.kick.toUpperCase() + '*' + (state.ref ? ' — Ref ' + state.ref : ''));
    L.push('');
    if (o.item) L.push(k.itemLabel + ': ' + o.item);
    if (o.price) L.push(k.priceLabel + ': ' + o.price);
    k.fields.forEach(function (f) { if (d[f.key]) L.push(f.label + ': ' + d[f.key]); });
    var msg = el.Msg.value.trim();
    if (msg) { L.push(''); L.push(k.note.label + ':'); L.push(msg); }
    L.push('');
    if (el.Name.value.trim()) L.push((k === KIND.kids ? 'Parent/guardian' : 'Name') + ': ' + el.Name.value.trim());
    if (el.Phone.value.trim()) L.push('Phone: ' + el.Phone.value.trim());
    if (el.Email.value.trim()) L.push('Email: ' + el.Email.value.trim());
    if (L[L.length - 1] === '') L.pop();
    if (!el.Name.value.trim() && !o.item) L.push('Hello NeurowexTech, I would like some assistance.');
    return L.join('\n');
  }
  function waHref() { return 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(waText()); }
  function updateWa() { el.Wa.href = waHref(); el.Wa2.href = waHref(); }

  function showErr(m, field) {
    el.Err.textContent = m; el.Err.classList.add('show');
    if (field) { field.classList.add('bad'); field.focus(); }
  }
  function hideErr() {
    el.Err.classList.remove('show');
    Array.prototype.forEach.call(el.bg.querySelectorAll('.bad'), function (n) { n.classList.remove('bad'); });
  }

  function validate() {
    hideErr();
    var k = kind();
    if (el.Name.value.trim().length < 2) return showErr('Please enter your ' + k.nameLabel.toLowerCase() + '.', el.Name), false;
    var digits = el.Phone.value.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 15) return showErr('Please enter a valid phone / WhatsApp number.', el.Phone), false;
    var em = el.Email.value.trim();
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return showErr('Please check your email address, or leave it blank.', el.Email), false;
    for (var i = 0; i < k.fields.length; i++) {
      var f = k.fields[i], n = $('nwqX_' + f.key);
      if (!f.optional && n && !n.value.trim()) return showErr('Please fill in: ' + f.label + '.', n), false;
    }
    var msgLen = el.Msg.value.trim().length;
    if (!k.note.optional && msgLen < (k.note.min || 1))
      return showErr(k.note.label + ' is too short — a sentence or two helps us respond accurately.', el.Msg), false;
    return true;
  }

  function payload() {
    var o = state.opts;
    return {
      kind: o.kind, item: o.item || '', price: o.price || '', courseId: o.courseId || null,
      name: el.Name.value.trim(), phone: el.Phone.value.trim(), email: el.Email.value.trim(),
      details: details(), message: el.Msg.value.trim(), page: location.pathname,
      website: el.Form.querySelector('.nwq-hp').value,
    };
  }

  function remember() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        name: el.Name.value.trim(), phone: el.Phone.value.trim(), email: el.Email.value.trim() }));
    } catch (e) { /* private mode */ }
  }

  function post(keepalive) {
    return fetch('/api/enquiry', {
      method: 'POST', credentials: 'same-origin', keepalive: !!keepalive,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload()),
    }).then(function (r) { return r.json().catch(function () { return { success: false }; }); });
  }

  function setSending(on) {
    el.Send.disabled = on;
    el.Send.querySelector('i').className = on ? 'fas fa-spinner fa-spin' : 'fas fa-paper-plane';
    el.SendTxt.textContent = on ? 'Submitting…' : kind().cta;
  }

  function showSuccess(d) {
    var k = kind();
    state.ref = (d && d.reference) || '';
    el.OkTitle.textContent = k.okTitle;
    el.Ref.innerHTML = state.ref ? 'Reference <b>' + esc(state.ref) + '</b>' : '';
    el.Ref.style.display = state.ref ? '' : 'none';
    el.OkSum.innerHTML = summaryRows(true);
    var steps = k.steps.slice();
    if (d && d.queued) steps[steps.length - 1] = 'Once payment is confirmed, the course unlocks automatically in your account.';
    el.Steps.innerHTML = steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    updateWa();
    el.Form.style.display = 'none';
    el.Ok.classList.add('show');
    el.bg.querySelector('.nwq').scrollTop = 0;
    el.Wa2.focus();
  }

  function submit() {
    if (!validate()) return;
    remember();
    setSending(true);
    post(false).then(function (d) {
      setSending(false);
      if (d && d.alreadyEnrolled && d.redirect) { location.href = d.redirect; return; }
      if (!d || !d.success) { showErr((d && d.message) || 'We could not submit your request right now. Please send it via WhatsApp instead.'); return; }
      state.sent = true;
      showSuccess(d);
    }).catch(function () {
      setSending(false);
      showErr('Network problem — please send your request via WhatsApp instead.');
    });
  }

  // WhatsApp always works; if the form is complete, also log the request in-site (once).
  function onWhatsApp() {
    updateWa();
    var filled = el.Name.value.trim().length >= 2 && el.Phone.value.replace(/\D/g, '').length >= 9;
    if (filled && !state.sent) {
      state.sent = true;
      remember();
      post(true).catch(function () {});
    }
  }

  function open(opts) {
    build();
    opts = opts || {};
    if (!KIND[opts.kind]) opts.kind = 'general';
    state.opts = opts;
    state.sent = false;
    state.ref = '';
    state.lastFocus = document.activeElement;
    var k = KIND[opts.kind];

    el.Icon.className = 'fas ' + k.icon;
    el.Kick.textContent = k.kick;
    el.Title.textContent = opts.item || k.fallbackTitle;
    el.NameLbl.textContent = k.nameLabel;
    el.Sum.innerHTML = summaryRows(false);
    el.Sum.style.display = (opts.item || opts.price || opts.kind !== 'general') ? '' : 'none';
    renderExtra(k);
    hideErr();
    el.Form.style.display = '';
    el.Ok.classList.remove('show');
    setSending(false);

    try {
      var saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (saved) {
        if (!el.Name.value) el.Name.value = saved.name || '';
        if (!el.Phone.value) el.Phone.value = saved.phone || '';
        if (!el.Email.value) el.Email.value = saved.email || '';
      }
    } catch (e) { /* ignore */ }

    updateWa();
    el.bg.classList.add('open');
    document.documentElement.style.overflow = 'hidden';
    setTimeout(function () {
      var first = !el.Name.value ? el.Name : !el.Phone.value ? el.Phone : (el.Extra.querySelector('[data-key]') || el.Msg);
      first.focus();
    }, 60);
  }

  function close() {
    if (!el.bg) return;
    el.bg.classList.remove('open');
    document.documentElement.style.overflow = '';
    if (state.lastFocus && state.lastFocus.focus) try { state.lastFocus.focus(); } catch (e) {}
  }

  function fmtPrice(p) {
    if (p == null || p === '') return '';
    var n = Number(String(p).replace(/[^\d.]/g, ''));
    if (!isFinite(n) || n <= 0) return String(p);
    return 'KSh ' + Math.round(n).toLocaleString('en-KE');
  }

  // Declarative triggers: <a|button data-enquire="course" data-item=".." data-price="..">
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-enquire]');
    if (!t) return;
    e.preventDefault();
    open({
      kind: t.getAttribute('data-enquire'),
      item: t.getAttribute('data-item') || '',
      price: fmtPrice(t.getAttribute('data-price')),
      courseId: t.getAttribute('data-course-id') ? Number(t.getAttribute('data-course-id')) : null,
      message: t.getAttribute('data-message') || '',
    });
  });

  window.NWEnquire = { open: open, close: close, formatPrice: fmtPrice };
})();
