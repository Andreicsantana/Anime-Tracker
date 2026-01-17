(() => {
  const titleEl = document.querySelector('.sheader .data h1') || document.querySelector('.data h1');
  if (!titleEl) return;

  const animeName = titleEl.innerText.trim();
  const animeUrl = location.href;
  const posterImg = document.querySelector('.sheader .poster img')?.src || document.querySelector('.poster img')?.src || null;

  const favBtn = document.createElement('button');
  favBtn.id = 'anime-tracker-fav-btn';
  favBtn.className = 'anime-tracker-btn';
  favBtn.textContent = '☆ Favoritar';
  titleEl.parentNode.insertBefore(favBtn, titleEl.nextSibling);

  const markAllBtn = document.createElement('button');
  markAllBtn.id = 'anime-tracker-markall-btn';
  markAllBtn.className = 'anime-tracker-btn';
  markAllBtn.textContent = 'Marcar todos';
  titleEl.parentNode.insertBefore(markAllBtn, favBtn.nextSibling);

  function getEpKeyFromLi(li) {
    const a = li.querySelector('.episodiotitle a') || li.querySelector('a');
    const epHref = a ? (new URL(a.getAttribute('href'), location.href)).href : null;
    return epHref || (li.querySelector('.numerando')?.innerText || li.innerText).trim();
  }

  markAllBtn.addEventListener('click', () => {
    chrome.storage.local.get(['animes'], res => {
      const animes = res.animes || {};
      if (!animes[animeName]) animes[animeName] = { vistos: [], favorito: false, url: animeUrl, image: posterImg };
      const vistos = animes[animeName].vistos || [];

      const lis = Array.from(document.querySelectorAll('.episodios li'));
      const keys = lis.map(getEpKeyFromLi).filter(Boolean);
      const allMarked = keys.every(k => vistos.includes(k));

      if (allMarked) {
        const newVistos = vistos.filter(k => !keys.includes(k));
        animes[animeName].vistos = newVistos;
        chrome.storage.local.set({ animes }, () => {
          lis.forEach(li => {
            const btn = li.querySelector('.anime-tracker-eye-btn');
            if (btn) btn.classList.remove('seen');
            li.style.opacity = '';
          });
          markAllBtn.textContent = 'Marcar todos';
        });
      } else {
        const missing = keys.filter(k => !vistos.includes(k));
        animes[animeName].vistos = Array.from(new Set(vistos.concat(missing)));
        chrome.storage.local.set({ animes }, () => {
          lis.forEach(li => {
            const btn = li.querySelector('.anime-tracker-eye-btn');
            if (btn) btn.classList.add('seen');
            li.style.opacity = '0.6';
          });
          markAllBtn.textContent = 'Desmarcar todos';
        });
      }
    });
  });

  function updateFavState() {
    chrome.storage.local.get(['animes'], res => {
      const animes = res.animes || {};
      const fav = animes[animeName] && animes[animeName].favorito;
      favBtn.textContent = fav ? '★ Favorito' : '☆ Favoritar';
      favBtn.dataset.fav = fav ? '1' : '0';
    });
  }

  favBtn.addEventListener('click', () => {
    chrome.storage.local.get(['animes'], res => {
      const animes = res.animes || {};
      if (!animes[animeName]) animes[animeName] = { vistos: [], favorito: true, url: animeUrl, image: posterImg };
      else {
        animes[animeName].favorito = !animes[animeName].favorito;
        animes[animeName].url = animeUrl;
        animes[animeName].image = posterImg || animes[animeName].image;
      }
      chrome.storage.local.set({ animes }, updateFavState);
    });
  });

  updateFavState();

  const episodeItems = document.querySelectorAll('.episodios li');
  if (!episodeItems || episodeItems.length === 0) return;

  episodeItems.forEach(li => {
    const a = li.querySelector('.episodiotitle a') || li.querySelector('a');
    const epHref = a ? (new URL(a.getAttribute('href'), location.href)).href : null;
    const epKey = epHref || (li.querySelector('.numerando')?.innerText || li.innerText).trim();

    const btn = document.createElement('button');
    btn.className = 'anime-tracker-eye-btn';
    btn.type = 'button';
    btn.title = 'Marcar como visto';
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 5c-7 0-11 6.5-11 7s4 7 11 7 11-6.5 11-7-4-7-11-7zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10z"></path><circle cx="12" cy="12" r="2.5" fill="white"/></svg> <span class="anime-tracker-eye-label">Visto</span>';
    btn.classList.remove('seen');

    chrome.storage.local.get(['animes'], res => {
      const animes = res.animes || {};
      const seenList = animes[animeName] && Array.isArray(animes[animeName].vistos) ? animes[animeName].vistos : [];
      const seen = epKey && seenList.includes(epKey);
      console.debug('AnimeTracker:init', { anime: animeName, epKey, seenList, seen });
      if (seen) {
        btn.classList.add('seen');
        btn.setAttribute('aria-pressed', 'true');
        li.style.opacity = '0.6';
      }
    });

    if (a) {
      const markEpisode = () => {
        chrome.storage.local.get(['animes'], res => {
          const animes = res.animes || {};
          if (!animes[animeName]) animes[animeName] = { vistos: [], favorito: false, url: animeUrl, image: posterImg };
          const vistos = animes[animeName].vistos || [];
          if (epKey && !vistos.includes(epKey)) {
            vistos.push(epKey);
            animes[animeName].vistos = vistos;
            chrome.storage.local.set({ animes }, () => {
              const btnEl = li.querySelector('.anime-tracker-eye-btn');
              if (btnEl) btnEl.classList.add('seen');
              li.style.opacity = '0.6';
              if (markAllBtn) markAllBtn.textContent = 'Desmarcar todos';
            });
          }
        });
      };

      a.addEventListener('click', () => {
        try { markEpisode(); } catch (e) { console.error('AnimeTracker:mark click', e); }
      });
      a.addEventListener('auxclick', (ev) => {
        if (ev && ev.button === 1) {
          try { markEpisode(); } catch (e) { console.error('AnimeTracker:mark auxclick', e); }
        }
      });
    }

    btn.addEventListener('click', () => {
      console.debug('AnimeTracker:click', { anime: animeName, epKey });
      chrome.storage.local.get(['animes'], res => {
        const animes = res.animes || {};
        if (!animes[animeName]) animes[animeName] = { vistos: [], favorito: false, url: animeUrl, image: posterImg };
        const vistos = animes[animeName].vistos || [];
        const already = epKey && vistos.includes(epKey);

        if (epKey) {
          if (already) {
            const idx = vistos.indexOf(epKey);
            if (idx > -1) vistos.splice(idx, 1);
            animes[animeName].vistos = vistos;
            chrome.storage.local.set({ animes }, () => {
              console.debug('AnimeTracker:unset', { anime: animeName, epKey });
              btn.classList.remove('seen');
              btn.setAttribute('aria-pressed', 'false');
              li.style.opacity = '';
            });
          } else {
            vistos.push(epKey);
            animes[animeName].vistos = vistos;
            chrome.storage.local.set({ animes }, () => {
              console.debug('AnimeTracker:set', { anime: animeName, epKey });
              btn.classList.add('seen');
              btn.setAttribute('aria-pressed', 'true');
              li.style.opacity = '0.6';
            });
          }
        }
      });
    });

    const wrap = document.createElement('span');
    wrap.className = 'anime-tracker-ep-wrap';
    wrap.appendChild(btn);
    li.style.display = 'flex';
    li.style.alignItems = 'center';
    li.style.gap = '12px';
    li.appendChild(wrap);
  });

})();
