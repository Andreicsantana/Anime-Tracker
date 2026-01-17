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

  chrome.storage.local.get(['animes'], res => {
    const animes = res.animes || {};
    let favorites = Object.entries(animes).filter(([_, data]) => data.favorito);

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

          const a = document.createElement('a');
          const vistos = (data.vistos || []).length;
          a.innerHTML = `${name}<span class="ep-count">${vistos} episódio${vistos !== 1 ? 's' : ''} visto${vistos !== 1 ? 's' : ''}</span>`;
          a.href = data.url || '#';
          a.target = '_blank';
          li.appendChild(a);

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

          li.appendChild(removeBtn);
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
