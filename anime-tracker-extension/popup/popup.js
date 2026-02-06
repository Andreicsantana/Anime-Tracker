document.addEventListener('DOMContentLoaded', () => {
  const themeToggle = document.getElementById('theme-toggle');
  const sunIcon = themeToggle.querySelector('.sun-icon');
  const moonIcon = themeToggle.querySelector('.moon-icon');
  const settingsToggle = document.getElementById('settings-toggle');
  const settingsPanel = document.getElementById('settings-panel');
  const malClientInput = document.getElementById('mal-client-id');
  const saveSettingsBtn = document.getElementById('save-settings');
  const settingsStatus = document.getElementById('settings-status');
  const refreshAllBtn = document.getElementById('refresh-all');

  function applyTheme(theme) {
    if (theme === 'dark') {
      document.body.classList.add('dark-mode');
      sunIcon.style.display = 'none';
      moonIcon.style.display = 'block';
    } else {
      document.body.classList.remove('dark-mode');
      sunIcon.style.display = 'block';
      moonIcon.style.display = 'none';
    }
  }

  chrome.storage.local.get(['theme'], res => {
    let theme = res.theme;
    if (!theme) {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      theme = prefersDark ? 'dark' : 'light';
    }
    applyTheme(theme);
  });

  themeToggle.addEventListener('click', () => {
    const isDark = document.body.classList.contains('dark-mode');
    const newTheme = isDark ? 'light' : 'dark';
    applyTheme(newTheme);
    chrome.storage.local.set({ theme: newTheme });
  });

  function setSettingsStatus(message, isError) {
    settingsStatus.textContent = message;
    settingsStatus.style.color = isError ? '#ef4444' : '';
  }

  settingsToggle.addEventListener('click', () => {
    settingsPanel.classList.toggle('is-open');
    settingsPanel.setAttribute('aria-hidden', settingsPanel.classList.contains('is-open') ? 'false' : 'true');
  });

  chrome.storage.local.get(['malClientId'], res => {
    if (res.malClientId) {
      malClientInput.value = res.malClientId;
      setSettingsStatus('Client ID carregado.', false);
    } else {
      setSettingsStatus('Adicione um Client ID para usar a API oficial.', true);
    }
  });

  saveSettingsBtn.addEventListener('click', () => {
    const value = malClientInput.value.trim();
    chrome.storage.local.set({ malClientId: value }, () => {
      if (value) {
        setSettingsStatus('Client ID salvo. A atualização usará a API oficial.', false);
      } else {
        setSettingsStatus('Client ID removido. Usando fallback Jikan.', true);
      }
    });
  });

  function normalizeTitleForSearch(t) {
    if (!t) return t;
    return t.replace(/\bepis[oó]d?ios?\b.*$/i, '').trim();
  }

  function normalizeKey(t) {
    return (t || '')
      .toString()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .trim();
  }

  function buildMalHeaders(clientId) {
    return clientId ? { 'X-MAL-CLIENT-ID': clientId } : {};
  }

  async function fetchFromMyAnimeList(title, clientId) {
    if (!clientId) return null;
    try {
      const q = encodeURIComponent(title);
      const fields = [
        'alternative_titles',
        'mean',
        'rank',
        'popularity',
        'num_episodes',
        'average_episode_duration',
        'start_date',
        'end_date',
        'season',
        'broadcast',
        'media_type',
        'status',
        'genres',
        'studios',
        'synopsis'
      ].join(',');
      const res = await fetch(`https://api.myanimelist.net/v2/anime?q=${q}&limit=5&fields=${fields}`, {
        headers: buildMalHeaders(clientId)
      });
      if (!res.ok) throw new Error('search failed ' + res.status);
      const json = await res.json();
      const results = json.data || [];
      if (!results.length) return null;

      const targetNorm = normalizeKey(title);
      const match = results.find(({ node }) => {
        const alt = node.alternative_titles || {};
        const variants = [node.title, alt.en, alt.ja, ...(alt.synonyms || [])].filter(Boolean);
        return variants.some(v => normalizeKey(v) === targetNorm);
      }) || results[0];

      const detailRes = await fetch(`https://api.myanimelist.net/v2/anime/${match.node.id}?fields=${fields}`, {
        headers: buildMalHeaders(clientId)
      });
      if (!detailRes.ok) return match.node;
      const detailJson = await detailRes.json();
      return detailJson;
    } catch (e) {
      console.error('Popup:MAL fetch error', e);
      return null;
    }
  }

  async function fetchFromJikan(title) {
    try {
      const q = encodeURIComponent(title);
      const res = await fetch(`https://api.jikan.moe/v4/anime?q=${q}&limit=5`);
      if (!res.ok) throw new Error('search failed ' + res.status);
      const json = await res.json();
      const results = json.data || [];
      if (!results || results.length === 0) return null;

      const norm = s => (s || '').toString().toLowerCase().replace(/[^a-z0-9]+/g, '').trim();
      const targetNorm = norm(title);
      let match = results.find(x => norm(x.title) === targetNorm || norm(x.title_english || '') === targetNorm);
      if (!match) match = results[0];

      const detailRes = await fetch(`https://api.jikan.moe/v4/anime/${match.mal_id}`);
      if (!detailRes.ok) return match;
      const detailJson = await detailRes.json();
      return detailJson.data || match;
    } catch (e) {
      console.error('Popup:Jikan fetch error', e);
      return null;
    }
  }

  function normalizeMeta(meta) {
    if (!meta) return null;
    if (meta._source === 'mal' || (meta.id && meta.media_type)) {
      return {
        _source: 'mal',
        id: meta.id,
        title: meta.title,
        url: meta.url || (meta.id ? `https://myanimelist.net/anime/${meta.id}` : ''),
        mean: meta.mean,
        rank: meta.rank,
        popularity: meta.popularity,
        num_episodes: meta.num_episodes,
        average_episode_duration: meta.average_episode_duration,
        media_type: meta.media_type,
        status: meta.status,
        start_date: meta.start_date,
        end_date: meta.end_date,
        season: meta.season,
        broadcast: meta.broadcast,
        genres: meta.genres,
        studios: meta.studios,
        synopsis: meta.synopsis
      };
    }

    return {
      _source: meta._source || 'jikan',
      id: meta.mal_id || meta.id,
      title: meta.title,
      url: meta.url || (meta.mal_id ? `https://myanimelist.net/anime/${meta.mal_id}` : ''),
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

  const statusMap = {
    finished_airing: 'Finalizado',
    currently_airing: 'Em andamento',
    not_yet_aired: 'Ainda não estreou'
  };

  const mediaTypeMap = {
    tv: 'TV',
    movie: 'Filme',
    ova: 'OVA',
    special: 'Especial',
    ona: 'ONA',
    music: 'Música'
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

  function formatDate(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (isNaN(d)) return '';
      return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
    } catch (e) {
      return '';
    }
  }

  function formatDuration(seconds) {
    if (!seconds || Number.isNaN(Number(seconds))) return '';
    return `${Math.round(seconds / 60)} min`;
  }

  async function fetchAndSaveMetaFor(name) {
    const storageKey = 'animes';
    return new Promise(resolve => {
      chrome.storage.local.get([storageKey, 'malClientId'], async res => {
        const animes = res[storageKey] || {};
        const clientId = (res.malClientId || '').trim();
        const searchTitle = normalizeTitleForSearch(name);
        let meta = await fetchFromMyAnimeList(searchTitle || name, clientId);
        if (!meta) {
          meta = await fetchFromJikan(searchTitle || name);
        }
        if (meta) {
          const toSave = Object.assign({}, meta, { _fetchedAt: Date.now(), _source: meta._source || (clientId ? 'mal' : 'jikan') });
          if (!animes[name]) animes[name] = { vistos: [], favorito: false, url: '', image: null };
          animes[name].meta = toSave;
          chrome.storage.local.set({ animes }, () => resolve(toSave));
        } else {
          resolve(null);
        }
      });
    });
  }

  chrome.storage.local.get(['animes', 'malClientId'], res => {
    const animes = res.animes || {};
    const clientId = (res.malClientId || '').trim();
    let favorites = Object.entries(animes).filter(([_, data]) => data.favorito);

    (async () => {
      for (const [name, data] of favorites) {
        const cached = data.meta;
        const now = Date.now();
        const cachedIsMal = cached && (cached._source === 'mal' || cached.media_type);
        if (!cached || !cached._fetchedAt || (now - cached._fetchedAt) > 24 * 60 * 60 * 1000 || (clientId && !cachedIsMal)) {
          try { await fetchAndSaveMetaFor(name); } catch (e) {}
        }
      }
      chrome.storage.local.get(['animes'], r => {
        const updated = r.animes || {};
        favorites = Object.entries(updated).filter(([_, d]) => d.favorito);
        filteredFavs = favorites;
        renderFavorites();
      });
    })();

    let filteredFavs = favorites;
    let currentPage = 1;
    const itemsPerPage = 20;

    const list = document.getElementById('fav-list');
    const searchInput = document.getElementById('search-input');
    const favCount = document.getElementById('fav-count');
    const noResults = document.getElementById('no-results');
    const prevBtn = document.getElementById('prev-page');
    const nextBtn = document.getElementById('next-page');
    const pageInfo = document.getElementById('page-info');

    function renderContinue() {
      const entries = Object.values(progress)
        .filter(item => item && item.time)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 5);
      continueList.innerHTML = '';
      if (entries.length === 0) {
        continueCount.textContent = '';
        continueEmpty.style.display = 'block';
        return;
      }
      continueEmpty.style.display = 'none';
      continueCount.textContent = `${entries.length} recente${entries.length > 1 ? 's' : ''}`;
      entries.forEach(item => {
        const li = document.createElement('li');
        li.className = 'continue-item';

        const info = document.createElement('div');
        info.className = 'continue-info';

        const title = document.createElement('div');
        title.className = 'continue-title';
        title.textContent = item.anime || 'Episódio';
        info.appendChild(title);

        const meta = document.createElement('div');
        meta.className = 'continue-meta';
        const mins = Math.floor(item.time / 60);
        const secs = Math.floor(item.time % 60).toString().padStart(2, '0');
        meta.textContent = `Parou em ${mins}:${secs}`;
        info.appendChild(meta);

        const button = document.createElement('button');
        button.className = 'continue-btn';
        button.textContent = 'Continuar';
        button.addEventListener('click', () => {
          if (item.episodeUrl) {
            chrome.tabs.create({ url: item.episodeUrl });
          }
        });

        li.appendChild(info);
        li.appendChild(button);
        continueList.appendChild(li);
      });
    }

    function renderFavorites() {
      list.innerHTML = '';
      const totalPages = Math.ceil(filteredFavs.length / itemsPerPage);
      const start = (currentPage - 1) * itemsPerPage;
      const end = start + itemsPerPage;
      const pageItems = filteredFavs.slice(start, end);

      if (filteredFavs.length === 0) {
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
          
          const vistos = (data.vistos || []).length;
          const vistosLine = document.createElement('div');
          vistosLine.className = 'fav-meta-line';
          vistosLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M12 5c-7 0-11 6.5-11 7s4 7 11 7 11-6.5 11-7-4-7-11-7zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10z"/><circle cx="12" cy="12" r="2.5"/></svg><span class="fav-meta-label">Episódios vistos:</span><span class="fav-meta-value">${vistos}</span>`;
          metaDiv.appendChild(vistosLine);

          if (data.meta) {
            const meta = normalizeMeta(data.meta);
            const status = meta?.status;
            const airedFrom = meta?.start_date;
            const airedTo = meta?.end_date;
            const broadcastDay = meta?.broadcast?.day || meta?.broadcast?.day_of_the_week || '';
            const broadcastTime = meta?.broadcast?.time || meta?.broadcast?.start_time || '';
            const totalEpisodes = meta?.num_episodes;
            const score = meta?.mean;
            const mediaType = meta?.media_type;
            const season = meta?.season;
            const duration = meta?.average_episode_duration;

            if (status) {
              const statusLine = document.createElement('div');
              statusLine.className = 'fav-meta-line';
              const statusLabel = statusMap[status] || (status === 'Currently Airing' ? 'Em andamento' : status);
              statusLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="10" opacity="0.2"/><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 15h-2v-2h2zm0-4h-2V7h2z"/></svg><span class="fav-meta-label">Status:</span><span class="fav-meta-value">${statusLabel}</span>`;
              metaDiv.appendChild(statusLine);
            }
            if (airedFrom) {
              const dateLine = document.createElement('div');
              dateLine.className = 'fav-meta-line';
              const endLabel = airedTo ? ` → ${formatDate(airedTo)}` : '';
              dateLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10z"/></svg><span class="fav-meta-label">Lançamento:</span><span class="fav-meta-value">${formatDate(airedFrom)}${endLabel}</span>`;
              metaDiv.appendChild(dateLine);
            }
            if (broadcastDay) {
              const dayLine = document.createElement('div');
              dayLine.className = 'fav-meta-line';
              const dayPt = dayMap[broadcastDay.toLowerCase()] || broadcastDay;
              const timeInfo = broadcastTime ? ` às ${broadcastTime}` : '';
              dayLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg><span class="fav-meta-label">Dia:</span><span class="fav-meta-value">${dayPt}${timeInfo}</span>`;
              metaDiv.appendChild(dayLine);
            }
            if (score) {
              const scoreLine = document.createElement('div');
              scoreLine.className = 'fav-meta-line';
              scoreLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg><span class="fav-meta-label">Nota MAL:</span><span class="fav-meta-value">${score}</span>`;
              metaDiv.appendChild(scoreLine);
            }
            if (mediaType || duration) {
              const typeLine = document.createElement('div');
              typeLine.className = 'fav-meta-line';
              const typeLabel = mediaTypeMap[mediaType] || mediaType || '';
              const durationLabel = duration ? formatDuration(duration) : '';
              const parts = [typeLabel, durationLabel].filter(Boolean).join(' • ');
              typeLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M3 4h18v12H3z"/><path d="M8 20h8v-2H8z"/></svg><span class="fav-meta-label">Formato:</span><span class="fav-meta-value">${parts}</span>`;
              metaDiv.appendChild(typeLine);
            }
            if (season && (season.season || season.year)) {
              const seasonLine = document.createElement('div');
              seasonLine.className = 'fav-meta-line';
              const seasonLabel = [season.season, season.year].filter(Boolean).join(' ');
              seasonLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l4 4h-3v6h-2V6H8z"/><path d="M6 14h12v8H6z"/></svg><span class="fav-meta-label">Temporada:</span><span class="fav-meta-value">${seasonLabel}</span>`;
              metaDiv.appendChild(seasonLine);
            }

            const progress = document.createElement('div');
            progress.className = 'fav-progress';
            const progressLabel = document.createElement('span');
            progressLabel.className = 'fav-meta-label';
            const totalLabel = totalEpisodes ? `${vistos}/${totalEpisodes}` : `${vistos}`;
            progressLabel.textContent = `Progresso: ${totalLabel}`;
            progress.appendChild(progressLabel);
            if (totalEpisodes) {
              const bar = document.createElement('div');
              bar.className = 'progress-bar';
              const fill = document.createElement('span');
              const percent = totalEpisodes ? Math.min(100, Math.round((vistos / totalEpisodes) * 100)) : 0;
              fill.style.width = `${percent}%`;
              bar.appendChild(fill);
              progress.appendChild(bar);
            }
            metaDiv.appendChild(progress);

            if (meta?.url) {
              const actionRow = document.createElement('div');
              actionRow.className = 'fav-actions-inline';
              const malLink = document.createElement('a');
              malLink.className = 'fav-action-link';
              malLink.href = meta.url;
              malLink.target = '_blank';
              malLink.rel = 'noreferrer';
              malLink.textContent = 'Abrir MAL';
              actionRow.appendChild(malLink);

              const source = document.createElement('span');
              source.className = 'fav-meta-value';
              source.textContent = meta._source === 'mal' ? 'Fonte: MAL' : 'Fonte: Jikan';
              actionRow.appendChild(source);
              metaDiv.appendChild(actionRow);
            }
          }

          contentDiv.appendChild(metaDiv);

          li.appendChild(contentDiv);

          const actionsDiv = document.createElement('div');
          actionsDiv.className = 'fav-item-actions';

          const removeBtn = document.createElement('button');
          removeBtn.className = 'remove-btn';
          removeBtn.title = 'Remover dos favoritos';
          removeBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';
          removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            chrome.storage.local.get(['animes'], res => {
              const animesObj = res.animes || {};
              if (animesObj[name]) {
                animesObj[name].favorito = false;
                chrome.storage.local.set({ animes: animesObj }, () => {
                  favorites = favorites.filter(([n]) => n !== name);
                  filterFavorites(searchInput.value);
                });
              }
            });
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
      if (!q) {
        filteredFavs = favorites;
      } else {
        filteredFavs = favorites.filter(([name]) => name.toLowerCase().includes(q));
      }
      currentPage = 1;
      renderFavorites();
    }

    searchInput.addEventListener('input', (e) => {
      filterFavorites(e.target.value);
    });

    prevBtn.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        renderFavorites();
      }
    });

    nextBtn.addEventListener('click', () => {
      const totalPages = Math.ceil(filteredFavs.length / itemsPerPage);
      if (currentPage < totalPages) {
        currentPage++;
        renderFavorites();
      }
    });

    refreshAllBtn.addEventListener('click', () => {
      refreshAllBtn.disabled = true;
      refreshAllBtn.textContent = 'Atualizando...';
      chrome.storage.local.get(['animes'], async res => {
        const animes = res.animes || {};
        const favorites = Object.entries(animes).filter(([_, data]) => data.favorito);
        for (const [name] of favorites) {
          try {
            await fetchAndSaveMetaFor(name);
          } catch (e) {}
        }
        chrome.storage.local.get(['animes'], r => {
          const updated = r.animes || {};
          favorites = Object.entries(updated).filter(([_, d]) => d.favorito);
          filteredFavs = favorites;
          renderFavorites();
          refreshAllBtn.disabled = false;
          refreshAllBtn.textContent = 'Atualizar infos';
        });
      });
    });

    renderFavorites();
  });
});
