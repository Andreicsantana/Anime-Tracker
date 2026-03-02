document.addEventListener('DOMContentLoaded', () => {
  const metaApi = window.AnimeTrackerMeta;
  if (!metaApi) return;

  const themeToggle = document.getElementById('theme-toggle');
  const sunIcon = themeToggle.querySelector('.sun-icon');
  const moonIcon = themeToggle.querySelector('.moon-icon');

  const list = document.getElementById('fav-list');
  const searchInput = document.getElementById('search-input');
  const favCount = document.getElementById('fav-count');
  const noResults = document.getElementById('no-results');
  const prevBtn = document.getElementById('prev-page');
  const nextBtn = document.getElementById('next-page');
  const pageInfo = document.getElementById('page-info');

  const statusMap = {
    finished_airing: 'Finalizado',
    currently_airing: 'Em andamento',
    not_yet_aired: 'Ainda não estreou',
    finished: 'Finalizado',
    currentlyairing: 'Em andamento',
    notyetaired: 'Ainda não estreou'
  };

  const dayMap = {
    monday: 'segunda-feira',
    tuesday: 'terça-feira',
    wednesday: 'quarta-feira',
    thursday: 'quinta-feira',
    friday: 'sexta-feira',
    saturday: 'sábado',
    sunday: 'domingo'
  };

  const weekdayIndexMap = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6
  };

  let favorites = [];
  let filteredFavs = [];
  let currentPage = 1;
  const itemsPerPage = 20;

  function applyTheme(theme) {
    if (theme === 'dark') {
      document.body.classList.add('dark-mode');
      sunIcon.style.display = 'none';
      moonIcon.style.display = 'block';
      return;
    }

    document.body.classList.remove('dark-mode');
    sunIcon.style.display = 'block';
    moonIcon.style.display = 'none';
  }

  function getLocal(keys) {
    return new Promise(resolve => chrome.storage.local.get(keys, resolve));
  }

  function setLocal(payload) {
    return new Promise(resolve => chrome.storage.local.set(payload, resolve));
  }

  function normalizeStatus(status) {
    return (status || '').toString().toLowerCase().replace(/[^a-z]+/g, '');
  }

  function getStatusLabel(status) {
    const key = normalizeStatus(status);
    return statusMap[key] || status || 'Sem status';
  }

  function getBroadcastDay(meta) {
    return (meta?.broadcast?.day || meta?.broadcast?.day_of_the_week || '').toString().trim();
  }

  function getBroadcastDayLabel(meta) {
    const day = getBroadcastDay(meta);
    if (!day) return 'Sem dia definido';
    const normalized = day.toLowerCase();
    return dayMap[normalized] || day;
  }

  function safeDate(value) {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    date.setHours(12, 0, 0, 0);
    return date;
  }

  function alignStartDateWithBroadcastDay(startDate, broadcastDay) {
    const start = safeDate(startDate);
    if (!start) return null;

    const targetWeekday = weekdayIndexMap[(broadcastDay || '').toLowerCase()];
    if (targetWeekday === undefined) return start;

    const diff = (targetWeekday - start.getDay() + 7) % 7;
    const aligned = new Date(start);
    aligned.setDate(aligned.getDate() + diff);
    return aligned;
  }

  function calculateAvailableEpisodes(meta) {
    if (!meta) return null;

    const totalEpisodesNumber = Number(meta.num_episodes);
    const hasTotalEpisodes = Number.isFinite(totalEpisodesNumber) && totalEpisodesNumber > 0;
    const totalEpisodes = hasTotalEpisodes ? totalEpisodesNumber : null;

    const statusKey = normalizeStatus(meta.status);
    if (statusKey === 'notyetaired') return 0;
    if (statusKey === 'finishedairing' && totalEpisodes !== null) return totalEpisodes;

    const broadcastDay = getBroadcastDay(meta);
    const firstEpisodeDate = alignStartDateWithBroadcastDay(meta.start_date, broadcastDay);
    if (!firstEpisodeDate) return totalEpisodes;

    const now = new Date();
    now.setHours(12, 0, 0, 0);
    if (now < firstEpisodeDate) return 0;

    const diffMs = now.getTime() - firstEpisodeDate.getTime();
    const weeksSinceFirstEpisode = Math.floor(diffMs / (7 * 24 * 60 * 60 * 1000));
    const currentlyAvailable = Math.max(0, weeksSinceFirstEpisode + 1);

    if (totalEpisodes !== null) return Math.min(currentlyAvailable, totalEpisodes);
    return currentlyAvailable;
  }

  function buildProgress(data, normalizedMeta) {
    const watchedEpisodes = (data.vistos || []).length;
    const availableEpisodes = calculateAvailableEpisodes(normalizedMeta);

    if (!Number.isFinite(availableEpisodes) || availableEpisodes < 0) {
      return {
        label: `${watchedEpisodes}`,
        percent: 0,
        isComplete: false
      };
    }

    const safeAvailable = Math.max(0, availableEpisodes);
    const safeWatched = Math.min(watchedEpisodes, safeAvailable);
    const percent = safeAvailable > 0 ? Math.min(100, Math.round((safeWatched / safeAvailable) * 100)) : 0;

    return {
      label: `${safeWatched}/${safeAvailable}`,
      percent,
      isComplete: safeAvailable > 0 && safeWatched >= safeAvailable
    };
  }

  async function fetchAndSaveMetaFor(name) {
    const res = await getLocal(['animes']);
    const animes = res.animes || {};

    const meta = await metaApi.fetchAnimeMeta(name);
    if (!meta) return null;

    if (!animes[name]) animes[name] = { vistos: [], favorito: false, url: '', image: null };
    animes[name].meta = meta;
    await setLocal({ animes });
    return meta;
  }

  function createMetaLine(svgPath, label, value) {
    const line = document.createElement('div');
    line.className = 'fav-meta-line';
    line.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor">${svgPath}</svg><span class="fav-meta-label">${label}</span><span class="fav-meta-value">${value}</span>`;
    return line;
  }

  function renderFavorites() {
    list.innerHTML = '';

    const totalPages = Math.ceil(filteredFavs.length / itemsPerPage);
    const start = (currentPage - 1) * itemsPerPage;
    const end = start + itemsPerPage;
    const pageItems = filteredFavs.slice(start, end);

    if (!filteredFavs.length) {
      noResults.style.display = 'block';
      list.style.display = 'none';
      favCount.textContent = '';
    } else {
      noResults.style.display = 'none';
      list.style.display = 'block';
      favCount.textContent = `${filteredFavs.length} anime${filteredFavs.length !== 1 ? 's' : ''} favoritado${filteredFavs.length !== 1 ? 's' : ''}`;

      pageItems.forEach(([name, data]) => {
        const li = document.createElement('li');
        li.className = 'fav-item';

        if (data.image) {
          const img = document.createElement('img');
          img.src = data.image;
          img.alt = name;
          img.className = 'fav-thumb';
          li.appendChild(img);
        }

        const contentDiv = document.createElement('div');
        contentDiv.className = 'fav-item-content';

        const a = document.createElement('a');
        a.textContent = name;
        a.href = data.url || '#';
        a.target = '_blank';
        contentDiv.appendChild(a);

        const metaDiv = document.createElement('div');
        metaDiv.className = 'fav-meta';

        const normalizedMeta = data.meta ? metaApi.normalizeMeta(data.meta) : null;
        const progress = buildProgress(data, normalizedMeta);

        metaDiv.appendChild(createMetaLine('<path d="M12 5c-7 0-11 6.5-11 7s4 7 11 7 11-6.5 11-7-4-7-11-7zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10z"/><circle cx="12" cy="12" r="2.5"/>', 'Episódios assistidos:', progress.label));
        metaDiv.appendChild(createMetaLine('<circle cx="12" cy="12" r="10" opacity="0.2"/><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 15h-2v-2h2zm0-4h-2V7h2z"/>', 'Status:', getStatusLabel(normalizedMeta?.status)));
        metaDiv.appendChild(createMetaLine('<path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/>', 'Dia de lançamento:', getBroadcastDayLabel(normalizedMeta)));

        const progressRow = document.createElement('div');
        progressRow.className = 'fav-progress';
        const progressLabel = document.createElement('span');
        progressLabel.className = 'fav-meta-label';
        progressRow.appendChild(progressLabel);

        const bar = document.createElement('div');
        bar.className = 'progress-bar';
        const fill = document.createElement('span');
        fill.style.width = `${progress.percent}%`;
        bar.appendChild(fill);
        progressRow.appendChild(bar);

        metaDiv.appendChild(progressRow);

        contentDiv.appendChild(metaDiv);
        li.appendChild(contentDiv);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'fav-item-actions';

        const removeBtn = document.createElement('button');
        removeBtn.className = 'remove-btn';
        removeBtn.title = 'Remover dos favoritos';
        removeBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';
        removeBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const res = await getLocal(['animes']);
          const animesObj = res.animes || {};
          if (!animesObj[name]) return;

          animesObj[name].favorito = false;
          await setLocal({ animes: animesObj });
          favorites = favorites.filter(([animeName]) => animeName !== name);
          filterFavorites(searchInput.value);
        });

        actionsDiv.appendChild(removeBtn);
        li.appendChild(actionsDiv);
        list.appendChild(li);
      });
    }

    prevBtn.disabled = currentPage === 1;
    nextBtn.disabled = currentPage >= totalPages || totalPages === 0;
    pageInfo.textContent = totalPages > 0 ? `Página ${currentPage} de ${totalPages}` : '';
  }

  function filterFavorites(query) {
    const q = query.toLowerCase().trim();
    filteredFavs = q ? favorites.filter(([name]) => name.toLowerCase().includes(q)) : favorites;
    currentPage = 1;
    renderFavorites();
  }

  async function loadFavorites() {
    const res = await getLocal(['animes']);
    const animes = res.animes || {};
    favorites = Object.entries(animes).filter(([_, data]) => data.favorito);
    filteredFavs = favorites;
    renderFavorites();
  }

  async function refreshIncompleteFavoritesOnOpen() {
    const res = await getLocal(['animes']);
    const animes = res.animes || {};
    const entries = Object.entries(animes).filter(([_, data]) => data.favorito);

    for (const [name, data] of entries) {
      const normalizedMeta = data.meta ? metaApi.normalizeMeta(data.meta) : null;
      const progress = buildProgress(data, normalizedMeta);
      const needsUpdate = !normalizedMeta || !progress.isComplete;

      if (needsUpdate) {
        try {
          await fetchAndSaveMetaFor(name);
        } catch (e) {}
      }
    }

    await loadFavorites();
  }

  themeToggle.addEventListener('click', () => {
    const isDark = document.body.classList.contains('dark-mode');
    const newTheme = isDark ? 'light' : 'dark';
    applyTheme(newTheme);
    chrome.storage.local.set({ theme: newTheme });
  });

  searchInput.addEventListener('input', e => filterFavorites(e.target.value));

  prevBtn.addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage -= 1;
      renderFavorites();
    }
  });

  nextBtn.addEventListener('click', () => {
    const totalPages = Math.ceil(filteredFavs.length / itemsPerPage);
    if (currentPage < totalPages) {
      currentPage += 1;
      renderFavorites();
    }
  });

  chrome.storage.local.get(['theme'], async res => {
    let theme = res.theme;
    if (!theme) {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      theme = prefersDark ? 'dark' : 'light';
    }

    applyTheme(theme);
    await loadFavorites();
    await refreshIncompleteFavoritesOnOpen();
  });
});
