/**
 * TTL cache of promises with a size cap. Caching the promise (not the value) means concurrent
 * requests for the same key share one upstream call. Failures are evicted, never cached.
 */
export function createCache<V>(ttlMs: number, maxEntries = 500) {
  const store = new Map<string, { value: Promise<V>; expires: number }>();

  return {
    get(key: string, load: () => Promise<V>, now = Date.now()): Promise<V> {
      const hit = store.get(key);
      if (hit && hit.expires > now) return hit.value;
      store.delete(key);
      // ponytail: FIFO eviction (Map keeps insertion order); switch to true LRU if hit rates matter.
      if (store.size >= maxEntries) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      const value = load();
      store.set(key, { value, expires: now + ttlMs });
      value.catch(() => {
        if (store.get(key)?.value === value) store.delete(key);
      });
      return value;
    },
    get size() {
      return store.size;
    },
  };
}
