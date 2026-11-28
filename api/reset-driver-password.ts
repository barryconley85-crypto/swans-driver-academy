import { adminAuth, adminDb, json, requireManager } from '../server/firebase-admin.js';

export default async function handler(request: any, response: any) {
  if (request.method !== 'POST') return json(response, 405, { error: 'Method not allowed.' });
  try {
    const manager = await requireManager(request);
    const body = request.body || {};
    const driverId = typeof body.driverId === 'string' ? body.driverId : '';
    const temporaryPassword = typeof body.temporaryPassword === 'string' ? body.temporaryPassword : '';
    if (!driverId || driverId.length > 128 || temporaryPassword.length < 10 || temporaryPassword.length > 128) {
      return json(response, 400, { error: 'Enter a valid driver and a password between 10 and 128 characters.' });
    }

    const driverSnapshot = await adminDb.collection('drivers').doc(driverId).get();
    const driver = driverSnapshot.data();
    if (!driverSnapshot.exists || driver?.active !== true || typeof driver.authUid !== 'string' || typeof driver.username !== 'string') {
      return json(response, 404, { error: 'This driver does not have an active linked login.' });
    }

    const target = await adminAuth.getUser(driver.authUid);
    const expectedEmail = `${driver.username.trim().toLowerCase()}@drivers.academy.swansapps.co.uk`;
    if (target.disabled || target.email?.toLowerCase() !== expectedEmail) {
      return json(response, 409, { error: 'The linked login does not match this driver register entry.' });
    }
    const profileSnapshot = await adminDb.collection('users').doc(target.uid).get();
    const profile = profileSnapshot.data();
    if (!profileSnapshot.exists || profile?.active !== true || profile?.role !== 'driver' || profile?.driverId !== driverId || String(profile?.username || '').trim().toLowerCase() !== driver.username.trim().toLowerCase()) {
      return json(response, 409, { error: 'The linked login does not have a matching active driver profile.' });
    }

    const previousClaims = target.customClaims || {};
    await adminAuth.setCustomUserClaims(target.uid, { ...previousClaims, mustChangePassword: true });
    try {
      await adminAuth.updateUser(target.uid, { password: temporaryPassword });
      await adminAuth.revokeRefreshTokens(target.uid);
    } catch (error) {
      await adminAuth.setCustomUserClaims(target.uid, previousClaims).catch(() => undefined);
      throw error;
    }
    console.info('Academy driver password reset', { managerUid: manager.uid, driverId, driverUid: target.uid });
    return json(response, 200, { ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const status = message.includes('authorized') ? 403 : message.includes('Sign in') ? 401 : 500;
    if (status === 500) console.error('Academy password reset failed.');
    return json(response, status, { error: status === 500 ? 'Could not reset the password. Check server setup and try again.' : message });
  }
}
