import {initializeApp} from 'firebase/app';
import {GoogleAuthProvider, getAuth, type User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {BatchItem, HistoryItem} from './types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

function sanitizeFirestoreId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 128);
  return cleaned || 'item';
}

export async function syncUserProfileToCloud(user: User, vgLinked: boolean): Promise<void> {
  if (!user.uid || !user.emailVerified) return;
  const userPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/info`;

  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const displayName = (user.displayName || user.email?.split('@')[0] || 'Student').slice(0, 120);
    const photoUrl = (user.photoURL || '').slice(0, 500);

    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        ...(photoUrl ? {photoUrl} : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        ref,
        {
          displayName,
          ...(photoUrl ? {photoUrl} : {}),
          updatedAt: serverTimestamp(),
        },
        {merge: true}
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  try {
    const privRef = doc(db, 'users', user.uid, 'private', 'info');
    await setDoc(
      privRef,
      {
        uid: user.uid,
        email: (user.email || '').slice(0, 200),
        vgLinked: Boolean(vgLinked),
        updatedAt: serverTimestamp(),
      },
      {merge: true}
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

export async function fetchEnrolledBatchesFromCloud(uid: string): Promise<BatchItem[]> {
  if (!uid || !auth.currentUser?.emailVerified) return [];
  const path = `users/${uid}/enrolledBatches`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.batchId || d.id),
        name: String(data.name || 'Study Batch'),
        image: data.image ? String(data.image) : undefined,
        price: data.priceLabel === 'Free' ? 0 : String(data.priceLabel || '0'),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveEnrolledBatchToCloud(uid: string, batch: BatchItem): Promise<void> {
  if (!uid || !auth.currentUser?.emailVerified) return;
  const safeId = sanitizeFirestoreId(batch.id);
  const path = `users/${uid}/enrolledBatches/${safeId}`;
  try {
    const ref = doc(db, 'users', uid, 'enrolledBatches', safeId);
    const snap = await getDoc(ref);
    const priceLabel =
      batch.price == null || batch.price === '' || Number(batch.price) === 0
        ? 'Free'
        : String(batch.price).slice(0, 40);
    const payload = {
      ownerId: uid,
      batchId: safeId,
      name: String(batch.name || 'Study Batch').slice(0, 300),
      ...(batch.image ? {image: String(batch.image).slice(0, 800)} : {}),
      priceLabel,
      updatedAt: serverTimestamp(),
      ...(snap.exists() ? {} : {createdAt: serverTimestamp()}),
    };
    await setDoc(ref, payload, {merge: true});
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteEnrolledBatchFromCloud(uid: string, batchId: string): Promise<void> {
  if (!uid || !auth.currentUser?.emailVerified) return;
  const safeId = sanitizeFirestoreId(batchId);
  const path = `users/${uid}/enrolledBatches/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'enrolledBatches', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchWatchHistoryFromCloud(uid: string): Promise<HistoryItem[]> {
  if (!uid || !auth.currentUser?.emailVerified) return [];
  const path = `users/${uid}/watchHistory`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('watchedAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.itemId || d.id),
        type: (data.itemType as HistoryItem['type']) || 'lecture',
        title: String(data.title || 'Lecture'),
        batchId: String(data.batchId || ''),
        batchName: data.batchName ? String(data.batchName) : undefined,
        subjectId: String(data.subjectId || ''),
        subjectName: data.subjectName ? String(data.subjectName) : undefined,
        chapterId: String(data.chapterId || ''),
        chapterName: data.chapterName ? String(data.chapterName) : undefined,
        lectureId: data.lectureId ? String(data.lectureId) : undefined,
        pdfId: data.pdfId ? String(data.pdfId) : undefined,
        thumbnail: data.thumbnail ? String(data.thumbnail) : undefined,
        watchedAt: Number(data.watchedAt || Date.now()),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveWatchHistoryToCloud(uid: string, entry: HistoryItem): Promise<void> {
  if (!uid || !auth.currentUser?.emailVerified) return;
  const safeId = sanitizeFirestoreId(entry.id);
  const path = `users/${uid}/watchHistory/${safeId}`;
  try {
    const ref = doc(db, 'users', uid, 'watchHistory', safeId);
    await setDoc(
      ref,
      {
        ownerId: uid,
        itemId: safeId,
        itemType: entry.type,
        title: String(entry.title || 'Lecture').slice(0, 300),
        batchId: String(entry.batchId || '').slice(0, 128),
        ...(entry.batchName ? {batchName: String(entry.batchName).slice(0, 300)} : {}),
        ...(entry.subjectId ? {subjectId: String(entry.subjectId).slice(0, 128)} : {}),
        ...(entry.subjectName ? {subjectName: String(entry.subjectName).slice(0, 200)} : {}),
        ...(entry.chapterId ? {chapterId: String(entry.chapterId).slice(0, 128)} : {}),
        ...(entry.chapterName ? {chapterName: String(entry.chapterName).slice(0, 200)} : {}),
        ...(entry.lectureId ? {lectureId: String(entry.lectureId).slice(0, 128)} : {}),
        ...(entry.pdfId ? {pdfId: String(entry.pdfId).slice(0, 128)} : {}),
        ...(entry.thumbnail ? {thumbnail: String(entry.thumbnail).slice(0, 800)} : {}),
        watchedAt: Number(entry.watchedAt || Date.now()),
        updatedAt: serverTimestamp(),
      },
      {merge: true}
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
