import { adminAuth, adminDb, bearerToken, json } from '../server/firebase-admin.js';

export default async function handler(request: any, response: any) {
  if (request.method !== 'POST') return json(response, 405, { error: 'Method not allowed.' });
  try {
    const token = bearerToken(request);
    if (!token) return json(response, 401, { error: 'Sign in again and retry.' });
    const decoded = await adminAuth.verifyIdToken(token, true);
    const user = await adminAuth.getUser(decoded.uid);
    if (user.customClaims?.mustChangePassword !== true) return json(response, 400, { error: 'No password change is pending.' });
    const profileSnapshot = await adminDb.collection('users').doc(decoded.uid).get();
    const profile = profileSnapshot.data();
    if (!profileSnapshot.exists || profile?.active !== true || profile?.role !== 'driver') {
      return json(response, 403, { error: 'Only an active driver can complete this password change.' });
    }
    const { mustChangePassword: _pending, ...claims } = user.customClaims || {};
    await adminAuth.setCustomUserClaims(decoded.uid, claims);
    return json(response, 200, { ok: true });
  } catch {
    return json(response, 401, { error: 'Could not confirm the password change. Please retry.' });
  }
}
