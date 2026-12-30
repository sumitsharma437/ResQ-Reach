const entries = new Map();
const pending = new Map();
const MAX_ENTRIES = 300;

const getCached = async (key, ttlMs, fetchData) => {
  const cached = entries.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.value, stale: false };
  }

  if (pending.has(key)) {
    return pending.get(key);
  }

  const request = Promise.resolve()
    .then(fetchData)
    .then((value) => {
      const fetchedAt = new Date().toISOString();
      const entry = {
        value: { ...value, fetchedAt },
        expiresAt: Date.now() + ttlMs,
      };
      entries.delete(key);
      entries.set(key, entry);
      while (entries.size > MAX_ENTRIES) {
        entries.delete(entries.keys().next().value);
      }
      return { ...entry.value, stale: false };
    })
    .catch((error) => {
      if (cached) {
        return { ...cached.value, stale: true };
      }
      throw error;
    })
    .finally(() => pending.delete(key));

  pending.set(key, request);
  return request;
};

module.exports = { getCached };
