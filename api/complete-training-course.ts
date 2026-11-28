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
    const questions = isTachograph ? tachographCourse.assessment : academyAssessments[courseId as keyof typeof academyAssessments] || [];
    if (!course || !questions.length || !Array.isArray(answers) || answers.length !== questions.length) return json(response, 400, { error: 'The assessment answers could not be validated.' });
    const recordRef = adminDb.collection('trainingRecords').doc(`${decoded.uid}_${courseId}`);
    const [assignment, record] = await Promise.all([
      adminDb.collection('assignments').where('driverUid', '==', decoded.uid).get(),
      recordRef.get(),
    ]);
    if (!assignment.docs.some(item => item.data().courseId === courseId) && record.data()?.status !== 'completed') return json(response, 403, { error: 'This course is not assigned to your account.' });
    if (record.data()?.status === 'completed') return json(response, 200, { ok: true, alreadyCompleted: true });

    const correctAnswers = questions.reduce((total, question, index) => {
      if (isTachograph) {
        const submitted = answers[index];
        return total + (submitted?.question === question.question && submitted?.selected === question.options[question.best] ? 1 : 0);
      }
      return total + (answers[index] === question.best ? 1 : 0);
    }, 0);
    const score = Math.round(correctAnswers / questions.length * 100);
    if (correctAnswers < Math.ceil(questions.length * 0.8)) return json(response, 400, { error: 'The assessment has not reached the pass mark.' });
    const needsDeclaration = courseId === 'ctg-tt0004-distracted-driving';
    const finalName = typeof signedName === 'string' ? signedName.trim().replace(/\s+/g, ' ') : '';
    if (needsDeclaration && (finalName.length < 2 || finalName.length > 120 || acknowledged !== true)) return json(response, 400, { error: 'Complete the driver name and acknowledgement before submitting.' });

    const lessonCount = isTachograph ? tachographCourse.lessons.length : course.lessons.length;
    const lessonsDone = record.data()?.completedLessons;
    if (!Array.isArray(lessonsDone) || Array.from({ length: lessonCount }, (_, index) => index).some(index => !lessonsDone.includes(index))) return json(response, 400, { error: 'Complete every learning section before submitting the assessment.' });
    await recordRef.set({
      driverUid: decoded.uid,
      driverName: profile.name || decoded.name || decoded.email || 'Driver',
      courseId,
      courseTitle: isTachograph ? tachographCourse.title : course.title,
      courseVersion: '1.0',
      status: 'completed',
      score,
      totalQuestions: questions.length,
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

