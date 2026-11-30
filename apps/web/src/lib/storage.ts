// A localStorage wrapper that never throws: private mode, blocked storage and a full disk all become "nothing" or `false`.
// The only file besides api.ts that may touch a browser global; the global itself is handed in by the caller.

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SafeStorage {
  read(key: string): string | null;
  /** True when the value was stored. */
  write(key: string, value: string): boolean;
  /** True when the call did not throw. */
  remove(key: string): boolean;
}

/** `get` is called on every use, because even looking up `localStorage` can throw when storage is blocked. */
export function safeStorage(get: () => StorageLike | undefined): SafeStorage {
  return {
    read(key) {
      try {
        return get()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    write(key, value) {
      try {
        const storage = get();
        if (storage === undefined) return false;
        storage.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
    remove(key) {
      try {
        const storage = get();
        if (storage === undefined) return false;
        storage.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
  };
}
