document.addEventListener('DOMContentLoaded', () => {
  const themeToggle = document.getElementById('theme-toggle');
  const sunIcon = themeToggle.querySelector('.sun-icon');
  const moonIcon = themeToggle.querySelector('.moon-icon');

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

  function normalizeTitleForSearch(t) {
    if (!t) return t;
    return t.replace(/\bepis[oó]d?ios?\b.*$/i, '').trim();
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

  async function fetchAndSaveMetaFor(name) {
    const storageKey = 'animes';
    return new Promise(resolve => {
      chrome.storage.local.get([storageKey], async res => {
        const animes = res[storageKey] || {};
        const searchTitle = normalizeTitleForSearch(name);
        const meta = await fetchFromJikan(searchTitle || name);
        if (meta) {
          const toSave = Object.assign({}, meta, { _fetchedAt: Date.now() });
          if (!animes[name]) animes[name] = { vistos: [], favorito: false, url: '', image: null };
          animes[name].meta = toSave;
          chrome.storage.local.set({ animes }, () => resolve(toSave));
        } else {
          resolve(null);
        }
      });
    });
  }

  chrome.storage.local.get(['animes'], res => {
    const animes = res.animes || {};
    let favorites = Object.entries(animes).filter(([_, data]) => data.favorito);

    (async () => {
      for (const [name, data] of favorites) {
        const cached = data.meta;
        const now = Date.now();
        if (!cached || !cached._fetchedAt || (now - cached._fetchedAt) > 24 * 60 * 60 * 1000) {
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
          const vistos = (data.vistos || []).length;
          a.innerHTML = `${name}<span class="ep-count">${vistos} episódio${vistos !== 1 ? 's' : ''} visto${vistos !== 1 ? 's' : ''}</span>`;
          a.href = data.url || '#';
          a.target = '_blank';
          contentDiv.appendChild(a);

          if (data.meta) {
            const metaDiv = document.createElement('div');
            metaDiv.className = 'fav-meta';
            const status = data.meta.status || data.meta.broadcast?.status || '';
            const airedFrom = data.meta.aired?.from || data.meta.from || '';
            const broadcastDay = data.meta.broadcast?.day || '';
            const fmtDate = (iso) => {
              try {
                const d = new Date(iso);
                if (isNaN(d)) return '';
                return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' }).format(d);
              } catch (e) { return ''; }
            };
            const dayMap = { 
              'monday': 'segunda-feira', 
              'tuesday': 'terça-feira', 
              'wednesday': 'quarta-feira', 
              'thursday': 'quinta-feira', 
              'friday': 'sexta-feira', 
              'saturday': 'sábado', 
              'sunday': 'domingo',
              'mondays': 'segunda-feira', 
              'tuesdays': 'terça-feira', 
              'wednesdays': 'quarta-feira', 
              'thursdays': 'quinta-feira', 
              'fridays': 'sexta-feira', 
              'saturdays': 'sábado', 
              'sundays': 'domingo'
            };
            
            if (status) {
              const statusLine = document.createElement('div');
              statusLine.className = 'fav-meta-line';
              statusLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="10" opacity="0.2"/><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 15h-2v-2h2zm0-4h-2V7h2z"/></svg><span class="fav-meta-label">Status:</span><span class="fav-meta-value">${status === 'Currently Airing' ? 'Em andamento' : status}</span>`;
              metaDiv.appendChild(statusLine);
            }
            if (airedFrom) {
              const dateLine = document.createElement('div');
              dateLine.className = 'fav-meta-line';
              dateLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10z"/></svg><span class="fav-meta-label">Lançamento:</span><span class="fav-meta-value">${fmtDate(airedFrom)}</span>`;
              metaDiv.appendChild(dateLine);
            }
            if (broadcastDay) {
              const dayLine = document.createElement('div');
              dayLine.className = 'fav-meta-line';
              const dayPt = dayMap[broadcastDay.toLowerCase()] || broadcastDay;
              dayLine.innerHTML = `<svg class="fav-meta-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg><span class="fav-meta-label">Dia:</span><span class="fav-meta-value">${dayPt}</span>`;
              metaDiv.appendChild(dayLine);
            }

            contentDiv.appendChild(metaDiv);
          }

          li.appendChild(contentDiv);

          const actionsDiv = document.createElement('div');
          actionsDiv.className = 'fav-item-actions';

          if (data.meta) {
            const updateBtn = document.createElement('button');
            updateBtn.className = 'update-meta-btn';
            updateBtn.innerHTML = 'Atualizar';
            updateBtn.title = 'Atualiza Informações do Anime';
            updateBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              updateBtn.innerHTML = '⏳ Atualizando...';
              updateBtn.disabled = true;
              fetchAndSaveMetaFor(name).then(() => {
                chrome.storage.local.get(['animes'], r => {
                  const newAnimes = r.animes || {};
                  data.meta = newAnimes[name] && newAnimes[name].meta;
                  filterFavorites(searchInput.value);
                });
              });
            });
            actionsDiv.appendChild(updateBtn);
          }

          const removeBtn = document.createElement('button');
          removeBtn.className = 'remove-btn';
          removeBtn.title = 'Remover dos favoritos';
          removeBtn.textContent = 'Remover';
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

    renderFavorites();
  });
});
