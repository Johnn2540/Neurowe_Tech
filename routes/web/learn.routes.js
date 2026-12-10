// routes/web/learn.routes.js — /learn, /learn/course/:id, /learn/course/:id/dashboard, /my-learning
'use strict';

const { Router }         = require('express');
const { isAuthenticated} = require('../../middleware/auth');
const db                 = require('../../db/postgres');

const router = Router();

// ─── Course catalogue ─────────────────────────────────────────────────────────

router.get('/learn', async (req, res) => {
    try {
        const [coursesR, categoriesR, statsR] = await Promise.all([
            db.query(`
                SELECT c.*,
                       COALESCE(u.username,'NeurowexTech') AS instructor_name,
                       COALESCE((SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id), 0)::int AS enrolled_count,
                       cr.review_average,
                       cr.review_count,
                       COALESCE((SELECT COUNT(cl.id) FROM course_lessons cl
                                 JOIN course_modules cm ON cl.module_id = cm.id
                                 WHERE cm.course_id = c.id), 0)::int AS total_lessons,
                       COALESCE((SELECT COUNT(*) FROM course_modules cm WHERE cm.course_id = c.id), 0)::int AS total_modules
                FROM courses c LEFT JOIN users u ON c.instructor_id = u.id
                LEFT JOIN LATERAL (
                    SELECT ROUND(AVG(r.rating)::numeric, 1) AS review_average,
                           COUNT(r.rating)::int AS review_count
                    FROM course_reviews r WHERE r.course_id = c.id
                ) cr ON true
                WHERE c.published = true
                ORDER BY c.featured DESC, c.created_at DESC
            `),
            db.query(`
                SELECT category, COUNT(*) AS course_count
                FROM courses WHERE published=true AND category IS NOT NULL
                GROUP BY category ORDER BY category
            `),
            db.query(`
                SELECT (SELECT COUNT(*)                   FROM courses    WHERE published=true)                           AS total_courses,
                       (SELECT COUNT(DISTINCT category)   FROM courses    WHERE published=true)                           AS total_categories,
                       (SELECT COUNT(*)                   FROM enrollments)                                               AS total_enrollments,
                       (SELECT COUNT(DISTINCT instructor_id) FROM courses WHERE published=true
                                                                        AND instructor_id IS NOT NULL)                   AS total_instructors
            `),
        ]);

        const formatEnrolled = n => {
            if (n >= 1000) return (Math.floor(n / 100) / 10).toFixed(1).replace(/\.0$/, '') + 'k';
            return String(n);
        };

        const courses = (coursesR.rows || []).map(p => {
            const ec   = parseInt(p.enrolled_count) || 0;
            const tl   = parseInt(p.total_lessons)  || 0;
            const tm   = parseInt(p.total_modules)  || 0;
            const reviewCount = parseInt(p.review_count, 10) || 0;
            const rating = reviewCount ? Number(p.review_average).toFixed(1) : null;
            return {
                ...p,
                title: (p.title || '').replace(/Master thr Logic/gi, 'Master the Logic'),
                rating,
                review_count: reviewCount,
                enrolled_count:   ec,
                total_lessons:    tl,
                total_modules:    tm,
                star_pct:         rating ? Math.round((Number(rating) / 5) * 100) : 0,
                is_popular:       ec >= 50,
                is_free:          parseFloat(p.price) === 0,
                enrolled_label:   formatEnrolled(ec),
            };
        });

        const categories = categoriesR.rows || [];
        const stats      = statsR.rows[0]   || {};
        const freeCourses = courses.filter(c => parseFloat(c.price) === 0);
        const paidCourses = courses.filter(c => parseFloat(c.price) >  0);
        const levelCounts = { beginner:0, intermediate:0, advanced:0 };
        courses.forEach(c => {
            if (c.level) levelCounts[c.level.toLowerCase()] = (levelCounts[c.level.toLowerCase()]||0)+1;
        });

        let userEnrollments = [];
        if (req.session.userId) {
            try {
                const enrollR = await db.query(
                    'SELECT course_id FROM enrollments WHERE user_id=$1', [req.session.userId]
                );
                userEnrollments = enrollR.rows.map(e => e.course_id);
            } catch (e) { console.error('[learn] user enrollment check error:', e.message); }
        }

        return res.render('learn', {
            title: 'NeurowexTech Learn – Practical Skills, Real Results',
            freeCourses, paidCourses, categories, stats,
            featuredCourse:    courses.find(c => c.bestseller) || courses[0] || null,
            beginnerCount:     levelCounts.beginner,
            intermediateCount: levelCounts.intermediate,
            advancedCount:     levelCounts.advanced,
            freeCoursesCount:  freeCourses.length,
            paidCoursesCount:  paidCourses.length,
            userEnrollments,
        });
    } catch (err) {
        console.error('[learn] catalogue error:', err);
        return res.render('learn', {
            title: 'NeurowexTech Learn',
            freeCourses:[], paidCourses:[], categories:[], stats:{}, featuredCourse:null,
            beginnerCount:0, intermediateCount:0, advancedCount:0,
            freeCoursesCount:0, paidCoursesCount:0, userEnrollments:[],
        });
    }
});

