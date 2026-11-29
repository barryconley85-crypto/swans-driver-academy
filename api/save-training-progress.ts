import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, bearerToken, json } from '../server/firebase-admin.js';
import { academyCourses } from '../src/academyCatalog.js';
import { tachographCourse } from '../src/tachographCourse.js';

export default async function handler(request: any, response: any) {
  if (request.method !== 'POST') return json(response, 405, { error: 'Method not allowed.' });
  try {
    const token = bearerToken(request);
    if (!token) return json(response, 401, { error: 'Sign in again and retry.' });
    const decoded = await adminAuth.verifyIdToken(token, true);
    const profileSnapshot = await adminDb.collection('users').doc(decoded.uid).get();
    const profile = profileSnapshot.data();
    if (!profileSnapshot.exists || profile?.active !== true || profile?.role !== 'driver') return json(response, 403, { error: 'Only an active driver can save course progress.' });

    const { courseId, completedLessons, signedName, acknowledged, videoCompleted } = request.body || {};
    const course = academyCourses.find(item => item.id === courseId);
    const lessonCount = courseId === 'drivers-hours' ? tachographCourse.lessons.length : course?.lessons.length || 0;
    if (!course || !Array.isArray(completedLessons) || completedLessons.length > lessonCount || completedLessons.some((item: unknown) => !Number.isInteger(item) || (item as number) < 0 || (item as number) >= lessonCount)) {
      return json(response, 400, { error: 'The course progress could not be validated.' });
    }
    const uniqueLessons = [...new Set(completedLessons as number[])].sort((a, b) => a - b);
    if (courseId === 'ctg-tt0004-distracted-driving' && uniqueLessons.includes(0) && videoCompleted !== true) return json(response, 400, { error: 'Watch the required video in full before completing the first section.' });
    if (uniqueLessons.some((lesson, index) => lesson !== index)) return json(response, 400, { error: 'Complete course sections in order.' });
    const [assignment, priorRecord] = await Promise.all([
      adminDb.collection('assignments').where('driverUid', '==', decoded.uid).get(),
      adminDb.collection('trainingRecords').doc(`${decoded.uid}_${courseId}`).get(),
    ]);
    if (!assignment.docs.some(item => item.data().courseId === courseId) && priorRecord.data()?.status !== 'completed') return json(response, 403, { error: 'This course is not assigned to your account.' });
    const recordRef = adminDb.collection('trainingRecords').doc(`${decoded.uid}_${courseId}`);
    const existing = priorRecord.data() || {};
    const currentVersion = course.version || '1.0';
    const sameVersion = (existing.courseVersion || '1.0') === currentVersion;
    const previousVersionHistory = Array.isArray(existing.previousVersions) ? existing.previousVersions : [];
    const archivePreviousPass = existing.status === 'completed' && !sameVersion;
    await recordRef.set({
      ...(archivePreviousPass ? { previousVersions: [...previousVersionHistory, { courseVersion: existing.courseVersion || '1.0', score: existing.score ?? null, totalQuestions: existing.totalQuestions ?? null, correctAnswers: existing.correctAnswers ?? null, completedAt: existing.completedAt || null, submittedAt: existing.submittedAt || null }] } : {}),
      driverUid: decoded.uid,
      driverName: profile.name || decoded.name || decoded.email || 'Driver',
      courseId,
      courseTitle: courseId === 'drivers-hours' ? tachographCourse.title : course.title,
      courseVersion: currentVersion,
      completedLessons: uniqueLessons,
      status: sameVersion && existing.status === 'completed' ? 'completed' : 'in_progress',
      ...(courseId === 'ctg-tt0004-distracted-driving' ? {
        signedName: typeof signedName === 'string' ? signedName.trim().slice(0, 120) : '',
        acknowledged: acknowledged === true,
        acknowledgedAt: acknowledged === true ? FieldValue.serverTimestamp() : null,
        videoCompleted: videoCompleted === true || existing.videoCompleted === true,
      } : {}),
      ...(sameVersion && existing.status === 'completed' ? {} : { updatedAt: FieldValue.serverTimestamp() }),
    }, { merge: true });
    return json(response, 200, { ok: true, completedLessons: uniqueLessons, completed: sameVersion && existing.status === 'completed' });
  } catch {
    return json(response, 500, { error: 'Could not save course progress. Please retry.' });
  }
}

