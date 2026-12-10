#!/usr/bin/env node
// scripts/optimize-images.js — shrink site images for fast page loads
//
// Usage:  npm run images:optimize            (backs up originals to ../neurowex-image-originals)
//         node scripts/optimize-images.js --backup <dir>
//
// • Every JPG/PNG in views/images larger than MAX_BYTES is resized to at most
//   MAX_WIDTH px wide and re-encoded (mozjpeg for JPG, palette PNG for PNG).
//   Files are rewritten in place so existing <img src> paths keep working.
// • Generates the derived assets the templates reference (social share images
//   and the course placeholder) from existing photos when they are missing.
// • Safe to re-run: already-small files are skipped.
'use strict';

const fs    = require('fs');
const path  = require('path');
const sharp = require('sharp');
sharp.cache(false); // never hold file handles — Windows/OneDrive locks them

const IMG_DIR   = path.join(__dirname, '..', 'views', 'images');
const MAX_WIDTH = 1600;
const MAX_BYTES = 350 * 1024;

const argBackup = process.argv.indexOf('--backup');
const BACKUP_DIR = argBackup > -1
    ? path.resolve(process.argv[argBackup + 1])
    : path.resolve(__dirname, '..', '..', 'neurowex-image-originals');

// target file → [source file, width, height]
const DERIVED = {
    'og-home.jpg':            ['hero-image.jpg',     1200, 630],
    'og-learn.jpg':           ['digital-skills.jpg', 1200, 630],
    'og-kids.jpg':            ['course-kids.jpg',    1200, 630],
    'course-placeholder.jpg': ['course-webdev.jpg',  1200, 675],
};

const kb = n => `${Math.round(n / 1024)} KB`;

async function optimizeOne(file) {
    const full = path.join(IMG_DIR, file);
    const before = fs.statSync(full).size;
    if (before <= MAX_BYTES) return null;

    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const backup = path.join(BACKUP_DIR, file);
    if (!fs.existsSync(backup)) fs.copyFileSync(full, backup);

    const isPng = /\.png$/i.test(file);
    let pipeline = sharp(fs.readFileSync(full)).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true });
    pipeline = isPng
        ? pipeline.png({ palette: true, quality: 82, compressionLevel: 9, effort: 8 })
        : pipeline.jpeg({ quality: 76, mozjpeg: true, progressive: true });

    const buf = await pipeline.toBuffer();
    if (buf.length >= before) return null;
    fs.writeFileSync(full, buf);
    return { file, before, after: buf.length };
}

async function makeDerived() {
    const made = [];
    for (const [target, [src, w, h]] of Object.entries(DERIVED)) {
        const out = path.join(IMG_DIR, target);
        if (fs.existsSync(out)) continue;
        const input = path.join(IMG_DIR, src);
        if (!fs.existsSync(input)) { console.warn(`  ! source missing for ${target}: ${src}`); continue; }
        await sharp(input).rotate()
            .resize(w, h, { fit: 'cover', position: 'attention' })
            .jpeg({ quality: 78, mozjpeg: true, progressive: true })
            .toFile(out);
        made.push(`${target} (${w}×${h} from ${src})`);
    }
    return made;
}

(async () => {
    const files = fs.readdirSync(IMG_DIR).filter(f => /\.(jpe?g|png)$/i.test(f));
    let saved = 0;
    for (const f of files) {
        try {
            const r = await optimizeOne(f);
            if (r) {
                saved += r.before - r.after;
                console.log(`  ✓ ${r.file.padEnd(28)} ${kb(r.before).padStart(9)} → ${kb(r.after)}`);
            }
        } catch (err) {
            console.error(`  ✗ ${f}: ${err.message}`);
        }
    }
    const derived = await makeDerived();
    derived.forEach(d => console.log(`  + ${d}`));
    console.log(`\nSaved ${(saved / 1048576).toFixed(1)} MB. Originals backed up to ${BACKUP_DIR}`);
})();