// ─── Course detail ────────────────────────────────────────────────────────────

router.get('/learn/course/:id', async (req, res) => {
    try {
        const courseId = parseInt(req.params.id);
        if (isNaN(courseId)) return res.status(404).render('404', { title: 'Course Not Found' });

        const cR = await db.query(`
            SELECT c.*, COALESCE(u.username,'NeurowexTech') AS instructor_name,
                   cr.review_average, cr.review_count,
                   u.email AS instructor_email,
                   COALESCE((SELECT COUNT(*) FROM enrollments e WHERE e.course_id=c.id),0) AS total_enrolled
            FROM courses c LEFT JOIN users u ON c.instructor_id=u.id
            LEFT JOIN LATERAL (
                SELECT ROUND(AVG(r.rating)::numeric, 1) AS review_average,
                       COUNT(r.rating)::int AS review_count
                FROM course_reviews r WHERE r.course_id = c.id
            ) cr ON true
            WHERE c.id=$1 AND c.published=true
        `, [courseId]);
        if (!cR.rows.length) return res.status(404).render('404', { title: 'Course Not Found' });
        const course = {
            ...cR.rows[0],
            title: (cR.rows[0].title || '').replace(/Master thr Logic/gi, 'Master the Logic'),
            rating: parseInt(cR.rows[0].review_count, 10) > 0
                ? Number(cR.rows[0].review_average).toFixed(1)
                : null,
        };

        const modulesR = await db.query(`
            SELECT cm.*,
                   COALESCE(json_agg(
                       json_build_object('id',cl.id,'title',cl.title,'duration',cl.duration,
                           'lesson_order',cl.lesson_order,'is_free',cl.is_free,'video_url',cl.video_url)
                       ORDER BY cl.lesson_order
                   ) FILTER (WHERE cl.id IS NOT NULL),'[]') AS lessons
            FROM course_modules cm LEFT JOIN course_lessons cl ON cm.id=cl.module_id
            WHERE cm.course_id=$1
            GROUP BY cm.id ORDER BY cm.module_order
        `, [courseId]);

        const modules      = modulesR.rows;
        const totalLessons = modules.reduce((s,m)=>s+(m.lessons?.filter(l=>l&&l.id)?.length||0),0);

        let isEnrolled=false, enrollmentProgress=0, enrollmentId=null;
        if (req.session.userId) {
            const eR = await db.query(
                'SELECT id,progress FROM enrollments WHERE user_id=$1 AND course_id=$2',
                [req.session.userId, courseId]
            );
            if (eR.rows.length) {
                isEnrolled=true; enrollmentProgress=eR.rows[0].progress||0; enrollmentId=eR.rows[0].id;
            }
        }

        const relatedR = await db.query(`
            SELECT c.id,c.title,c.category,c.level,c.image_url,c.price,
                   cr.review_average, cr.review_count
            FROM courses c
            LEFT JOIN LATERAL (
                SELECT ROUND(AVG(r.rating)::numeric, 1) AS review_average,
                       COUNT(r.rating)::int AS review_count
                FROM course_reviews r WHERE r.course_id = c.id
            ) cr ON true
            WHERE c.category=$1 AND c.id!=$2 AND c.published=true LIMIT 3
        `, [course.category, courseId]);

        return res.render('course-detail', {
            title: `${course.title} – NeurowexTech Learn`,
            course, modules, totalModules: modules.length, totalLessons, isEnrolled, enrollmentProgress, enrollmentId,
            relatedCourses: (relatedR.rows || []).map(related => {
                const reviewCount = parseInt(related.review_count, 10) || 0;
                const rating = reviewCount ? Number(related.review_average).toFixed(1) : null;
                return {
                    ...related,
                    title: (related.title || '').replace(/Master thr Logic/gi, 'Master the Logic'),
                    rating,
                    review_count: reviewCount,
                };
            }),
        });
    } catch (err) {
        console.error('[learn] course detail error:', err);
        return res.status(500).render('error', { title: 'Error', message: 'Something went wrong. Please try again later.' });
    }
});

