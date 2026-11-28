const DB_NAME = 'noteshare_offline_db';
const DB_VERSION = 1;
const DOC_STORE = 'documents';
const KEY_STORE = 'crypto_keys';
const DEVICE_KEY_ID = 'device_aes_key';
const OFFLINE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this environment.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(DOC_STORE)) {
        db.createObjectStore(DOC_STORE, { keyPath: 'storageKey' });
      }
      if (!db.objectStoreNames.contains(KEY_STORE)) {
        db.createObjectStore(KEY_STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open offline database.'));
  });
}

function txPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed.'));
  });
}

/**
 * Retrieve or generate a non-extractable AES-256-GCM key stored in IndexedDB.
 * Because extractable=false, the raw key bytes cannot be exported via DevTools.
 */
async function getOrCreateDeviceKey(db) {
  const readTx = db.transaction(KEY_STORE, 'readonly');
  const existing = await reqPromise(readTx.objectStore(KEY_STORE).get(DEVICE_KEY_ID));
  if (existing?.key) {
    return existing.key;
  }

  if (!window.crypto?.subtle) {
    throw new Error('Web Crypto API is required for encrypted offline storage.');
  }

  const key = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  const writeTx = db.transaction(KEY_STORE, 'readwrite');
  writeTx.objectStore(KEY_STORE).put({ id: DEVICE_KEY_ID, key });
  await txPromise(writeTx);

  return key;
}

export function makeStorageKey(type, id) {
  return `${type || 'note'}:${id}`;
}

/**
 * Decrypt a network stream response (?stream=true) using its X-Stream-Key header.
 */
export async function decryptStreamResponse(rawBuffer, streamKeyBase64) {
  if (!streamKeyBase64) {
    return new Uint8Array(rawBuffer);
  }
  if (!window.crypto?.subtle) {
    throw new Error('Secure Web Crypto API is required to decrypt protected documents.');
  }

  const keyBinary = Uint8Array.from(atob(streamKeyBase64), (c) => c.charCodeAt(0));
  const cryptoKey = await window.crypto.subtle.importKey(
    'raw',
    keyBinary,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const iv = new Uint8Array(rawBuffer, 0, 12);
  const ciphertext = new Uint8Array(rawBuffer, 12);
  const decryptedBuffer = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    ciphertext
  );

  return new Uint8Array(decryptedBuffer);
}

/**
 * Fetch an encrypted document from the backend and persist it offline
 * re-encrypted with the device's non-extractable AES-GCM key (30-day expiry).
 */
export async function saveDocumentOffline(note, type = 'note') {
  const id = note._id || note.id;
  if (!id) throw new Error('Invalid document ID.');

  const token = localStorage.getItem('token');
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const endpoint =
    type === 'question-paper'
      ? `/api/question-papers/${id}/view?stream=true`
      : `/api/notes/${id}/view?stream=true`;

  const response = await fetch(endpoint, {
    method: 'GET',
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    throw new Error('Failed to download document for offline reading.');
  }

  const rawBuffer = await response.arrayBuffer();
  const streamKeyBase64 = response.headers.get('X-Stream-Key');
  const pdfBytes = await decryptStreamResponse(rawBuffer, streamKeyBase64);

  const db = await openDatabase();
  try {
    const deviceKey = await getOrCreateDeviceKey(db);
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encryptedPayload = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      deviceKey,
      pdfBytes
    );

    const now = Date.now();
    const record = {
      storageKey: makeStorageKey(type, id),
      id,
      type,
      details: {
        _id: id,
        title: note.title,
        subject: note.subject,
        subjectCode: note.subjectCode,
        description: note.description,
        branch: note.branch,
        year: note.year,
        semester: note.semester,
        examType: note.examType,
        type,
      },
      iv,
      encryptedPayload,
      sizeBytes: pdfBytes.byteLength,
      savedAt: now,
      expiresAt: now + OFFLINE_TTL_MS,
    };

    const tx = db.transaction(DOC_STORE, 'readwrite');
    tx.objectStore(DOC_STORE).put(record);
    await txPromise(tx);

    window.dispatchEvent(new CustomEvent('noteshare-offline-updated'));
    return record;
  } finally {
    db.close();
  }
}

