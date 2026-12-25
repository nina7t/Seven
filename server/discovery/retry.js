function retryAfterMs(error) {
  const value = error.response?.headers?.['retry-after'];
  if (value == null) return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function withRetry(fn, { maxRetries = 2 } = {}) {
  let retries = 0;

  while (true) {
    try {
      return await fn();
    } catch (error) {
      if (error.response?.status !== 429 || retries >= maxRetries) throw error;

      const retryAfter = retryAfterMs(error);
      const backoff = 750 * (2 ** retries) + Math.floor(Math.random() * 150);
      retries += 1;
      await wait(retryAfter == null ? backoff : retryAfter);
    }
  }
}

// Deezer répond « quota dépassé » (code 4, 50 appels par 5 s) en HTTP 200 :
// withRetry ne le voit pas, il ne gère que 429. Une radio fait une cinquantaine
// d'appels : sans nouvel essai, deux radios lancées ensemble suffisaient à perdre
// les artistes proches, et la radio revenait vide (Sade, 22/12/2026). Les deux
// attentes tiennent dans les 4 s accordées à chaque source ; le hasard évite que
// tous les appels refusés repartent au même instant.
const QUOTA_CODE = 4;
const QUOTA_WAITS_MS = [900, 1800];

/** Corps de la réponse Deezer donnée par `get` ; toujours refusée après deux nouveaux essais, on la rend telle quelle. */
async function withQuotaRetry(get) {
  for (let attempt = 0; ; attempt++) {
    const { data } = await get();
    if (data?.error?.code !== QUOTA_CODE || attempt >= QUOTA_WAITS_MS.length) return data;
    await wait(QUOTA_WAITS_MS[attempt] + Math.random() * 400);
  }
}

module.exports = { withRetry, withQuotaRetry };
