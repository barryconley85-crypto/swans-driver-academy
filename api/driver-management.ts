import { randomInt } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, json, requireManager } from '../server/firebase-admin.js';

const emailDomain = '@drivers.academy.swansapps.co.uk';
const passwordAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@$%';

function temporaryPassword() {
  return Array.from({ length: 16 }, () => passwordAlphabet[randomInt(passwordAlphabet.length)]).join('');
}

function usernameFromName(name: string) {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24);
}

export default async function handler(request: any, response: any) {
  if (request.method !== 'POST') return json(response, 405, { error: 'Method not allowed.' });
  let createdUid: string | undefined;
  try {
    const manager = await requireManager(request);
    const { action, driverId } = request.body || {};

    if (action === 'create' || action === 'provision') {
      const isProvision = action === 'provision';
      const existingSnapshot = isProvision && typeof driverId === 'string' ? await adminDb.collection('drivers').doc(driverId).get() : null;
      const existing = existingSnapshot?.data();
      if (isProvision && (!existingSnapshot?.exists || !existing || existing.active !== true || existing.authUid)) {
        return json(response, 409, { error: 'This register entry is unavailable or already linked.' });
      }
      const name = isProvision ? String(existing?.name || '') : typeof request.body.name === 'string' ? request.body.name.trim().replace(/\s+/g, ' ') : '';
      const depot = isProvision ? String(existing?.depot || '') : typeof request.body.depot === 'string' ? request.body.depot.trim() : '';
      if (name.length < 2 || name.length > 100 || !['Swans', 'Travelmaster', 'Unassigned'].includes(depot)) {
        return json(response, 400, { error: 'Enter a driver name and choose a depot.' });
      }

      const base = isProvision ? String(existing?.username || driverId).trim().toLowerCase() : usernameFromName(name);
      if (!/^[a-z0-9]{2,32}$/.test(base)) return json(response, 400, { error: 'The register entry does not have a valid username.' });
      let username = base;
      let id = isProvision ? String(driverId) : base;
      if (!isProvision) {
        for (let attempt = 0; attempt < 10; attempt++) {
          const suffix = attempt === 0 ? '' : String(randomInt(100, 10000));
          username = `${base.slice(0, 30 - suffix.length)}${suffix}`;
          id = username;
          const [authMatch, driverMatch] = await Promise.all([
            adminAuth.getUserByEmail(username + emailDomain).catch((error: any) => error.code === 'auth/user-not-found' ? null : Promise.reject(error)),
            adminDb.collection('drivers').doc(id).get(),
          ]);
          if (!authMatch && !driverMatch.exists) break;
          username = '';
        }
        if (!username) return json(response, 409, { error: 'Could not generate a unique username. Please retry.' });
      }
      const email = username + emailDomain;
      const existingAuth = await adminAuth.getUserByEmail(email).catch((error: any) => error.code === 'auth/user-not-found' ? null : Promise.reject(error));
      if (existingAuth) return json(response, 409, { error: 'A login already exists for this username. Use Link existing login in the register.' });
      const password = temporaryPassword();
      const authUser = await adminAuth.createUser({ email: username + emailDomain, password, displayName: name, disabled: false });
      createdUid = authUser.uid;
      await adminAuth.setCustomUserClaims(authUser.uid, { mustChangePassword: true });
      const driverData = {
        ...(existing || {}),
        id, name, username, depot, active: true,
        licenceExpiry: '', cpcExpiry: '', tachoExpiry: '', cpcStatus: '', tachoStatus: '', warningReason: '', points: 0,
        authUid: authUser.uid, accountCreatedAt: FieldValue.serverTimestamp(), accountCreatedBy: manager.uid,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      };
      const batch = adminDb.batch();
      if (isProvision) batch.set(adminDb.collection('drivers').doc(id), driverData, { merge: true });
      else batch.create(adminDb.collection('drivers').doc(id), driverData);
      batch.create(adminDb.collection('users').doc(authUser.uid), {
        name, email: username + emailDomain, username, driverId: id, depot,
        role: 'driver', active: true, mustChangePassword: true,
        createdAt: FieldValue.serverTimestamp(), createdBy: manager.uid,
      });
      batch.create(adminDb.collection('auditLog').doc(), {
        action: isProvision ? 'driver_login_created' : 'driver_created', driverId: id, driverUid: authUser.uid,
        createdBy: manager.uid, createdAt: FieldValue.serverTimestamp(),
      });
      try {
        await batch.commit();
      } catch (error) {
        await adminAuth.deleteUser(authUser.uid).catch(() => undefined);
        createdUid = undefined;
        throw error;
      }
      createdUid = undefined;
      return json(response, 201, { ok: true, driver: { id, name, username, depot, active: true, authUid: authUser.uid }, temporaryPassword: password });
    }

    if (!['suspend', 'reactivate'].includes(action) || typeof driverId !== 'string' || !/^[a-z0-9_-]{2,128}$/.test(driverId)) {
      return json(response, 400, { error: 'Choose a valid driver action.' });
    }
    const driverRef = adminDb.collection('drivers').doc(driverId);
    const driverSnapshot = await driverRef.get();
    const driver = driverSnapshot.data();
    if (!driverSnapshot.exists || typeof driver?.authUid !== 'string') return json(response, 404, { error: 'This driver has no linked login.' });
    const userRef = adminDb.collection('users').doc(driver.authUid);
    const userSnapshot = await userRef.get();
    const profile = userSnapshot.data();
    if (!userSnapshot.exists || profile?.role !== 'driver' || profile?.driverId !== driverId) {
      return json(response, 409, { error: 'The linked account does not match this driver record.' });
    }
    const desiredActive = action === 'reactivate';
    const authUser = await adminAuth.getUser(driver.authUid);
    const expectedEmail = typeof driver.username === 'string' ? `${driver.username.trim().toLowerCase()}${emailDomain}` : '';
    if (!expectedEmail || profile?.username !== driver.username || authUser.email?.toLowerCase() !== expectedEmail) {
      return json(response, 409, { error: 'The linked login username does not match this driver record.' });
    }

    if (!desiredActive) {
      // Revoke Firestore access first; if Auth disable fails, the rules still block the account.
      await userRef.update({ active: false, suspendedAt: FieldValue.serverTimestamp(), suspendedBy: manager.uid });
      await driverRef.update({ active: false, updatedAt: FieldValue.serverTimestamp(), updatedBy: manager.uid });
      await adminAuth.updateUser(authUser.uid, { disabled: true });
      await adminAuth.revokeRefreshTokens(authUser.uid);
    } else {
      await userRef.update({ active: true, reactivatedAt: FieldValue.serverTimestamp(), reactivatedBy: manager.uid });
      await driverRef.update({ active: true, updatedAt: FieldValue.serverTimestamp(), updatedBy: manager.uid });
      await adminAuth.updateUser(authUser.uid, { disabled: false });
    }
    await adminDb.collection('auditLog').add({
      action: desiredActive ? 'driver_reactivated' : 'driver_suspended',
      driverId, driverUid: authUser.uid, changedBy: manager.uid, createdAt: FieldValue.serverTimestamp(),
    });
    return json(response, 200, { ok: true, active: desiredActive });
  } catch (error) {
    if (createdUid) await adminAuth.deleteUser(createdUid).catch(() => undefined);
    const message = error instanceof Error ? error.message : '';
    const status = message.includes('authorized') ? 403 : message.includes('Sign in') ? 401 : 500;
    if (status === 500) console.error('Academy driver management request failed.');
    return json(response, status, { error: status === 500 ? 'Could not update the driver account. Check server permissions and try again.' : message });
  }
}

