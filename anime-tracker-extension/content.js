(() => {
  const isEpisodePage = /\/episodio\/[^\/]+\/$/.test(location.href);
  
  if (isEpisodePage) {
    const pageTitle = document.title;
    const animeName = pageTitle
      .replace(/\s+Episodio\s+\d+.*$/i, '')
      .replace(/\s+Online.*$/i, '')
      .replace(/\s+-\s+Animes Online.*$/i, '')
      .trim();
    
    const currentEpUrl = location.href;
    
    chrome.storage.local.get(['animes'], res => {
      const animes = res.animes || {};
      

      let targetAnimeName = null;
      for (const name in animes) {
        const normalizedStored = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
        const normalizedCurrent = animeName.toLowerCase().replace(/[^a-z0-9]+/g, '');
        if (normalizedStored === normalizedCurrent || 
            normalizedStored.includes(normalizedCurrent) || 
            normalizedCurrent.includes(normalizedStored)) {
          targetAnimeName = name;
          break;
        }
      }
      
      if (!targetAnimeName) targetAnimeName = animeName;
      
      if (!animes[targetAnimeName]) {
        animes[targetAnimeName] = { vistos: [], favorito: false, url: '', image: null };
      }
      
      const vistos = animes[targetAnimeName].vistos || [];
      if (!vistos.includes(currentEpUrl)) {
        vistos.push(currentEpUrl);
        animes[targetAnimeName].vistos = vistos;
        chrome.storage.local.set({ animes }, () => {
          console.debug('AnimeTracker: Episódio marcado automaticamente', { anime: targetAnimeName, episodio: currentEpUrl });
        });
      }
    });
    

    return;
  }

  const titleEl = document.querySelector('.sheader .data h1') || document.querySelector('.data h1');
  if (!titleEl) return;

  const animeName = titleEl.innerText.trim();
  const animeUrl = location.href;
  const posterImg = document.querySelector('.sheader .poster img')?.src || document.querySelector('.poster img')?.src || null;

  const favBtn = document.createElement('button');
  favBtn.id = 'anime-tracker-fav-btn';
  favBtn.className = 'anime-tracker-btn';
  favBtn.textContent = '☆ Favoritar';
  favBtn.style.marginTop = '12px';
  favBtn.style.marginLeft = '-1px';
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

  const metaContainer = document.createElement('div');
  metaContainer.className = 'anime-tracker-meta';
  metaContainer.style.marginTop = '12px';
  metaContainer.style.padding = '12px 14px';
  metaContainer.style.background = 'rgba(102, 126, 234, 0.1)';
  metaContainer.style.borderRadius = '8px';
  metaContainer.style.borderLeft = '3px solid #667eea';
  metaContainer.style.fontSize = '13px';
  metaContainer.style.display = 'flex';
  metaContainer.style.flexDirection = 'column';
  metaContainer.style.gap = '8px';
  metaContainer.style.color = '#bbb';
  titleEl.parentNode.insertBefore(metaContainer, markAllBtn.nextSibling);
  const metaApi = window.AnimeTrackerMeta;
  if (!metaApi) return;

  function formatDatePtBr(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (isNaN(d)) return '';
      return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' }).format(d);
    } catch (e) { return ''; }
  }

  const dayMap = {
    Monday: 'segunda-feira',
    Tuesday: 'terça-feira',
    Wednesday: 'quarta-feira',
    Thursday: 'quinta-feira',
    Friday: 'sexta-feira',
    Saturday: 'sábado',
    Sunday: 'domingo'
  };

  const weekdayMap = {
    monday: 'segunda-feira',
    tuesday: 'terça-feira',
    wednesday: 'quarta-feira',
    thursday: 'quinta-feira',
    friday: 'sexta-feira',
    saturday: 'sábado',
    sunday: 'domingo'
  };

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

  function formatDuration(seconds) {
    if (!seconds || Number.isNaN(Number(seconds))) return '';
    const mins = Math.round(seconds / 60);
    return `${mins} min`;
  }

  function renderMeta(meta) {
    metaContainer.innerHTML = '';
    if (!meta) {
      const span = document.createElement('span');
      span.textContent = 'Informações não encontradas.';
      span.style.color = '#bbb';
      span.style.fontStyle = 'italic';
      metaContainer.appendChild(span);
      return;
    }

    const normalized = metaApi.normalizeMeta(meta);
    if (!normalized) {
      renderMeta(null);
      return;
    }

    const status = normalized.status || '';
    const airedFrom = normalized.start_date || '';
    const airedTo = normalized.end_date || '';
    const broadcastDay = normalized.broadcast?.day || normalized.broadcast?.day_of_the_week || '';
    const broadcastTime = normalized.broadcast?.time || normalized.broadcast?.start_time || '';
    const score = normalized.mean;
    const episodes = normalized.num_episodes;
    const duration = normalized.average_episode_duration;
    const mediaType = normalized.media_type;
    const season = normalized.season;
    const genres = normalized.genres;
    const studios = normalized.studios;
    const synopsis = normalized.synopsis;
    const rank = normalized.rank;
    const popularity = normalized.popularity;

    if (status) {
      const statusLine = document.createElement('div');
      statusLine.style.display = 'flex';
      statusLine.style.alignItems = 'center';
      statusLine.style.gap = '8px';
      const statusLabel = statusMap[status] || (status === 'Currently Airing' ? 'Em andamento' : status);
      statusLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="10" opacity="0.2"/><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 15h-2v-2h2zm0-4h-2V7h2z"/></svg><span style="font-weight: 600; opacity: 0.9;">Status:</span><span style="flex: 1;">${statusLabel}</span>`;
      metaContainer.appendChild(statusLine);
    }
    
    if (airedFrom) {
      const dateLine = document.createElement('div');
      dateLine.style.display = 'flex';
      dateLine.style.alignItems = 'center';
      dateLine.style.gap = '8px';
      const endLabel = airedTo ? ` até ${formatDatePtBr(airedTo)}` : '';
      dateLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10z"/></svg><span style="font-weight: 600; opacity: 0.9;">Lançamento:</span><span style="flex: 1;">${formatDatePtBr(airedFrom)}${endLabel}</span>`;
      metaContainer.appendChild(dateLine);
    }
    
    if (broadcastDay) {
      const dayLine = document.createElement('div');
      dayLine.style.display = 'flex';
      dayLine.style.alignItems = 'center';
      dayLine.style.gap = '8px';
      const dayPt = dayMap[broadcastDay] || weekdayMap[broadcastDay?.toLowerCase()] || broadcastDay;
      const timeInfo = broadcastTime ? ` às ${broadcastTime}` : '';
      dayLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg><span style="font-weight: 600; opacity: 0.9;">Dia:</span><span style="flex: 1;">${dayPt}${timeInfo}</span>`;
      metaContainer.appendChild(dayLine);
    }

    if (score) {
      const scoreLine = document.createElement('div');
      scoreLine.style.display = 'flex';
      scoreLine.style.alignItems = 'center';
      scoreLine.style.gap = '8px';
      scoreLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg><span style="font-weight: 600; opacity: 0.9;">Nota:</span><span style="flex: 1;">${score}</span>`;
      metaContainer.appendChild(scoreLine);
    }

    if (episodes) {
      const epLine = document.createElement('div');
      epLine.style.display = 'flex';
      epLine.style.alignItems = 'center';
      epLine.style.gap = '8px';
      epLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M4 6h16v12H4z"/><path d="M2 4h20v16H2z" opacity="0.3"/></svg><span style="font-weight: 600; opacity: 0.9;">Episódios:</span><span style="flex: 1;">${episodes}${duration ? ` • ${formatDuration(duration)}` : ''}</span>`;
      metaContainer.appendChild(epLine);
    }

    if (mediaType) {
      const typeLine = document.createElement('div');
      typeLine.style.display = 'flex';
      typeLine.style.alignItems = 'center';
      typeLine.style.gap = '8px';
      const typeLabel = mediaTypeMap[mediaType] || mediaType;
      typeLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M3 4h18v12H3z"/><path d="M8 20h8v-2H8z"/></svg><span style="font-weight: 600; opacity: 0.9;">Formato:</span><span style="flex: 1;">${typeLabel}</span>`;
      metaContainer.appendChild(typeLine);
    }

    if (season && (season.season || season.year)) {
      const seasonLine = document.createElement('div');
      seasonLine.style.display = 'flex';
      seasonLine.style.alignItems = 'center';
      seasonLine.style.gap = '8px';
      const seasonLabel = [season.season, season.year].filter(Boolean).join(' ');
      seasonLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l4 4h-3v6h-2V6H8z"/><path d="M6 14h12v8H6z"/></svg><span style="font-weight: 600; opacity: 0.9;">Temporada:</span><span style="flex: 1;">${seasonLabel}</span>`;
      metaContainer.appendChild(seasonLine);
    }

    if (rank || popularity) {
      const rankLine = document.createElement('div');
      rankLine.style.display = 'flex';
      rankLine.style.alignItems = 'center';
      rankLine.style.gap = '8px';
      const info = [
        rank ? `Rank #${rank}` : '',
        popularity ? `Popularidade #${popularity}` : ''
      ].filter(Boolean).join(' • ');
      rankLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M5 3h4v18H5zM10 9h4v12h-4zM15 13h4v8h-4z"/></svg><span style="font-weight: 600; opacity: 0.9;">Ranking:</span><span style="flex: 1;">${info}</span>`;
      metaContainer.appendChild(rankLine);
    }

    if (studios?.length) {
      const studioLine = document.createElement('div');
      studioLine.style.display = 'flex';
      studioLine.style.alignItems = 'center';
      studioLine.style.gap = '8px';
      const studioNames = studios.map(s => s.name).join(', ');
      studioLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M3 21h18v-2H3z"/><path d="M6 19V5l6-3 6 3v14z"/></svg><span style="font-weight: 600; opacity: 0.9;">Estúdio:</span><span style="flex: 1;">${studioNames}</span>`;
      metaContainer.appendChild(studioLine);
    }

    if (genres?.length) {
      const genreLine = document.createElement('div');
      genreLine.style.display = 'flex';
      genreLine.style.alignItems = 'center';
      genreLine.style.gap = '8px';
      const genreNames = genres.map(g => g.name).join(', ');
      genreLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8;" viewBox="0 0 24 24" fill="currentColor"><path d="M3 4h18v4H3z"/><path d="M3 10h18v10H3z"/></svg><span style="font-weight: 600; opacity: 0.9;">Gêneros:</span><span style="flex: 1;">${genreNames}</span>`;
      metaContainer.appendChild(genreLine);
    }

    if (synopsis) {
      const synopsisLine = document.createElement('div');
      synopsisLine.style.display = 'flex';
      synopsisLine.style.alignItems = 'flex-start';
      synopsisLine.style.gap = '8px';
      const short = synopsis.length > 240 ? `${synopsis.slice(0, 237)}...` : synopsis;
      synopsisLine.innerHTML = `<svg style="flex-shrink: 0; width: 16px; height: 16px; opacity: 0.8; margin-top: 3px;" viewBox="0 0 24 24" fill="currentColor"><path d="M4 4h16v16H4z" opacity="0.2"/><path d="M8 8h8v2H8zm0 4h8v2H8zm0 4h6v2H8z"/></svg><span style="font-weight: 600; opacity: 0.9;">Sinopse:</span><span style="flex: 1;">${short}</span>`;
      metaContainer.appendChild(synopsisLine);
    }

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.flexWrap = 'wrap';
    actions.style.gap = '8px';
    actions.style.marginTop = '4px';

    if (normalized.url) {
      const infoLink = document.createElement('a');
      infoLink.href = normalized.url;
      infoLink.target = '_blank';
      infoLink.rel = 'noreferrer';
      infoLink.textContent = 'Abrir fonte';
      infoLink.style.padding = '6px 10px';
      infoLink.style.borderRadius = '6px';
      infoLink.style.background = 'rgba(102, 126, 234, 0.2)';
      infoLink.style.color = '#c7d2fe';
      infoLink.style.fontSize = '12px';
      infoLink.style.textDecoration = 'none';
      actions.appendChild(infoLink);
    }

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.textContent = 'Atualizar info';
    refreshBtn.style.padding = '6px 10px';
    refreshBtn.style.borderRadius = '6px';
    refreshBtn.style.border = '1px solid rgba(102, 126, 234, 0.4)';
    refreshBtn.style.background = 'transparent';
    refreshBtn.style.color = '#c7d2fe';
    refreshBtn.style.fontSize = '12px';
    refreshBtn.style.cursor = 'pointer';
    refreshBtn.addEventListener('click', () => getAnimeInfo(true));
    actions.appendChild(refreshBtn);

    const sourceBadge = document.createElement('span');
    sourceBadge.textContent = 'Fonte: Jikan';
    sourceBadge.style.fontSize = '11px';
    sourceBadge.style.opacity = '0.8';
    sourceBadge.style.marginLeft = 'auto';
    actions.appendChild(sourceBadge);

    metaContainer.appendChild(actions);

  }

  async function getAnimeInfo(forceRefresh) {
    const storageKey = 'animes';
    chrome.storage.local.get([storageKey], async res => {
      const animes = res[storageKey] || {};
      const cached = animes[animeName] && animes[animeName].meta;
      if (!forceRefresh && metaApi.isFreshCache(cached)) {
        renderMeta(cached);
        return;
      }

      const meta = await metaApi.fetchAnimeMeta(animeName);
      if (meta) {
        if (!animes[animeName]) animes[animeName] = { vistos: [], favorito: false, url: animeUrl, image: posterImg };
        animes[animeName].meta = meta;
        chrome.storage.local.set({ animes }, () => renderMeta(meta));
      } else {
        renderMeta(null);
      }
    });
  }

  getAnimeInfo(false);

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
