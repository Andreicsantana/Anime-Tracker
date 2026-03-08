(() => {
  const FRAME_CONTEXT_KEY = 'episodeFrameContext';
  const INTRO_SKIP_SECONDS = 90;
  const NEXT_EP_WINDOW_SECONDS = 90;
  const NEXT_EP_AUTOPLAY_SECONDS = 5;

  function normalizeFrameUrl(url) {
    return (url || '').toString().split('#')[0];
  }

  function getStorage(keys) {
    return new Promise(resolve => chrome.storage.local.get(keys, resolve));
  }

  function resolveYouTubePlayerContext() {
    const localPlayer = document.querySelector('#movie_player');
    const localVideo = document.querySelector('video.html5-main-video, .html5-main-video, video');
    if (localPlayer && localVideo) {
      return {
        mode: window.top === window ? 'main-document' : 'iframe-document',
        doc: document,
        playerRoot: localPlayer,
        video: localVideo,
        windowRef: window
      };
    }

    const candidate = document.querySelector('iframe[src*="youtube.com/embed"], iframe[src*="youtube-nocookie.com/embed"], iframe[src*="youtube.googleapis.com/embed"]');
    if (!candidate) return null;

    try {
      const frameDoc = candidate.contentDocument;
      const frameWin = candidate.contentWindow;
      if (!frameDoc || !frameWin) return null;

      const framePlayer = frameDoc.querySelector('#movie_player');
      const frameVideo = frameDoc.querySelector('video.html5-main-video, .html5-main-video, video');
      if (!framePlayer || !frameVideo) return null;

      return {
        mode: 'main-document-same-origin-iframe',
        doc: frameDoc,
        playerRoot: framePlayer,
        video: frameVideo,
        windowRef: frameWin
      };
    } catch (error) {
      return {
        mode: 'main-document-cross-origin-iframe',
        doc: null,
        playerRoot: null,
        video: null,
        windowRef: null
      };
    }
  }

  function waitForPlayerInDocument(doc, timeoutMs = 30000) {
    return new Promise(resolve => {
      const pick = () => {
        const playerRoot = doc.querySelector('#movie_player');
        const video = doc.querySelector('video.html5-main-video, .html5-main-video, video');
        if (!playerRoot || !video) return null;
        return { playerRoot, video };
      };

      const immediate = pick();
      if (immediate) {
        resolve(immediate);
        return;
      }

      const startedAt = Date.now();
      const observer = new MutationObserver(() => {
        const found = pick();
        if (found) {
          observer.disconnect();
          resolve(found);
          return;
        }

        if ((Date.now() - startedAt) >= timeoutMs) {
          observer.disconnect();
          resolve(null);
        }
      });

      observer.observe(doc.documentElement || doc.body, { childList: true, subtree: true });

      window.setTimeout(() => {
        observer.disconnect();
        resolve(pick());
      }, timeoutMs);
    });
  }

  async function resolveFrameContextForPlayer(winRef) {
    const data = await getStorage([FRAME_CONTEXT_KEY]);
    const frameContextMap = data[FRAME_CONTEXT_KEY] || {};
    const frameUrl = normalizeFrameUrl(winRef?.location?.href || location.href);
    const referrer = normalizeFrameUrl((winRef?.document?.referrer || document.referrer || '').toString());

    let context = frameContextMap[frameUrl] || null;
    if (!context && referrer) {
      context = frameContextMap[referrer] || null;
    }
    if (!context && referrer) {
      context = Object.values(frameContextMap).find(item => normalizeFrameUrl(item?.episodeUrl) === referrer) || null;
    }

    return context || null;
  }

  function createOrGetPlayerOverlay(doc, playerRoot) {
    let overlay = playerRoot.querySelector('.anime-player-overlay');
    if (!overlay) {
      overlay = doc.createElement('div');
      overlay.className = 'anime-player-overlay';
      overlay.innerHTML = `
        <button type="button" class="anime-overlay-btn anime-overlay-btn-skip" aria-label="Pular introdução">Pular abertura</button>
        <button type="button" class="anime-overlay-btn anime-overlay-btn-next" aria-label="Próximo episódio"></button>
      `;
      playerRoot.appendChild(overlay);
    }

    if (doc.defaultView && doc.defaultView.getComputedStyle(playerRoot).position === 'static') {
      playerRoot.style.position = 'relative';
    }

    return {
      overlay,
      skipButton: overlay.querySelector('.anime-overlay-btn-skip'),
      nextButton: overlay.querySelector('.anime-overlay-btn-next')
    };
  }

  function setOverlayButtonVisible(button, visible) {
    if (!button) return;
    if (visible) button.classList.add('is-visible');
    else button.classList.remove('is-visible');
  }

  function navigateToEpisode(url) {
    if (!url) return;

    try {
      if (window.top && window.top !== window) {
        window.top.location.href = url;
        return;
      }
      window.location.href = url;
      return;
    } catch (error) {
      window.parent.postMessage({ source: 'anime-tracker', type: 'ANIME_TRACKER_NEXT_EPISODE', url }, '*');
    }

    try {
      window.location.href = url;
    } catch (error) {
      console.error('AnimeTracker: falha ao navegar para próximo episódio', error);
    }
  }

  async function bootYouTubePlayerOverlay() {
    const contextCheck = resolveYouTubePlayerContext();
    if (!contextCheck) return false;

    if (contextCheck.mode === 'main-document-cross-origin-iframe') {
      console.debug('AnimeTracker: iframe de YouTube detectado no documento principal, mas sem acesso same-origin');
      return false;
    }

    const targetDoc = contextCheck.doc;
    if (!targetDoc || targetDoc.documentElement?.dataset?.animeTrackerOverlayReady === '1') return true;

    const resolvedPlayer = contextCheck.playerRoot && contextCheck.video
      ? { playerRoot: contextCheck.playerRoot, video: contextCheck.video }
      : await waitForPlayerInDocument(targetDoc, 30000);

    if (!resolvedPlayer) {
      console.warn('AnimeTracker: #movie_player não encontrado para overlay customizado');
      return true;
    }

    const { playerRoot, video } = resolvedPlayer;
    const winRef = contextCheck.windowRef || targetDoc.defaultView || window;
    const frameContext = await resolveFrameContextForPlayer(winRef);
    const nextEpisodeUrl = frameContext?.nextEpisodeUrl || null;

    const { overlay, skipButton, nextButton } = createOrGetPlayerOverlay(targetDoc, playerRoot);
    targetDoc.documentElement.dataset.animeTrackerOverlayReady = '1';

    let countdownId = null;
    let updateTickId = null;
    let remainingSeconds = NEXT_EP_AUTOPLAY_SECONDS;
    let wasNearEnd = false;
    let skipDone = false;

    const refreshNextLabel = () => {
      if (!nextButton) return;
      nextButton.textContent = remainingSeconds > 0
        ? `Próximo episódio (${remainingSeconds})`
        : 'Próximo episódio';
    };

    const stopCountdown = () => {
      if (countdownId) {
        winRef.clearInterval(countdownId);
        countdownId = null;
      }
      remainingSeconds = NEXT_EP_AUTOPLAY_SECONDS;
      refreshNextLabel();
    };

    const startCountdown = () => {
      if (!nextEpisodeUrl || countdownId) return;
      countdownId = winRef.setInterval(() => {
        if (video.paused) return;

        remainingSeconds -= 1;
        refreshNextLabel();
        if (remainingSeconds > 0) return;

        stopCountdown();
        navigateToEpisode(nextEpisodeUrl);
      }, 1000);
    };

    skipButton?.addEventListener('click', () => {
      try {
        video.currentTime = INTRO_SKIP_SECONDS;
        skipDone = true;
        setOverlayButtonVisible(skipButton, false);
      } catch (error) {
        console.error('AnimeTracker: falha ao pular abertura', error);
      }
    });

    nextButton?.addEventListener('click', () => {
      if (!nextEpisodeUrl) {
        console.debug('AnimeTracker: próximo episódio indisponível no contexto do iframe');
        return;
      }
      stopCountdown();
      navigateToEpisode(nextEpisodeUrl);
    });

    const ensureOverlayAttached = () => {
      if (!overlay.isConnected || overlay.parentElement !== playerRoot) {
        playerRoot.appendChild(overlay);
      }
    };

    const updateOverlayState = () => {
      ensureOverlayAttached();

      const currentTime = Number(video.currentTime || 0);
      const duration = Number(video.duration || 0);

      const showSkip = !skipDone && (!Number.isFinite(currentTime) || currentTime < INTRO_SKIP_SECONDS);
      setOverlayButtonVisible(skipButton, showSkip);

      const nearEnd = Boolean(
        Number.isFinite(duration) &&
        duration > 0 &&
        Number.isFinite(currentTime) &&
        (duration - currentTime) <= NEXT_EP_WINDOW_SECONDS
      );

      setOverlayButtonVisible(nextButton, nearEnd);
      nextButton?.classList.toggle('is-disabled', !nextEpisodeUrl);
      if (nextButton && !nextEpisodeUrl) {
        nextButton.textContent = 'Próximo episódio';
      }

      if (nearEnd && !wasNearEnd) {
        remainingSeconds = NEXT_EP_AUTOPLAY_SECONDS;
        refreshNextLabel();
        startCountdown();
      } else if (!nearEnd && wasNearEnd) {
        stopCountdown();
      }

      wasNearEnd = nearEnd;
    };

    const playerObserver = new MutationObserver(() => {
      ensureOverlayAttached();
    });
    playerObserver.observe(playerRoot, { childList: true });

    // Fallback para casos em que o player não dispara eventos de tempo em algumas transições de fullscreen.
    updateTickId = winRef.setInterval(updateOverlayState, 500);

    video.addEventListener('timeupdate', updateOverlayState);
    video.addEventListener('durationchange', updateOverlayState);
    video.addEventListener('loadedmetadata', updateOverlayState);
    video.addEventListener('play', updateOverlayState);
    video.addEventListener('pause', updateOverlayState);
    targetDoc.addEventListener('fullscreenchange', updateOverlayState);

    winRef.addEventListener('beforeunload', () => {
      stopCountdown();
      if (updateTickId) winRef.clearInterval(updateTickId);
      playerObserver.disconnect();
    }, { once: true });

    updateOverlayState();
    console.debug('AnimeTracker: overlay do player YouTube inicializado em #movie_player', {
      contextMode: contextCheck.mode,
      hasNextEpisode: !!nextEpisodeUrl
    });

    return true;
  }

  bootYouTubePlayerOverlay().catch(error => {
    console.error('AnimeTracker: erro ao inicializar overlay do player YouTube', error);
  });

  const isBloggerVideoFrame = /https:\/\/www\.blogger\.com\/video\.g/i.test(location.href);

  if (isBloggerVideoFrame) {
    const STORAGE_KEY = 'animes';
    const PROGRESS_FIELD = 'episodeProgress';
    const MIN_PROGRESS_SECONDS = 8;
    const SAVE_EVERY_MS = 5000;
    const END_THRESHOLD_SECONDS = 15;

    function normalizeNameKey(value) {
      return (value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    }

    function setStorage(payload) {
      return new Promise(resolve => chrome.storage.local.set(payload, resolve));
    }

    function ensureAnimeRecord(animes, key) {
      if (!animes[key]) {
        animes[key] = { vistos: [], favorito: false, url: '', image: null, [PROGRESS_FIELD]: {} };
      }

      if (!Array.isArray(animes[key].vistos)) animes[key].vistos = [];
      if (!animes[key][PROGRESS_FIELD] || typeof animes[key][PROGRESS_FIELD] !== 'object') {
        animes[key][PROGRESS_FIELD] = {};
      }

      return animes[key];
    }

    function findAnimeStorageKey(animes, animeName) {
      for (const name in animes) {
        const normalizedStored = normalizeNameKey(name);
        const normalizedCurrent = normalizeNameKey(animeName);
        if (
          normalizedStored === normalizedCurrent ||
          normalizedStored.includes(normalizedCurrent) ||
          normalizedCurrent.includes(normalizedStored)
        ) {
          return name;
        }
      }
      return animeName;
    }

    function formatTime(seconds) {
      const total = Math.max(0, Math.floor(Number(seconds) || 0));
      const mins = Math.floor(total / 60);
      const secs = total % 60;
      return `${mins}:${String(secs).padStart(2, '0')}`;
    }

    function findYouTubePlayerFrame() {
      return document.querySelector('iframe.eB2ejb[src*="youtube"], iframe[src*="youtube.googleapis.com/embed"], iframe[src*="youtube.com/embed"]');
    }

    function findBloggerVideoElement() {
      return document.querySelector('.html5-main-video, video.video-stream, video');
    }

    function waitForBloggerPlayer(timeoutMs = 30000) {
      return new Promise(resolve => {
        const pick = () => {
          const directVideo = findBloggerVideoElement();
          if (directVideo) return { type: 'video', element: directVideo };

          const nestedFrame = findYouTubePlayerFrame();
          if (nestedFrame) return { type: 'iframe', element: nestedFrame };

          return null;
        };

        const immediate = pick();
        if (immediate) {
          resolve(immediate);
          return;
        }

        const startedAt = Date.now();
        const observer = new MutationObserver(() => {
          const found = pick();
          if (found) {
            observer.disconnect();
            resolve(found);
            return;
          }

          if ((Date.now() - startedAt) >= timeoutMs) {
            observer.disconnect();
            resolve(null);
          }
        });

        observer.observe(document.documentElement || document.body, { childList: true, subtree: true });

        window.setTimeout(() => {
          observer.disconnect();
          resolve(pick());
        }, timeoutMs);
      });
    }

    function buildPlayerMessage(event, func, args, id) {
      const payload = { event };
      if (func) payload.func = func;
      if (args) payload.args = args;
      if (id) payload.id = id;
      return JSON.stringify(payload);
    }

    function sendPlayerCommand(playerFrame, command, args = []) {
      if (!playerFrame || !playerFrame.contentWindow) return;
      playerFrame.contentWindow.postMessage(buildPlayerMessage('command', command, args, playerFrame.id), '*');
    }

    function startYouTubeBridge(playerFrame, playerState) {
      if (!playerFrame || !playerFrame.contentWindow) return;

      const onMessage = event => {
        if (event.source !== playerFrame.contentWindow) return;

        let payload = event.data;
        if (typeof payload === 'string') {
          try { payload = JSON.parse(payload); } catch (e) { return; }
        }
        if (!payload || typeof payload !== 'object') return;

        if (payload.event === 'onReady') {
          playerState.isReady = true;
          playerState.readyAt = Date.now();
          return;
        }

        if (payload.event === 'onStateChange') {
          playerState.state = Number(payload.info);
          if (playerState.state >= -1) {
            playerState.isReady = true;
            playerState.readyAt = Date.now();
          }
          return;
        }

        if (payload.event === 'infoDelivery' && payload.info) {
          if (typeof payload.info.currentTime === 'number') playerState.currentTime = payload.info.currentTime;
          if (typeof payload.info.duration === 'number') playerState.duration = payload.info.duration;
          if (typeof payload.info.playerState === 'number') playerState.state = payload.info.playerState;
          playerState.isReady = true;
          playerState.readyAt = Date.now();
        }
      };

      window.addEventListener('message', onMessage);

      playerFrame.contentWindow.postMessage(buildPlayerMessage('listening', null, null, playerFrame.id), '*');
      sendPlayerCommand(playerFrame, 'addEventListener', ['onStateChange']);
      sendPlayerCommand(playerFrame, 'addEventListener', ['onReady']);

      const heartbeat = window.setInterval(() => {
        sendPlayerCommand(playerFrame, 'getCurrentTime');
        sendPlayerCommand(playerFrame, 'getDuration');
      }, 1000);

      const cleanup = () => {
        window.removeEventListener('message', onMessage);
        window.clearInterval(heartbeat);
      };

      window.addEventListener('beforeunload', cleanup, { once: true });
      return cleanup;
    }

    function renderResumePrompt(hostElement, savedSeconds, onResume, onRestart) {
      const existing = document.querySelector('.anime-tracker-resume-tag');
      if (existing) existing.remove();

      const host = hostElement.closest('.html5-video-container') || hostElement.parentElement || document.body;
      if (!host) return;

      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';

      const tag = document.createElement('div');
      tag.className = 'anime-tracker-resume-tag';
      tag.innerHTML = `
        <div class="anime-tracker-resume-header">
          <svg class="anime-tracker-resume-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          <span class="anime-tracker-resume-title">Retomar episódio?</span>
        </div>
        <div class="anime-tracker-resume-text">Você parou em <span class="anime-tracker-resume-time">${formatTime(savedSeconds)}</span></div>
        <div class="anime-tracker-resume-actions">
          <button type="button" class="anime-tracker-resume-btn anime-tracker-resume-yes">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
            Voltar de onde parou
          </button>
          <button type="button" class="anime-tracker-resume-btn anime-tracker-resume-no">Começar do início</button>
        </div>
      `;

      tag.querySelector('.anime-tracker-resume-yes').addEventListener('click', () => {
        onResume();
        tag.remove();
      });

      tag.querySelector('.anime-tracker-resume-no').addEventListener('click', () => {
        onRestart();
        tag.remove();
      });

      host.appendChild(tag);
    }

    async function bootFrameResume() {
      const frameUrl = normalizeFrameUrl(location.href);
      const referrer = normalizeFrameUrl(document.referrer || '');
      const data = await getStorage([FRAME_CONTEXT_KEY, STORAGE_KEY]);
      const frameContextMap = data[FRAME_CONTEXT_KEY] || {};
      const animes = data[STORAGE_KEY] || {};

      let context = frameContextMap[frameUrl];
      if (!context && referrer) {
        context = Object.values(frameContextMap).find(item => normalizeFrameUrl(item?.episodeUrl) === referrer) || null;
      }

      if (!context || !context.animeName || !context.episodeUrl) {
        console.warn('AnimeTracker: contexto do frame não encontrado; sem resume tracking no iframe', { frameUrl, referrer });
        return;
      }

      const animeKey = findAnimeStorageKey(animes, context.animeName);
      const episodeUrl = context.episodeUrl;
      const record = ensureAnimeRecord(animes, animeKey);

      if (!window.__animeTrackerNextEpisodeBridge) {
        window.__animeTrackerNextEpisodeBridge = true;
        window.addEventListener('message', event => {
          const payload = event.data;
          if (!payload || payload.source !== 'anime-tracker' || payload.type !== 'ANIME_TRACKER_NEXT_EPISODE') return;

          const targetUrl = payload.url || context?.nextEpisodeUrl;
          if (!targetUrl) return;

          try {
            window.top.location.href = targetUrl;
          } catch (error) {
            window.location.href = targetUrl;
          }
        });
      }

      console.debug('AnimeTracker: frame blogger ativo; aguardando player', {
        frameUrl,
        readyState: document.readyState,
        hasBody: !!document.body
      });

      const framePlayer = await waitForBloggerPlayer(30000);

      if (!framePlayer) {
        console.warn('AnimeTracker: nenhum player encontrado após espera no frame blogger', {
          frameUrl,
          readyState: document.readyState
        });
        return;
      }

      if (framePlayer.type === 'video') {
        const directVideo = framePlayer.element;
        console.debug('AnimeTracker: player direto detectado no frame blogger; usando tracking por elemento video');

        const saved = record[PROGRESS_FIELD][episodeUrl];
        const savedSeconds = Number(saved?.time || 0);

        if (savedSeconds > MIN_PROGRESS_SECONDS) {
          renderResumePrompt(
            directVideo,
            savedSeconds,
            () => {
              try {
                directVideo.currentTime = savedSeconds;
                directVideo.play().catch(() => {});
              } catch (e) {
                console.error('AnimeTracker: seek direto falhou', e);
              }
            },
            async () => {
              const fresh = await getStorage([STORAGE_KEY]);
              const map = fresh[STORAGE_KEY] || {};
              const rec = ensureAnimeRecord(map, animeKey);
              delete rec[PROGRESS_FIELD][episodeUrl];
              await setStorage({ [STORAGE_KEY]: map });
              try {
                directVideo.currentTime = 0;
                directVideo.pause();
              } catch (e) {
                console.error('AnimeTracker: restart direto falhou', e);
              }
            }
          );
        }

        let lastSavedAt = 0;
        let lastSavedSecond = -1;

        const persistDirect = async (reason) => {
          const current = Number(directVideo.currentTime || 0);
          const duration = Number(directVideo.duration || 0);
          if (!Number.isFinite(current)) return;

          const rounded = Math.floor(current);
          const nearEnd = Number.isFinite(duration) && duration > 0 && current >= Math.max(0, duration - END_THRESHOLD_SECONDS);

          const fresh = await getStorage([STORAGE_KEY]);
          const map = fresh[STORAGE_KEY] || {};
          const rec = ensureAnimeRecord(map, animeKey);

          if (nearEnd || reason === 'ended') {
            delete rec[PROGRESS_FIELD][episodeUrl];
            await setStorage({ [STORAGE_KEY]: map });
            console.debug('AnimeTracker:progress cleared (iframe-direct)', { anime: animeKey, episodio: episodeUrl, reason, at: formatTime(rounded) });
            return;
          }

          if (rounded < MIN_PROGRESS_SECONDS) return;
          if (reason === 'timeupdate' && rounded === lastSavedSecond) return;

          rec[PROGRESS_FIELD][episodeUrl] = {
            time: rounded,
            duration: Number.isFinite(duration) ? Math.floor(duration) : null,
            updatedAt: Date.now()
          };

          await setStorage({ [STORAGE_KEY]: map });
          console.debug('AnimeTracker:progress saved (iframe-direct)', { anime: animeKey, episodio: episodeUrl, reason, seconds: rounded, time: formatTime(rounded) });
          lastSavedSecond = rounded;
        };

        directVideo.addEventListener('timeupdate', () => {
          const now = Date.now();
          if ((now - lastSavedAt) < SAVE_EVERY_MS) return;
          lastSavedAt = now;
          persistDirect('timeupdate').catch(() => {});
        });

        directVideo.addEventListener('pause', () => { persistDirect('pause').catch(() => {}); });
        directVideo.addEventListener('seeking', () => { persistDirect('seeking').catch(() => {}); });
        directVideo.addEventListener('ended', () => { persistDirect('ended').catch(() => {}); });

        window.addEventListener('beforeunload', () => { persistDirect('beforeunload').catch(() => {}); });
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) persistDirect('hidden').catch(() => {});
        });

        return;
      }

      const playerFrame = framePlayer.element;

      const playerState = { currentTime: 0, duration: 0, state: -1, isReady: false, readyAt: 0, resumeRequest: null };
      startYouTubeBridge(playerFrame, playerState);

      function resumeYouTubeFromSaved(targetSeconds) {
        const target = Math.max(0, Number(targetSeconds) || 0);
        if (!Number.isFinite(target)) return;

        const request = {
          id: Date.now() + Math.random(),
          target,
          tries: 0,
          finished: false
        };

        playerState.resumeRequest = request;

        const maxTries = 12;
        const retryDelayMs = 450;

        const attempt = () => {
          const active = playerState.resumeRequest;
          if (!active || active.id !== request.id || active.finished) return;

          active.tries += 1;
          sendPlayerCommand(playerFrame, 'seekTo', [target, true]);
          sendPlayerCommand(playerFrame, 'playVideo');
          sendPlayerCommand(playerFrame, 'getCurrentTime');

          window.setTimeout(() => {
            const latest = playerState.resumeRequest;
            if (!latest || latest.id !== request.id || latest.finished) return;

            const current = Number(playerState.currentTime || 0);
            const closeEnough = Number.isFinite(current) && Math.abs(current - target) <= 2;
            const movedForward = Number.isFinite(current) && current >= Math.max(0, target - 2);

            if (closeEnough || movedForward) {
              latest.finished = true;
              return;
            }

            if (latest.tries >= maxTries) {
              console.warn('AnimeTracker: resume iframe não confirmou seek no tempo esperado', {
                target,
                current,
                tries: latest.tries
              });
              return;
            }

            attempt();
          }, retryDelayMs);
        };

        if (playerState.isReady) {
          attempt();
          return;
        }

        const waitStartedAt = Date.now();
        const waitInterval = window.setInterval(() => {
          const active = playerState.resumeRequest;
          if (!active || active.id !== request.id || active.finished) {
            window.clearInterval(waitInterval);
            return;
          }

          const waitedMs = Date.now() - waitStartedAt;
          if (playerState.isReady || waitedMs >= 2500) {
            window.clearInterval(waitInterval);
            attempt();
          }
        }, 100);
      }

      const saved = record[PROGRESS_FIELD][episodeUrl];
      const savedSeconds = Number(saved?.time || 0);

      if (savedSeconds > MIN_PROGRESS_SECONDS) {
        renderResumePrompt(
          playerFrame,
          savedSeconds,
          () => {
            resumeYouTubeFromSaved(savedSeconds);
          },
          async () => {
            const fresh = await getStorage([STORAGE_KEY]);
            const map = fresh[STORAGE_KEY] || {};
            const rec = ensureAnimeRecord(map, animeKey);
            delete rec[PROGRESS_FIELD][episodeUrl];
            await setStorage({ [STORAGE_KEY]: map });
            sendPlayerCommand(playerFrame, 'seekTo', [0, true]);
            sendPlayerCommand(playerFrame, 'pauseVideo');
          }
        );
      }

      let lastSavedAt = 0;
      let lastSavedSecond = -1;

      const persist = async (reason) => {
        const current = Number(playerState.currentTime || 0);
        const duration = Number(playerState.duration || 0);
        if (!Number.isFinite(current)) return;

        const rounded = Math.floor(current);
        const nearEnd = Number.isFinite(duration) && duration > 0 && current >= Math.max(0, duration - END_THRESHOLD_SECONDS);

        const fresh = await getStorage([STORAGE_KEY]);
        const map = fresh[STORAGE_KEY] || {};
        const rec = ensureAnimeRecord(map, animeKey);

        if (nearEnd || reason === 'ended') {
          delete rec[PROGRESS_FIELD][episodeUrl];
          await setStorage({ [STORAGE_KEY]: map });
          console.debug('AnimeTracker:progress cleared (iframe)', { anime: animeKey, episodio: episodeUrl, reason, at: formatTime(rounded) });
          return;
        }

        if (rounded < MIN_PROGRESS_SECONDS) return;
        if (reason === 'timeupdate' && rounded === lastSavedSecond) return;

        rec[PROGRESS_FIELD][episodeUrl] = {
          time: rounded,
          duration: Number.isFinite(duration) ? Math.floor(duration) : null,
          updatedAt: Date.now()
        };

        await setStorage({ [STORAGE_KEY]: map });
        console.debug('AnimeTracker:progress saved (iframe)', { anime: animeKey, episodio: episodeUrl, reason, seconds: rounded, time: formatTime(rounded) });
        lastSavedSecond = rounded;
      };

      window.setInterval(() => {
        if (playerState.state !== 1) return;
        const now = Date.now();
        if ((now - lastSavedAt) < SAVE_EVERY_MS) return;
        lastSavedAt = now;
        persist('timeupdate').catch(() => {});
      }, 1000);

      window.addEventListener('message', event => {
        if (event.source !== playerFrame.contentWindow) return;
        let payload = event.data;
        if (typeof payload === 'string') {
          try { payload = JSON.parse(payload); } catch (e) { return; }
        }
        if (!payload || payload.event !== 'onStateChange') return;
        const state = Number(payload.info);
        if (state === 2) persist('pause').catch(() => {});
        if (state === 0) persist('ended').catch(() => {});
      });

      window.addEventListener('beforeunload', () => { persist('beforeunload').catch(() => {}); });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) persist('hidden').catch(() => {});
      });

      console.debug('AnimeTracker: resume tracking ativo dentro do iframe');
    }

    bootFrameResume().catch(e => console.error('AnimeTracker: frame resume boot error', e));
    return;
  }

  const isEpisodePage = /\/episodio\/[^\/]+\/$/.test(location.href);
  
  if (isEpisodePage) {
    const pageTitle = document.title;
    const animeName = pageTitle
      .replace(/\s+Episodio\s+\d+.*$/i, '')
      .replace(/\s+Online.*$/i, '')
      .replace(/\s+-\s+Animes Online.*$/i, '')
      .trim();

    const currentEpUrl = location.href;
    const STORAGE_KEY = 'animes';
    const PROGRESS_FIELD = 'episodeProgress';
    const MIN_PROGRESS_SECONDS = 8;
    const SAVE_EVERY_MS = 5000;
    const END_THRESHOLD_SECONDS = 15;

    function normalizeNameKey(value) {
      return (value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    }

    function getStorage(keys) {
      return new Promise(resolve => chrome.storage.local.get(keys, resolve));
    }

    function setStorage(payload) {
      return new Promise(resolve => chrome.storage.local.set(payload, resolve));
    }

    function findAnimeStorageKey(animes) {
      for (const name in animes) {
        const normalizedStored = normalizeNameKey(name);
        const normalizedCurrent = normalizeNameKey(animeName);
        if (
          normalizedStored === normalizedCurrent ||
          normalizedStored.includes(normalizedCurrent) ||
          normalizedCurrent.includes(normalizedStored)
        ) {
          return name;
        }
      }
      return animeName;
    }

    function normalizeFrameUrl(url) {
      return (url || '').toString().split('#')[0];
    }

    function ensureAnimeRecord(animes, key) {
      if (!animes[key]) {
        animes[key] = { vistos: [], favorito: false, url: '', image: null, [PROGRESS_FIELD]: {} };
      }

      if (!Array.isArray(animes[key].vistos)) animes[key].vistos = [];
      if (!animes[key][PROGRESS_FIELD] || typeof animes[key][PROGRESS_FIELD] !== 'object') {
        animes[key][PROGRESS_FIELD] = {};
      }

      return animes[key];
    }

    function formatTime(seconds) {
      const total = Math.max(0, Math.floor(Number(seconds) || 0));
      const mins = Math.floor(total / 60);
      const secs = total % 60;
      return `${mins}:${String(secs).padStart(2, '0')}`;
    }

    function seekVideo(video, seconds) {
      const safe = Math.max(0, Number(seconds) || 0);
      const apply = () => {
        try {
          video.currentTime = safe;
        } catch (e) {
          console.error('AnimeTracker: seek error', e);
        }
      };

      if (video.readyState >= 1) {
        apply();
        return;
      }

      video.addEventListener('loadedmetadata', apply, { once: true });
    }

    function waitForEpisodeVideo(timeoutMs = 30000) {
      return new Promise(resolve => {
        const immediate = document.querySelector('.html5-main-video') || document.querySelector('video');
        if (immediate) {
          console.debug('AnimeTracker: vídeo encontrado imediatamente para resume tracking');
          resolve(immediate);
          return;
        }

        const startedAt = Date.now();
        const observer = new MutationObserver(() => {
          const video = document.querySelector('.html5-main-video') || document.querySelector('video');
          if (video) {
            observer.disconnect();
            console.debug('AnimeTracker: vídeo encontrado via MutationObserver para resume tracking');
            resolve(video);
            return;
          }

          if ((Date.now() - startedAt) >= timeoutMs) {
            observer.disconnect();
            resolve(null);
          }
        });

        observer.observe(document.documentElement || document.body, { childList: true, subtree: true });

        setTimeout(() => {
          observer.disconnect();
          const fallback = document.querySelector('.html5-main-video') || document.querySelector('video') || null;
          if (!fallback) {
            console.warn('AnimeTracker: nenhum vídeo encontrado para resume tracking (possível iframe externo/cross-origin)');
          }
          resolve(fallback);
        }, timeoutMs);
      });
    }

    function renderResumePrompt(video, savedSeconds, onResume, onRestart) {
      const existing = document.querySelector('.anime-tracker-resume-tag');
      if (existing) existing.remove();

      const host = video.closest('.html5-video-container') || video.parentElement || document.body;
      if (!host) return;

      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';

      const tag = document.createElement('div');
      tag.className = 'anime-tracker-resume-tag';
      tag.innerHTML = `
        <div class="anime-tracker-resume-header">
          <svg class="anime-tracker-resume-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          <span class="anime-tracker-resume-title">Retomar episódio?</span>
        </div>
        <div class="anime-tracker-resume-text">Você parou em <span class="anime-tracker-resume-time">${formatTime(savedSeconds)}</span></div>
        <div class="anime-tracker-resume-actions">
          <button type="button" class="anime-tracker-resume-btn anime-tracker-resume-yes">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
            Voltar de onde parou
          </button>
          <button type="button" class="anime-tracker-resume-btn anime-tracker-resume-no">Começar do início</button>
        </div>
      `;

      tag.querySelector('.anime-tracker-resume-yes').addEventListener('click', () => {
        onResume();
        tag.remove();
      });

      tag.querySelector('.anime-tracker-resume-no').addEventListener('click', () => {
        onRestart();
        tag.remove();
      });

      host.appendChild(tag);
    }

    function findNextEpisodeUrl() {
      const directSelectors = [
        'a[rel="next"][href]',
        'a.next[href]',
        '.naveps a[href*="/episodio/"]',
        '.nav-episode a[href*="/episodio/"]'
      ];

      for (const selector of directSelectors) {
        const links = Array.from(document.querySelectorAll(selector));
        for (const link of links) {
          const text = (link.textContent || '').trim().toLowerCase();
          if (link.rel === 'next' || /proximo|pr[oó]ximo|next/.test(text)) {
            return new URL(link.getAttribute('href'), location.href).href;
          }
        }
      }

      const episodeLinks = Array.from(document.querySelectorAll('.episodios li .episodiotitle a[href], .episodios li a[href]'))
        .map(link => new URL(link.getAttribute('href'), location.href).href);

      const current = normalizeFrameUrl(currentEpUrl);
      const index = episodeLinks.findIndex(href => normalizeFrameUrl(href) === current);
      if (index > -1 && index < (episodeLinks.length - 1)) {
        return episodeLinks[index + 1];
      }

      return null;
    }

    async function registerEpisodeFrameContext(animeKey, nextEpisodeUrl) {
      const iframes = Array.from(document.querySelectorAll('iframe.metaframe[src], .play-box-iframe iframe[src], iframe[src*="blogger.com/video.g"]'));
      if (!iframes.length) {
        console.warn('AnimeTracker: nenhum iframe de player encontrado para registrar contexto');
        return;
      }

      const now = Date.now();
      const contextPatch = {};
      iframes.forEach(frame => {
        const src = normalizeFrameUrl(frame.getAttribute('src'));
        if (!src) return;
        contextPatch[src] = {
          animeName: animeKey,
          episodeUrl: currentEpUrl,
          nextEpisodeUrl: nextEpisodeUrl || null,
          updatedAt: now
        };
      });

      const data = await getStorage([FRAME_CONTEXT_KEY]);
      const currentMap = data[FRAME_CONTEXT_KEY] || {};
      const oneDayMs = 24 * 60 * 60 * 1000;
      const filtered = Object.fromEntries(
        Object.entries(currentMap).filter(([_, value]) => (now - Number(value?.updatedAt || 0)) < oneDayMs)
      );

      const nextMap = Object.assign({}, filtered, contextPatch);
      await setStorage({ [FRAME_CONTEXT_KEY]: nextMap });
      console.debug('AnimeTracker: contexto de iframe registrado', { total: Object.keys(contextPatch).length });
    }

    async function bootEpisodeResume() {
      console.debug('AnimeTracker: boot resume iniciado', { url: currentEpUrl, inIframe: window.top !== window });
      const response = await getStorage([STORAGE_KEY]);
      const animes = response[STORAGE_KEY] || {};
      const animeKey = findAnimeStorageKey(animes);
      const animeRecord = ensureAnimeRecord(animes, animeKey);
      const nextEpisodeUrl = findNextEpisodeUrl();

      if (!animeRecord.vistos.includes(currentEpUrl)) {
        animeRecord.vistos.push(currentEpUrl);
      }

      await setStorage({ [STORAGE_KEY]: animes });
      await registerEpisodeFrameContext(animeKey, nextEpisodeUrl);

      const hasIframePlayer = !!document.querySelector('iframe[src*="blogger.com/video.g"], iframe.metaframe');
      if (hasIframePlayer) {
        console.debug('AnimeTracker: player em iframe detectado; tracking ocorrerá dentro do frame do player');
        return;
      }

      const video = await waitForEpisodeVideo();
      if (!video) return;

      console.debug('AnimeTracker: listeners de resume conectados ao player');

      const saved = animeRecord[PROGRESS_FIELD][currentEpUrl];
      const savedSeconds = Number(saved?.time || 0);

      if (savedSeconds > MIN_PROGRESS_SECONDS) {
        renderResumePrompt(
          video,
          savedSeconds,
          () => seekVideo(video, savedSeconds),
          async () => {
            const reload = await getStorage([STORAGE_KEY]);
            const map = reload[STORAGE_KEY] || {};
            const record = ensureAnimeRecord(map, animeKey);
            delete record[PROGRESS_FIELD][currentEpUrl];
            await setStorage({ [STORAGE_KEY]: map });
            seekVideo(video, 0);
          }
        );
      }

      let lastSavedAt = 0;
      let lastSavedSecond = -1;

      const persist = async (reason) => {
        const current = Number(video.currentTime || 0);
        const duration = Number(video.duration || 0);
        if (!Number.isFinite(current)) return;

        const rounded = Math.floor(current);
        const nearEnd = Number.isFinite(duration) && duration > 0 && current >= Math.max(0, duration - END_THRESHOLD_SECONDS);

        const reload = await getStorage([STORAGE_KEY]);
        const map = reload[STORAGE_KEY] || {};
        const record = ensureAnimeRecord(map, animeKey);

        if (nearEnd || reason === 'ended') {
          delete record[PROGRESS_FIELD][currentEpUrl];
          await setStorage({ [STORAGE_KEY]: map });
          console.debug('AnimeTracker:progress cleared', {
            anime: animeKey,
            episodio: currentEpUrl,
            reason,
            at: formatTime(rounded)
          });
          return;
        }

        if (rounded < MIN_PROGRESS_SECONDS) return;
        if (reason === 'timeupdate' && rounded === lastSavedSecond) return;

        record[PROGRESS_FIELD][currentEpUrl] = {
          time: rounded,
          duration: Number.isFinite(duration) ? Math.floor(duration) : null,
          updatedAt: Date.now()
        };

        await setStorage({ [STORAGE_KEY]: map });
        console.debug('AnimeTracker:progress saved', {
          anime: animeKey,
          episodio: currentEpUrl,
          reason,
          seconds: rounded,
          time: formatTime(rounded)
        });
        lastSavedSecond = rounded;
      };

      video.addEventListener('timeupdate', () => {
        const now = Date.now();
        if ((now - lastSavedAt) < SAVE_EVERY_MS) return;
        lastSavedAt = now;
        persist('timeupdate').catch(() => {});
      });

      video.addEventListener('pause', () => { persist('pause').catch(() => {}); });
      video.addEventListener('seeking', () => { persist('seeking').catch(() => {}); });
      video.addEventListener('ended', () => { persist('ended').catch(() => {}); });

      window.addEventListener('beforeunload', () => { persist('beforeunload').catch(() => {}); });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) persist('hidden').catch(() => {});
      });
    }

    bootEpisodeResume().catch(e => console.error('AnimeTracker: resume boot error', e));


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
