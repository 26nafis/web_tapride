const store = new Map();

function checkRateLimit(key, maxAttempts, windowMs) {
  const now = Date.now();
  const bucket = store.get(key) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < windowMs);
  store.set(key, bucket);

  if (bucket.timestamps.length >= maxAttempts) {
    const oldest = bucket.timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - bucket.timestamps.length),
    retryAfterSec: 0,
  };
}

function recordRateLimitHit(key, windowMs) {
  const now = Date.now();
  const bucket = store.get(key) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < windowMs);
  bucket.timestamps.push(now);
  store.set(key, bucket);
}

function resetRateLimit(key) {
  store.delete(key);
}

module.exports = { checkRateLimit, recordRateLimitHit, resetRateLimit };
