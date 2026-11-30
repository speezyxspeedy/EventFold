import type { EventFoldProject, ProjectBundle } from '../../types';
import { ProjectBundleSchema } from '../events/schema';

const DB_NAME = 'eventfold_local_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';

const PREF_THEME_KEY = 'eventfold:theme';
const PREF_ACTIVE_PROJECT_KEY = 'eventfold:activeProjectId';

export class StoragePersistenceError extends Error {
  public readonly isQuotaExceeded: boolean;
  public readonly cause?: unknown;

  constructor(message: string, isQuotaExceeded = false, cause?: unknown) {
    super(message);
    this.name = 'StoragePersistenceError';
    this.isQuotaExceeded = isQuotaExceeded;
    this.cause = cause;
  }
}

function classifyIdbError(err: unknown, context: string): StoragePersistenceError {
  const domErr = err as { name?: string; message?: string } | undefined;
  const isQuota =
    domErr?.name === 'QuotaExceededError' ||
    domErr?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    (domErr?.message?.toLowerCase().includes('quota') ?? false);

  if (isQuota) {
    return new StoragePersistenceError(
      `Browser IndexedDB storage quota exceeded while ${context}. Export and remove large unused projects to free local storage.`,
      true,
      err
    );
  }
  return new StoragePersistenceError(
    `IndexedDB failure while ${context}: ${domErr?.message || String(err)}`,
    false,
    err
  );
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(
        new StoragePersistenceError(
          'IndexedDB is not available in this browser environment.',
          false
        )
      );
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(classifyIdbError(request.error, 'opening database'));
  });
}

export async function loadAllProjects(): Promise<EventFoldProject[]> {
  const db = await openDatabase();
  try {
    return await new Promise<EventFoldProject[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result as EventFoldProject[]) || [];
        list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        resolve(list);
      };
      req.onerror = () => reject(classifyIdbError(req.error, 'loading projects'));
    });
  } finally {
    db.close();
  }
}

export async function saveProjectToDb(project: EventFoldProject): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.put(project);

      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(classifyIdbError(tx.error ?? req.error, `saving project "${project.name}"`));
      tx.onerror = () =>
        reject(classifyIdbError(tx.error ?? req.error, `saving project "${project.name}"`));
      req.onerror = () =>
        reject(classifyIdbError(req.error, `writing project "${project.name}"`));
    });
  } finally {
    db.close();
  }
}

export async function deleteProjectFromDb(projectId: string): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(classifyIdbError(tx.error ?? req.error, 'deleting project'));
      tx.onerror = () => reject(classifyIdbError(tx.error ?? req.error, 'deleting project'));
      req.onerror = () => reject(classifyIdbError(req.error, 'deleting project'));
    });
  } finally {
    db.close();
  }
}

export async function clearAllProjectsFromDb(): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(classifyIdbError(tx.error, 'clearing projects'));
    });
  } finally {
    db.close();
  }
}

export function parseProjectBundleJson(rawJson: string): {
  bundle?: ProjectBundle;
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson);
    const result = ProjectBundleSchema.safeParse(parsed);
    if (!result.success) {
      return {
        error: `Corrupt or unsupported project bundle: ${result.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`,
      };
    }
    return { bundle: result.data as unknown as ProjectBundle };
  } catch (err) {
    return {
      error: `Invalid JSON in project bundle: ${(err as Error).message}`,
    };
  }
}

export function getStoredTheme(): 'dark' | 'light' {
  try {
    const val = localStorage.getItem(PREF_THEME_KEY);
    return val === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function setStoredTheme(theme: 'dark' | 'light'): void {
  try {
    localStorage.setItem(PREF_THEME_KEY, theme);
  } catch {
    // Small preference failure should not crash app
  }
}

export function getStoredActiveProjectId(): string | null {
  try {
    return localStorage.getItem(PREF_ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setStoredActiveProjectId(projectId: string | null): void {
  try {
    if (projectId) {
      localStorage.setItem(PREF_ACTIVE_PROJECT_KEY, projectId);
    } else {
      localStorage.removeItem(PREF_ACTIVE_PROJECT_KEY);
    }
  } catch {
    // Ignore localStorage unavailability
  }
}