// ─── Course dashboard (enrolled users) ───────────────────────────────────────

router.get('/learn/course/:id/dashboard', isAuthenticated, async (req, res) => {
    try {
        const courseId = parseInt(req.params.id);
        const userId   = req.session.userId;
        if (isNaN(courseId)) return res.redirect('/learn');

        const eR = await db.query(`
            SELECT e.*, c.title, c.description, c.image_url, c.category, c.level, c.total_duration
            FROM enrollments e JOIN courses c ON e.course_id=c.id
            WHERE e.user_id=$1 AND e.course_id=$2
        `, [userId, courseId]);
        if (!eR.rows.length) return res.redirect(`/learn/course/${courseId}`);
        const enrollment = eR.rows[0];

        const modulesR = await db.query(`
            SELECT cm.*,
                   COALESCE(json_agg(
                       json_build_object('id',cl.id,'title',cl.title,'content',cl.content,
                           'duration',cl.duration,'lesson_order',cl.lesson_order,'video_url',cl.video_url,
                           'attachment_url',cl.attachment_url,'attachment_name',cl.attachment_name,
                           'completed',COALESCE(ulp.completed,false))
                       ORDER BY cl.lesson_order
                   ) FILTER (WHERE cl.id IS NOT NULL AND COALESCE(cl.is_published,true)=true),'[]') AS lessons
            FROM course_modules cm
            LEFT JOIN course_lessons cl ON cm.id=cl.module_id
            LEFT JOIN user_lesson_progress ulp ON cl.id=ulp.lesson_id AND ulp.user_id=$1
            WHERE cm.course_id=$2
            GROUP BY cm.id ORDER BY cm.module_order
        `, [userId, courseId]);

        const modules = modulesR.rows;
        const allLessons = [];
        modules.forEach(mod => {
            (mod.lessons||[]).forEach(lesson => {
                if (lesson&&lesson.id) allLessons.push({...lesson, moduleTitle:mod.title, moduleId:mod.id});
            });
        });

        const totalLessons     = allLessons.length;
        const completedLessons = allLessons.filter(l=>l.completed).length;
        const progress         = totalLessons>0 ? Math.round((completedLessons/totalLessons)*100) : 0;

        if (progress !== enrollment.progress)
            await db.query('UPDATE enrollments SET progress=$1 WHERE id=$2', [progress, enrollment.id]);

        modules.forEach(mod => {
            const valid = (mod.lessons||[]).filter(l=>l&&l.id);
            mod.totalLessons     = valid.length;
            mod.completedLessons = valid.filter(l=>l.completed).length;
        });

        const currentLesson = allLessons.find(l=>!l.completed) || allLessons[allLessons.length-1];
        const currentIdx    = currentLesson ? allLessons.indexOf(currentLesson) : -1;
        modules.forEach(mod => {
            (mod.lessons||[]).forEach(lesson => {
                lesson.isCurrent = currentLesson ? lesson.id===currentLesson.id : false;
            });
        });

        const currentLessonResources = [];
        if (currentLesson?.attachment_url) {
            const name = currentLesson.attachment_name || 'Download Attachment';
            const ext  = name.split('.').pop().toLowerCase();
            const type = ext === 'pdf' ? 'pdf' : /^(mp4|mov|webm|avi)$/.test(ext) ? 'video' : 'file';
            currentLessonResources.push({ url: currentLesson.attachment_url, title: name, type });
        }

        return res.render('course-dashboard', {
            title:                   `${enrollment.title} – My Learning`,
            courseId,
            courseTitle:             enrollment.title,
            courseLevel:             enrollment.level        || 'All Levels',
            totalDuration:           enrollment.total_duration || 'Self-paced',
            totalModules:            modules.length,
            modules,
            progress,
            completedLessons,
            totalLessons,
            currentLessonId:         currentLesson?.id              ?? null,
            currentLessonTitle:      currentLesson?.title            ?? '',
            currentLessonContent:    currentLesson?.content          ?? '',
            currentVideoUrl:         currentLesson?.video_url        ?? '',
            currentModuleTitle:      currentLesson?.moduleTitle      ?? '',
            currentLessonCompleted:  currentLesson?.completed        ?? false,
            currentLessonResources,
            hasPrevLesson:           currentIdx > 0,
            hasNextLesson:           currentIdx >= 0 && currentIdx < allLessons.length-1,
            enrolledAt:              enrollment.enrolled_at,
        });
    } catch (err) {
        console.error('[learn] course dashboard error:', err);
        return res.status(500).render('error', { title: 'Error', message: 'Something went wrong. Please try again later.' });
    }
});

