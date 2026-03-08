# Anime Tracker — extensao MVP

Extensao para acompanhar episodios vistos, favoritos, progresso de reproducao e mostrar informacoes de anime em paginas do `animesonlinecc.to`.

## Funcionalidades principais

- Marcar episodio como visto (individual e em lote)
- Favoritar anime na pagina de detalhe
- Resume de reproducao por episodio (salva e retoma ponto)
- Overlay no player com:
	- `Pular abertura` (Skip Intro, ate 90s)
	- `Proximo episodio` (janela final de 90s, com contagem opcional)
- Enriquecimento de metadados via Jikan API com cache local

## Instalacao rapida (Chrome / Edge)

1. Abra `chrome://extensions/` e ative `Developer mode`.
2. Clique em `Load unpacked` e selecione a pasta `anime-tracker-extension`.
3. Recarregue a extensao sempre que alterar `manifest.json`, `content.js` ou `style.css`.
4. Abra uma pagina em `https://animesonlinecc.to/*`.

## Arquitetura de injecao HTML entre iframes

Esta extensao usa `content_scripts` com `all_frames: true`, entao o mesmo `content.js` pode executar em multiplos contextos de frame.

### Contextos de execucao

- `main page` (`animesonlinecc.to`):
	- registra dados do episodio atual
	- resolve URL do proximo episodio
	- salva contexto do player em `chrome.storage.local`
- `iframe blogger` (`www.blogger.com/video.g*`):
	- faz resume tracking no player hospedado nesse frame
	- atua como ponte para navegacao quando iframe filho nao consegue acessar `top`
- `iframe embed YouTube` (`youtube.com/embed/*`, `youtube-nocookie.com/embed/*`, `youtube.googleapis.com/embed/*` com e sem `www`):
	- contem o DOM real do player (`#movie_player`, `video`)
	- injeta overlay customizado diretamente em `#movie_player`

### Fluxo de contexto entre frames

1. Na pagina de episodio, a extensao identifica os iframes de player.
2. Para cada `src`, salva um contexto em `episodeFrameContext`:
	 - `animeName`
	 - `episodeUrl`
	 - `nextEpisodeUrl`
	 - `updatedAt`
3. Quando o script roda dentro do iframe de player, ele le esse contexto e aplica:
	 - resume de reproducao
	 - overlay com `Pular abertura` e `Proximo episodio`

### Regra de estabilidade da UI

Os controles customizados NAO sao injetados em containers dinamicos do YouTube, como:

- `.ytp-right-controls`
- `.ytp-left-controls`
- `.ytp-chrome-controls`

Esses elementos podem ser re-renderizados pelo player e remover elementos injetados.

Em vez disso, a extensao usa sempre o container estavel:

- `#movie_player`

Estrutura alvo:

`#movie_player -> .anime-player-overlay -> botoes customizados`

### Fullscreen

Quando o fullscreen entra no `#movie_player`, o overlay permanece visivel porque:

- continua como filho de `#movie_player`
- usa `position: absolute`
- usa `z-index` alto
- usa `pointer-events` controlado para clique apenas nos botoes

### Same-origin x cross-origin

- Se o script estiver no frame certo (embed do YouTube), ele manipula o DOM normalmente.
- Se estiver em outro frame sem acesso ao DOM do embed por restricao de origem, ele nao tenta forcar injecao nesse DOM.
- Nesses casos, usa storage e `postMessage` para coordenar navegacao/estado entre contextos permitidos.

## Dados e cache

- Chave principal: `animes`
- Progresso por episodio: `episodeProgress`
- Mapa de contexto entre frames: `episodeFrameContext`
- Metadados Jikan: cache local por 24h

## Observacoes de desenvolvimento

- Mudou `matches` no `manifest.json`? Recarregue a extensao.
- Se o overlay nao aparecer, confirme no DevTools se o contexto ativo e o frame `embed/*` com `Anime Tracker Extension`.
