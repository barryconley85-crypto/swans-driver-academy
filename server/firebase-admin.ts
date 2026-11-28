import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = 'swans-driver-academy';
const credentialJson = process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON;

if (!credentialJson) throw new Error('Server authentication is not configured.');

const credential = JSON.parse(credentialJson);
if (credential.project_id !== projectId) {
  throw new Error('The server credential is not for the Academy project.');
}

const app = getApps()[0] || initializeApp({ credential: cert(credential), projectId });
export const adminAuth = getAuth(app);
export const adminDb = getFirestore(app);

export function bearerToken(request: { headers: Record<string, string | string[] | undefined> }) {
  const raw = request.headers.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] || null;
}

export async function requireManager(request: { headers: Record<string, string | string[] | undefined> }) {
  const token = bearerToken(request);
  if (!token) throw new Error('Sign in again and retry.');
  const decoded = await adminAuth.verifyIdToken(token, true);
  const profile = await adminDb.collection('users').doc(decoded.uid).get();
  const data = profile.data();
  if (!profile.exists || data?.active !== true || !['admin', 'manager'].includes(data?.role)) {
    throw new Error('Your account is not authorized to manage driver accounts.');
  }
  return decoded;
}

export function json(response: { status: (code: number) => { json: (body: unknown) => unknown } }, status: number, body: Record<string, unknown>) {
  return response.status(status).json(body);
}

