// app.js — NeurowexTech Express application
'use strict';

require('dotenv').config();

const express     = require('express');
const path        = require('path');
const helmet      = require('helmet');
const rateLimit   = require('express-rate-limit');
const compression = require('compression');

// ── Validate critical imports BEFORE using them ───────────────────────────────
const { runStartupMigrations } = require('./config/database');
const sessionMiddleware        = require('./config/session');
const { setupHandlebars }      = require('./config/handlebars');
const templateLocals           = require('./middleware/templateLocals');
const { cardImageMiddleware }  = require('./config/cardImages');
const {
    apiJsonHeader,
    apiJsonSyntaxError,
    apiErrorHandler,
    apiNotFound,
    notFound,
    globalErrorHandler,
} = require('./middleware/errorHandler');
const routes = require('./routes/index');

// Fail fast with a clear message rather than a cryptic Express crash later
const required = { sessionMiddleware, templateLocals, apiJsonHeader,
                   apiErrorHandler, notFound, globalErrorHandler, routes };
for (const [name, val] of Object.entries(required)) {
    if (typeof val !== 'function') {
        throw new Error(`[app] "${name}" must be a function but got ${typeof val}. Check its module export.`);
    }
}

// ── App ───────────────────────────────────────────────────────────────────────
const app = express();

// Trust Vercel's reverse proxy so req.protocol returns 'https' and
// req.ip reflects the real client IP (needed for rate limiting + email links)
app.set('trust proxy', 1);

// ── Compression (gzip) — must be first middleware ─────────────────────────────
app.use(compression({
    level: 6,
    threshold: 1024,
    filter: (req, res) => {
        if (req.headers['x-no-compression']) return false;
        return compression.filter(req, res);
    },
}));

// ── Static files ──────────────────────────────────────────────────────────────
// Immutable cache for hashed assets (JS/CSS); 1 day for images; no-cache for SW/manifest
app.use(express.static(path.join(__dirname, 'public'), {
    etag:         true,
    lastModified: true,
    setHeaders(res, filePath) {
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.js' || ext === '.css') {
            res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
        } else if (ext === '.json' || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        } else if (['.png','.jpg','.jpeg','.webp','.gif','.svg','.ico','.woff','.woff2'].includes(ext)) {
            res.setHeader('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
        }
    },
}));
app.use('/images', express.static(path.join(__dirname, 'views', 'images'), {
    etag: true,
    setHeaders(res) {
        res.setHeader('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
    },
}));

// ── PWA head injection ────────────────────────────────────────────────────────
// All views are standalone HTML (layout:false); inject PWA tags into every
// HTML response so the manifest and theme-color are present on every page.
const PWA_HEAD = [
    '<link rel="manifest" href="/manifest.json">',
    '<meta name="theme-color" content="#1c2b4a">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
    '<meta name="apple-mobile-web-app-title" content="NeurowexTech">',
    '<link rel="apple-touch-icon" href="/images/logo.png">',
].join('\n    ');

// Site-wide typography (Roboto). Appended last in <head> so it overrides each view's own fonts.
const TYPE_HEAD = [
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Roboto:ital,wght@0,300;0,400;0,500;0,700;0,900;1,400;1,500&display=swap">',
    '<link rel="stylesheet" id="nw-typography" href="/css/typography.css?v=2">',
    '<link rel="stylesheet" id="nw-ux" href="/css/ux.css?v=1">',
].join('\n    ');

// Image safety net: any <img> without its own onerror handler that fails to load
// is swapped for its data-fallback (or a local placeholder) instead of showing a
// broken-image icon. Runs in the capture phase so it sees every image error.
const IMG_GUARD = '<script id="nw-img-guard">window.addEventListener("error",function(e){var t=e.target;'
    + 'if(!t||t.tagName!=="IMG"||t.hasAttribute("onerror")||t.dataset.nwFb)return;t.dataset.nwFb="1";'
    + 't.src=t.getAttribute("data-fallback")||"/images/course-placeholder.jpg";},true);</script>';

app.use((req, res, next) => {
    const _send = res.send.bind(res);
    res.send = function (body) {
        const ct = res.getHeader('Content-Type') || '';
        // res.render() calls send() before Express sets Content-Type, so an unset type counts as HTML.
        // Some views omit </head> and <body> (browsers infer them). Then inject right after
        // the opening <head> tag instead — typography.css uses !important, so order doesn't matter.
        if (typeof body === 'string' && (!ct || String(ct).includes('html'))) {
            let inject = '';
            if (!body.includes('rel="manifest"')) inject += `    ${PWA_HEAD}\n`;
            if (!body.includes('nw-img-guard'))   inject += `    ${IMG_GUARD}\n`;
            if (!body.includes('nw-typography'))  inject += `    ${TYPE_HEAD}\n`;
            if (inject) {
                if (body.includes('</head>')) body = body.replace('</head>', `${inject}</head>`);
                else body = body.replace(/<head(\s[^>]*)?>/i, m => `${m}\n${inject}`);
            }
        }
        return _send(body);
    };
    next();
});

// ── Body parsing ──────────────────────────────────────────────────────────────
// 200 kb covers the largest legitimate API payload (lesson content with base64 thumbnails).
// File uploads go through multer/Cloudinary — they never hit this limit.
app.use(express.urlencoded({ extended: true, limit: '200kb' }));
app.use(express.json({ limit: '200kb' }));

// ── Security headers (Helmet + CSP) ──────────────────────────────────────────
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc:     ["'self'"],
            scriptSrc: [
                "'self'",
                "'unsafe-inline'",          // HBS templates embed inline scripts
                'https://cdnjs.cloudflare.com',
                'https://cdn.jsdelivr.net',
                'https://www.youtube.com',
                'https://s.ytimg.com',
                'https://www.googletagmanager.com',
                'https://www.google-analytics.com',
                'https://accounts.google.com',
            ],
            styleSrc: [
                "'self'",
                "'unsafe-inline'",
                'https://fonts.googleapis.com',
                'https://cdnjs.cloudflare.com',
                'https://cdn.jsdelivr.net',
            ],
            fontSrc: [
                "'self'",
                'https://fonts.gstatic.com',
                'https://cdnjs.cloudflare.com',
            ],
            imgSrc: [
                "'self'",
                'data:',
                'blob:',
                'https://res.cloudinary.com',
                'https://*.cloudinary.com',
                'https://i.ytimg.com',
                'https://lh3.googleusercontent.com',
                'https://www.google-analytics.com',
                'https://www.googletagmanager.com',
            ],
            connectSrc: [
                "'self'",
                'https://www.google-analytics.com',
                'https://accounts.google.com',
            ],
            frameSrc: [
                "'self'",
                'https://www.youtube.com',
                'https://www.youtube-nocookie.com',
                'https://accounts.google.com',
            ],
            "script-src-attr": ["'unsafe-inline'"], // allow inline onclick handlers (HBS templates)
            objectSrc:      ["'none'"],     // no Flash/plugins
            baseUri:        ["'self'"],     // blocks base-tag hijacking
            formAction:     ["'self'"],     // forms only submit to own origin
            frameAncestors: ["'self'"],     // prevents clickjacking
            upgradeInsecureRequests: [],
        },
    },
    // Keep all other Helmet defaults (HSTS, X-Frame-Options, etc.)
    crossOriginEmbedderPolicy: false,       // YouTube embeds need this off
}));