// ─── My Learning ──────────────────────────────────────────────────────────────

router.get('/my-learning', isAuthenticated, async (req, res) => {
    try {
        const userId = req.session.userId;

        const [enrollR, lessonsR, recR] = await Promise.all([
            db.query(`
                SELECT e.*, c.id AS course_id, c.title, c.category, c.level, c.image_url,
                       c.description, c.total_duration,
                       COALESCE(u.username,'NeurowexTech') AS instructor_name,
                       COALESCE(ls.lesson_count,0)::int AS total_lessons,
                       COALESCE(cl_done.done_count,0)::int AS completed_lessons
                FROM enrollments e JOIN courses c ON e.course_id=c.id
                LEFT JOIN users u ON c.instructor_id=u.id
                LEFT JOIN (
                    SELECT cm.course_id, COUNT(cl.id) AS lesson_count
                    FROM course_lessons cl JOIN course_modules cm ON cl.module_id=cm.id
                    GROUP BY cm.course_id
                ) ls ON c.id=ls.course_id
                LEFT JOIN (
                    SELECT cm.course_id, COUNT(ulp.lesson_id) AS done_count
                    FROM user_lesson_progress ulp
                    JOIN course_lessons cl ON ulp.lesson_id=cl.id
                    JOIN course_modules cm ON cl.module_id=cm.id
                    WHERE ulp.user_id=$1 AND ulp.completed=true
                    GROUP BY cm.course_id
                ) cl_done ON c.id=cl_done.course_id
                WHERE e.user_id=$1 ORDER BY e.enrolled_at DESC
            `, [userId]),
            db.query(`
                SELECT COUNT(*) AS total
                FROM user_lesson_progress ulp
                JOIN course_lessons cl ON ulp.lesson_id=cl.id
                JOIN course_modules cm ON cl.module_id=cm.id
                JOIN enrollments e ON cm.course_id=e.course_id AND e.user_id=$1
                WHERE ulp.user_id=$1 AND ulp.completed=true
            `, [userId]).catch(() => ({ rows: [{ total: 0 }] })),
            db.query(`
                SELECT c.id, c.title, c.category, c.level,
                       cr.review_average AS rating, cr.review_count, c.image_url
                FROM courses c
                LEFT JOIN LATERAL (
                    SELECT ROUND(AVG(r.rating)::numeric, 1) AS review_average,
                           COUNT(r.rating)::int AS review_count
                    FROM course_reviews r WHERE r.course_id = c.id
                ) cr ON true
                WHERE c.published=true
                  AND c.id NOT IN (
                      SELECT course_id FROM enrollments WHERE user_id=$1
                  )
                ORDER BY c.featured DESC, c.rating DESC NULLS LAST, c.created_at DESC
                LIMIT 4
            `, [userId]).catch(() => ({ rows: [] })),
        ]);

        const enrollments       = enrollR.rows || [];
        const totalEnrolled     = enrollments.length;
        const completedCourses  = enrollments.filter(e => parseInt(e.progress) === 100).length;
        const averageProgress   = totalEnrolled > 0
            ? Math.round(enrollments.reduce((s, e) => s + (parseInt(e.progress) || 0), 0) / totalEnrolled)
            : 0;
        const lessonsCompleted  = parseInt(lessonsR.rows[0]?.total) || 0;
        const certificatesEarned = completedCourses;

        return res.render('my-learning', {
            title: 'My Learning – NeurowexTech',
            enrollments,
            recommendedCourses: recR.rows || [],
            stats: { totalEnrolled, averageProgress, lessonsCompleted, certificatesEarned },
        });
    } catch (err) {
        console.error('[learn] my-learning error:', err);
        return res.status(500).render('error', { title: 'Error', message: 'Something went wrong. Please try again later.' });
    }
});

module.exports = router;
