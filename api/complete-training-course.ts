import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, bearerToken, json } from '../server/firebase-admin.js';
import { academyCourses, academyAssessments } from '../src/academyCatalog.js';
import { tachographCourse } from '../src/tachographCourse.js';

export default async function handler(request: any, response: any) {
  if (request.method !== 'POST') return json(response, 405, { error: 'Method not allowed.' });
  try {
    const token = bearerToken(request);
    if (!token) return json(response, 401, { error: 'Sign in again and retry.' });
    const decoded = await adminAuth.verifyIdToken(token, true);
    const profileSnapshot = await adminDb.collection('users').doc(decoded.uid).get();
    const profile = profileSnapshot.data();
    if (!profileSnapshot.exists || profile?.active !== true || profile?.role !== 'driver') return json(response, 403, { error: 'Only an active driver can complete a course.' });

    const { courseId, answers, signedName, acknowledged } = request.body || {};
    const course = academyCourses.find(item => item.id === courseId);
    const isTachograph = courseId === 'drivers-hours';
    const isTt0004 = courseId === 'ctg-tt0004-distracted-driving';
    const questions = isTachograph ? tachographCourse.assessment : academyAssessments[courseId as keyof typeof academyAssessments] || [];
    const expectedAnswerCount = isTt0004 ? 10 : questions.length;
    if (!course || !questions.length || !Array.isArray(answers) || answers.length !== expectedAnswerCount) return json(response, 400, { error: 'The assessment answers could not be validated.' });
    const recordRef = adminDb.collection('trainingRecords').doc(`${decoded.uid}_${courseId}`);
    const [assignment, record] = await Promise.all([
      adminDb.collection('assignments').where('driverUid', '==', decoded.uid).get(),
      recordRef.get(),
    ]);
    if (!assignment.docs.some(item => item.data().courseId === courseId) && record.data()?.status !== 'completed') return json(response, 403, { error: 'This course is not assigned to your account.' });
    const existingRecord = record.data() || {};
    const currentVersion = course.version || '1.0';
    const sameVersionAlreadyCompleted = existingRecord.status === 'completed' && (existingRecord.courseVersion || '1.0') === currentVersion;
    if (sameVersionAlreadyCompleted) return json(response, 200, { ok: true, alreadyCompleted: true });

    if (isTt0004) {
      const submittedQuestions = answers.map((answer: any) => answer?.question);
      if (submittedQuestions.some((question: unknown) => typeof question !== 'string') || new Set(submittedQuestions).size !== 10) return json(response, 400, { error: 'The assessment question set is invalid.' });
    }
    const correctAnswers = answers.reduce((total: number, submitted: any, index: number) => {
      if (isTachograph || isTt0004) {
        const question = questions.find((item: any) => item.question === submitted?.question);
        return total + (question && submitted?.selected === question.options[question.best] ? 1 : 0);
      }
      return total + (submitted === questions[index].best ? 1 : 0);
    }, 0);
    const score = Math.round(correctAnswers / answers.length * 100);
    const requiredCorrect = isTt0004 ? answers.length : Math.ceil(questions.length * 0.8);
    if (correctAnswers < requiredCorrect) return json(response, 400, { error: 'The assessment has not reached the pass mark.' });
    const needsDeclaration = isTt0004;
    const finalName = typeof signedName === 'string' ? signedName.trim().replace(/\s+/g, ' ') : '';
    if (needsDeclaration && (finalName.length < 2 || finalName.length > 120 || acknowledged !== true)) return json(response, 400, { error: 'Complete the driver name and acknowledgement before submitting.' });

    if (isTt0004 && record.data()?.videoCompleted !== true) return json(response, 400, { error: 'Watch the required video in full before completing the assessment.' });
    const lessonCount = isTachograph ? tachographCourse.lessons.length : course.lessons.length;
    const lessonsDone = record.data()?.completedLessons;
    if (!Array.isArray(lessonsDone) || Array.from({ length: lessonCount }, (_, index) => index).some(index => !lessonsDone.includes(index))) return json(response, 400, { error: 'Complete every learning section before submitting the assessment.' });
    const previousVersionHistory = Array.isArray(existingRecord.previousVersions) ? existingRecord.previousVersions : [];
    const archivePreviousPass = existingRecord.status === 'completed' && (existingRecord.courseVersion || '1.0') !== currentVersion;
    await recordRef.set({
      ...(archivePreviousPass ? { previousVersions: [...previousVersionHistory, { courseVersion: existingRecord.courseVersion || '1.0', score: existingRecord.score ?? null, totalQuestions: existingRecord.totalQuestions ?? null, correctAnswers: existingRecord.correctAnswers ?? null, completedAt: existingRecord.completedAt || null, submittedAt: existingRecord.submittedAt || null }] } : {}),
      driverUid: decoded.uid,
      driverName: profile.name || decoded.name || decoded.email || 'Driver',
      courseId,
      courseTitle: isTachograph ? tachographCourse.title : course.title,
      courseVersion: currentVersion,
      status: 'completed',
      score,
      totalQuestions: answers.length,
      correctAnswers,
      signedName: needsDeclaration ? finalName : (profile.name || decoded.name || decoded.email || 'Driver'),
      acknowledged: needsDeclaration,
      acknowledgedAt: needsDeclaration ? FieldValue.serverTimestamp() : null,
      completedAt: FieldValue.serverTimestamp(),
      submittedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return json(response, 200, { ok: true, score, completedAt: new Date().toISOString() });
  } catch {
    return json(response, 500, { error: 'Could not save the course result. Please retry.' });
  }
}

