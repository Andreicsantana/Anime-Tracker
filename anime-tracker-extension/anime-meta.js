(() => {
  const JIKAN_SEARCH_URL = 'https://api.jikan.moe/v4/anime';
  const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

  function normalizeTitleForSearch(title) {
    if (!title) return title;
    return title.replace(/\bepis[oó]d?ios?\b.*$/i, '').trim();
  }

  function normalizeKey(value) {
    return (value || '')
      .toString()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .trim();
  }

  async function fetchFromJikan(title) {
    try {
      const q = encodeURIComponent(title);
      const response = await fetch(`${JIKAN_SEARCH_URL}?q=${q}&limit=5`);
      if (!response.ok) throw new Error(`search failed ${response.status}`);

      const json = await response.json();
      const results = json.data || [];
      if (!results.length) return null;

      const targetNorm = normalizeKey(title);
      let match = results.find(item => (
        normalizeKey(item.title) === targetNorm ||
        normalizeKey(item.title_english || '') === targetNorm
      ));
      if (!match) match = results[0];

      const detailResponse = await fetch(`${JIKAN_SEARCH_URL}/${match.mal_id}`);
      if (!detailResponse.ok) return match;

      const detailJson = await detailResponse.json();
      return detailJson.data || match;
    } catch (error) {
      console.error('AnimeTracker:Jikan fetch error', error);
      return null;
    }
  }

  function normalizeMeta(meta) {
    if (!meta) return null;

    return {
      _source: 'jikan',
      id: meta.mal_id || meta.id,
      title: meta.title,
      url: meta.url || '',
      mean: meta.score || meta.mean,
      rank: meta.rank,
      popularity: meta.popularity,
      num_episodes: meta.episodes || meta.num_episodes,
      average_episode_duration: meta.duration,
      media_type: meta.type,
      status: meta.status || meta.broadcast?.status,
      start_date: meta.aired?.from || meta.start_date,
      end_date: meta.aired?.to || meta.end_date,
      season: meta.season ? { season: meta.season, year: meta.year } : meta.season,
      broadcast: meta.broadcast,
      genres: meta.genres,
      studios: meta.studios,
      synopsis: meta.synopsis
    };
  }

  async function fetchAnimeMeta(title) {
    const normalizedTitle = normalizeTitleForSearch(title) || title;
    const data = await fetchFromJikan(normalizedTitle);
    if (!data) return null;
    return Object.assign({}, data, { _fetchedAt: Date.now(), _source: 'jikan' });
  }

  function isFreshCache(meta, ttlMs = DEFAULT_CACHE_TTL_MS) {
    if (!meta || !meta._fetchedAt) return false;
    return (Date.now() - meta._fetchedAt) < ttlMs;
  }

  window.AnimeTrackerMeta = {
    fetchAnimeMeta,
    fetchFromJikan,
    isFreshCache,
    normalizeKey,
    normalizeMeta,
    normalizeTitleForSearch
  };
})();
