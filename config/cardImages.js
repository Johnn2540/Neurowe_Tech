// config/cardImages.js — guarantees every course / blog / project card has an image
//
// Records in the DB often have no image_url (e.g. blog posts written without a
// cover). Instead of showing an empty grey box, we pick a relevant photo from
// /images based on keywords in the title, name, category and slug.
//
// `cardImageMiddleware` wraps res.render, so every view gets this for free:
// any object passed to a template that has an `image_url` key plus a title or
// name gets a sensible image when its own is missing. Within one list we avoid
// repeating the same picture so grids look varied.
'use strict';

// Ordered: the first matching rules are the most specific.
const RULES = [
    [/\b(kid|kids|teen|teens|child|children|scratch|junior)\b/,            '/images/course-kids.jpg'],
    [/\b(ai|a\.i\.|artificial|machine learning|ml|chatgpt|prompt|gpt)\b/,  '/images/course-ai.jpg'],
    [/\b(cyber|security|hacking|ethical hack)/,                            '/images/cybersecurity.jpg'],
    [/\b(ui\s*\/?\s*ux|ux|figma|prototyp|wirefram)/,                       '/images/uiux-design.jpg'],
    [/\b(photoshop|illustrator|adobe)\b/,                                  '/images/course-photoshop.jpg'],
    [/\bcanva\b/,                                                          '/images/course-canva.jpg'],
    [/\b(graphic|branding|brand|logo|poster)/,                             '/images/graphic-design.jpg'],
    [/\b(javascript|js|typescript)\b/,                                     '/images/course-javascript.jpg'],
    [/\b(full\s*-?\s*stack|backend|back-end|node|react|mern)\b/,           '/images/course-fullstack.jpg'],
    [/\b(seo|search engine|marketing)\b/,                                  '/images/seo-marketing.jpg'],
    [/\b(social media|instagram|tiktok|facebook|content creat)/,           '/images/social-media.jpg'],
    [/\b(analytic|data|dashboard|excel|power bi|business intelligence)/,   '/images/dashboard_analytics.jpg'],
    [/\b(e-?commerce|shop|store|retail)/,                                  '/images/ecommerce.jpg'],
    [/\b(mobile|app|apps|android|ios|flutter)\b/,                          '/images/mobile_app.jpg'],
    [/\b(mvp|startup|launch)\b/,                                           '/images/mvp.jpg'],
    [/\b(cloud|devops|aws|azure|hosting)\b/,                               '/images/cloud_solution.jpg'],
    [/\b(software|custom|off-the-shelf|automation)\b/,                     '/images/image3.jpg'],
    [/\b(develop|web|website|html|css|programming|coding|code|technology|tech)/, '/images/web-development.jpg'],
    [/\b(design)\b/,                                                       '/images/graphic-design.jpg'],
];

// Pinned images for known records, so a post looks the same on every page.
// (Setting image_url in the admin dashboard always takes priority over these.)
const PINNED = {
    'choose-web-vs-mobile':    '/images/mobile_app.jpg',
    'common-dev-mistakes':     '/images/web-development.jpg',
    'custom-vs-off-the-shelf': '/images/image3.jpg',
    '6-week-mvp-process':      '/images/mvp.jpg',
};

// Used when nothing matches, or every match is already used in the list.
const POOL = {
    course:  ['/images/course-placeholder.jpg', '/images/digital-skills.jpg', '/images/image1.jpg', '/images/image2.jpg', '/images/course-webdev.jpg'],
    blog:    ['/images/digital-skills.jpg', '/images/image1.jpg', '/images/image2.jpg', '/images/hero-image.jpg', '/images/web-development.jpg'],
    project: ['/images/web-development.jpg', '/images/dashboard ui.jpg', '/images/image1.jpg', '/images/mvp.jpg'],
};

function kindOf(obj) {
    if ('slug' in obj && ('excerpt' in obj || 'content' in obj)) return 'blog';
    if ('name' in obj && !('title' in obj)) return 'project';
    return 'course';
}

/** Ordered list of candidate images for a record. */
function candidates(obj, kind = kindOf(obj)) {
    const text = [obj.title, obj.name, obj.category, obj.slug, obj.project_type]
        .filter(Boolean).join(' ').toLowerCase().replace(/[-_]/g, ' ');
    const out = [];
    for (const [re, img] of RULES) {
        if (re.test(text) && !out.includes(img)) out.push(img);
    }
    for (const img of POOL[kind] || POOL.course) if (!out.includes(img)) out.push(img);
    return out;
}

/** Best image for one record; `used` (a Set) lets callers avoid repeats. */
function resolveCardImage(obj, used) {
    const pinned = PINNED[String(obj.slug || '').toLowerCase()];
    if (pinned) { if (used) used.add(pinned); return pinned; }
    const list = candidates(obj);
    const pick = (used && list.find(img => !used.has(img))) || list[0];
    if (used) used.add(pick);
    return pick;
}

function isCardRecord(v) {
    return v && typeof v === 'object' && !Array.isArray(v)
        && Object.prototype.hasOwnProperty.call(v, 'image_url')
        && (v.title || v.name);
}

function isPlainObject(v) {
    if (!v || typeof v !== 'object') return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

/** Walks render data and fills empty image_url fields in place. */
function fillCardImages(data, depth = 0, used = null) {
    if (depth > 5 || !data || typeof data !== 'object') return;
    if (Array.isArray(data)) {
        const listUsed = new Set();
        // Keep the images records already have out of the pool first.
        data.forEach(item => { if (isCardRecord(item) && item.image_url) listUsed.add(item.image_url); });
        data.forEach(item => fillCardImages(item, depth + 1, listUsed));
        return;
    }
    if (!isPlainObject(data)) return;
    if (isCardRecord(data) && !String(data.image_url || '').trim()) {
        data.image_url = resolveCardImage(data, used);
    }
    for (const key of Object.keys(data)) {
        const v = data[key];
        if (v && typeof v === 'object' && key !== 'settings' && key !== '_locals') {
            fillCardImages(v, depth + 1, null);
        }
    }
}

function cardImageMiddleware(req, res, next) {
    const render = res.render.bind(res);
    res.render = function (view, options, cb) {
        if (options && typeof options === 'object') {
            try { fillCardImages(options); } catch (err) { console.error('[cardImages]', err.message); }
        }
        return render(view, options, cb);
    };
    next();
}

module.exports = { resolveCardImage, fillCardImages, cardImageMiddleware };
