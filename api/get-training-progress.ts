import { adminAuth, adminDb, bearerToken, json } from '../server/firebase-admin.js';
import { academyCourses } from '../src/academyCatalog.js';

export default async function handler(request: any, response: any) {
  if (request.method !== 'POST') return json(response, 405, { error: 'Method not allowed.' });
  try {
    const token = bearerToken(request);
    if (!token) return json(response, 401, { error: 'Sign in again and retry.' });
    const decoded = await adminAuth.verifyIdToken(token, true);
    const profileSnapshot = await adminDb.collection('users').doc(decoded.uid).get();
    const profile = profileSnapshot.data();
    if (!profileSnapshot.exists || profile?.active !== true || profile?.role !== 'driver') {
      return json(response, 403, { error: 'Only an active driver can view saved course progress.' });
    }

    const { courseId } = request.body || {};
    const course = academyCourses.find(item => item.id === courseId);
    if (!course) return json(response, 400, { error: 'The requested course is not available.' });

    const recordRef = adminDb.collection('trainingRecords').doc(`${decoded.uid}_${courseId}`);
    const [assignments, snapshot] = await Promise.all([
      adminDb.collection('assignments').where('driverUid', '==', decoded.uid).get(),
      recordRef.get(),
    ]);
    const record = snapshot.data();
    if (!assignments.docs.some(item => item.data().courseId === courseId) && record?.status !== 'completed') {
      return json(response, 403, { error: 'This course is not assigned to your account.' });
    }
    if (!snapshot.exists) return json(response, 200, { ok: true, record: null });

    const iso = (value: any) => value?.toDate?.()?.toISOString?.() || null;
    return json(response, 200, {
      ok: true,
      record: {
        completedLessons: Array.isArray(record?.completedLessons) ? record.completedLessons : [],
        courseVersion: typeof record?.courseVersion === 'string' ? record.courseVersion : '1.0',
        status: record?.status || 'in_progress',
        score: typeof record?.score === 'number' ? record.score : null,
        completedAt: iso(record?.completedAt),
        signedName: typeof record?.signedName === 'string' ? record.signedName : '',
        acknowledged: record?.acknowledged === true,
        acknowledgedAt: iso(record?.acknowledgedAt),
      },
    });
  } catch {
    return json(response, 500, { error: 'Could not load saved progress. Please retry.' });
  }
}