// ── Auth rate limiting ────────────────────────────────────────────────────────
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15-minute window
    max: 20,                   // max 20 attempts per window per IP
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many requests, please try again in 15 minutes.' },
    skip: () => process.env.NODE_ENV === 'test',
});
app.use('/api/login',                authLimiter);
app.use('/api/register',             authLimiter);
app.use('/api/auth',                 authLimiter);
app.use('/api/forgot-password',      authLimiter);
app.use('/api/resend-verification',  authLimiter);

// Enrollment rate limit — prevents spam enrollments and progress manipulation
const enrollLimiter = rateLimit({
    windowMs: 60 * 1000,  // 1-minute window
    max: 10,              // 10 enrollment/lesson actions per minute per IP
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many requests. Please slow down.' },
    skip: () => process.env.NODE_ENV === 'test',
});
app.use('/api/enroll',               enrollLimiter);
app.use('/api/lesson',               enrollLimiter);

// ── CSRF origin-check — blocks cross-site POST/PUT/PATCH/DELETE from foreign origins ──
// Complements sameSite:'lax' cookies; exempt routes that receive server-to-server calls.
const CSRF_EXEMPT = ['/api/mpesa/callback', '/api/auth/google'];
app.use((req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    if (!req.path.startsWith('/api/')) return next();
    if (CSRF_EXEMPT.some(p => req.path.startsWith(p))) return next();

    const origin  = req.headers.origin;
    const referer = req.headers.referer;

    // Server-to-server calls (no browser headers) — allow
    if (!origin && !referer) return next();

    // Derive the expected host from the request
    const proto = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const host  = req.headers['x-forwarded-host'] || req.headers.host || '';

    if (origin) {
        try {
            const { origin: reqOrigin } = new URL(`${proto}://${host}`);
            if (origin !== reqOrigin) {
                console.warn(`[CSRF] blocked ${req.method} ${req.path} — origin "${origin}" != "${reqOrigin}"`);
                return res.status(403).json({ success: false, message: 'Forbidden' });
            }
        } catch (_) { /* malformed host — let session auth handle it */ }
    }
    next();
});

// ── Request logging (dev only) ────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'production') {
    app.use((req, res, next) => {
        console.log(`${req.method} ${req.url}`);
        next();
    });
}

// ── Session ───────────────────────────────────────────────────────────────────
app.use(sessionMiddleware);

// ── View engine (Handlebars) ──────────────────────────────────────────────────
setupHandlebars(app);

// ── Template locals — injected into every render ──────────────────────────────
app.use(templateLocals);

// ── Card images — fills a relevant photo into any course/blog/project without one
app.use(cardImageMiddleware);

// ── API JSON header (runs before routes so API errors are always JSON) ─────────
app.use(apiJsonHeader);

// ── Utility routes ────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
    res.json({
        status:    'OK',
        timestamp: new Date().toISOString(),
        uptime:    process.uptime(),
        env:       process.env.NODE_ENV || 'development',
    });
});

app.get('/test-auth', (req, res) => {
    res.json({
        sessionExists:   !!req.session,
        userId:          req.session?.userId,
        userRole:        req.session?.userRole,
        isAuthenticated: !!req.session?.userId,
    });
});

if (process.env.NODE_ENV !== 'production') {
    app.get('/debug/env', (req, res) => {
        res.json({
            googleClientId:   process.env.GOOGLE_CLIENT_ID ? '✅ Set' : '❌ Missing',
            nodeEnv:          process.env.NODE_ENV,
            hasSessionSecret: !!process.env.SESSION_SECRET,
        });
    });
}

// ── Application routes ────────────────────────────────────────────────────────
app.use('/', routes);

// ── Error handlers — must come after all routes ───────────────────────────────
app.use(apiJsonSyntaxError);
app.use(apiErrorHandler);
app.use(apiNotFound);
app.use(notFound);
app.use(globalErrorHandler);

module.exports = app;