/**
 * Retrieve and decrypt a single offline document. Returns null if missing or expired.
 */
export async function getOfflineDocument(type, id) {
  const db = await openDatabase();
  try {
    const storageKey = makeStorageKey(type, id);
    const readTx = db.transaction(DOC_STORE, 'readonly');
    const record = await reqPromise(readTx.objectStore(DOC_STORE).get(storageKey));

    if (!record) return null;

    if (Date.now() > record.expiresAt) {
      const delTx = db.transaction(DOC_STORE, 'readwrite');
      delTx.objectStore(DOC_STORE).delete(storageKey);
      await txPromise(delTx);
      window.dispatchEvent(new CustomEvent('noteshare-offline-updated'));
      return null;
    }

    const deviceKey = await getOrCreateDeviceKey(db);
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.iv },
      deviceKey,
      record.encryptedPayload
    );

    return {
      details: record.details,
      pdfBytes: new Uint8Array(decrypted),
      savedAt: record.savedAt,
      expiresAt: record.expiresAt,
    };
  } catch (err) {
    console.warn('Failed to load offline document:', err);
    return null;
  } finally {
    db.close();
  }
}

/**
 * Check if a specific document is currently saved offline and unexpired.
 */
export async function isDocumentSavedOffline(type, id) {
  const db = await openDatabase();
  try {
    const storageKey = makeStorageKey(type, id);
    const tx = db.transaction(DOC_STORE, 'readonly');
    const record = await reqPromise(tx.objectStore(DOC_STORE).get(storageKey));
    if (!record) return false;
    if (Date.now() > record.expiresAt) {
      const delTx = db.transaction(DOC_STORE, 'readwrite');
      delTx.objectStore(DOC_STORE).delete(storageKey);
      await txPromise(delTx);
      return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

/**
 * List all non-expired offline documents (optionally filtered by type).
 * Automatically prunes any expired entries.
 */
export async function listOfflineDocuments(filterType = null) {
  const db = await openDatabase();
  try {
    const tx = db.transaction(DOC_STORE, 'readonly');
    const allRecords = await reqPromise(tx.objectStore(DOC_STORE).getAll());
    const now = Date.now();
    const expiredKeys = [];
    const validDocs = [];

    for (const rec of allRecords) {
      if (now > rec.expiresAt) {
        expiredKeys.push(rec.storageKey);
      } else if (!filterType || rec.type === filterType) {
        validDocs.push({
          ...rec.details,
          savedAt: rec.savedAt,
          expiresAt: rec.expiresAt,
          sizeBytes: rec.sizeBytes,
          isOfflineSaved: true,
        });
      }
    }

    if (expiredKeys.length > 0) {
      const delTx = db.transaction(DOC_STORE, 'readwrite');
      const store = delTx.objectStore(DOC_STORE);
      for (const key of expiredKeys) store.delete(key);
      await txPromise(delTx);
    }

    return validDocs.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  } catch (err) {
    console.warn('Failed to list offline documents:', err);
    return [];
  } finally {
    db.close();
  }
}

export async function removeOfflineDocument(type, id) {
  const db = await openDatabase();
  try {
    const tx = db.transaction(DOC_STORE, 'readwrite');
    tx.objectStore(DOC_STORE).delete(makeStorageKey(type, id));
    await txPromise(tx);
    window.dispatchEvent(new CustomEvent('noteshare-offline-updated'));
  } finally {
    db.close();
  }
}

/**
 * Wipe all offline documents and device encryption keys (e.g., on logout).
 */
export async function clearAllOfflineDocuments() {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openDatabase();
    try {
      const tx = db.transaction([DOC_STORE, KEY_STORE], 'readwrite');
      tx.objectStore(DOC_STORE).clear();
      tx.objectStore(KEY_STORE).clear();
      await txPromise(tx);
      window.dispatchEvent(new CustomEvent('noteshare-offline-updated'));
    } finally {
      db.close();
    }
  } catch (err) {
    console.warn('Failed to clear offline documents:', err);
  }
}
