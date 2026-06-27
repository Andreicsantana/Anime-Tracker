<p align="center">
  <img src="anime-tracker-extension/icons/icon128.png" width="96" height="96" alt="Ícone do Anime Tracker" />
</p>

<h1 align="center">Anime Tracker</h1>

<p align="center">
  Extensão de navegador para acompanhar episódios vistos, favoritos e progresso de animes no <code>animesonlinecc.to</code>.
</p>

---

## Visão geral

O **Anime Tracker** é uma extensão (Manifest V3) que se injeta nas páginas do `animesonlinecc.to` e nos players de vídeo embutidos (Blogger, YouTube) para adicionar uma camada de controle que o site não oferece nativamente:

- saber exatamente quais episódios você já viu;
- retomar a reprodução de onde parou;
- pular abertura e ir para o próximo episódio sem sair do player;
- favoritar animes e ver o progresso de cada um num popup central;
- enriquecer cada anime com metadados (nota, status, dia de exibição, sinopse etc.) buscados na [Jikan API](https://jikan.moe/) (API não oficial do MyAnimeList).

Todos os dados ficam salvos localmente via `chrome.storage.local` — nada é enviado para servidores próprios.

## Funcionalidades

| Área | O que faz |
|---|---|
| **Episódios** | Marca episódio como visto individualmente ou em lote ("marcar todos") na página do anime |
| **Favoritos** | Botão de favoritar na página de detalhe do anime |
| **Resume de reprodução** | Salva o tempo do vídeo e oferece "Retomar episódio?" ao reabrir |
| **Overlay do player** | Botões flutuantes de **Pular abertura** (até 90s) e **Próximo episódio** (com contagem nos últimos 90s) |
| **Metadados (Jikan API)** | Nota, status (em andamento/finalizado), dia de exibição, episódios totais, estúdio, gêneros e sinopse, com cache local de 24h |
| **Popup de favoritos** | Lista buscável e paginada dos animes favoritados, com progresso (`assistidos/disponíveis`), barra de progresso e tema claro/escuro |

## Capturas de tela

> Adicione aqui screenshots reais do popup e do overlay do player ao publicar a extensão (ex.: `docs/popup-light.png`, `docs/popup-dark.png`, `docs/overlay.png`).

## Instalação

### Chrome / Edge / Brave (modo desenvolvedor)

1. Baixe ou clone este repositório.
2. Acesse `chrome://extensions/` (ou `edge://extensions/`).
3. Ative o **Modo do desenvolvedor** no canto superior direito.
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta `anime-tracker-extension`.
5. Acesse uma página em `https://animesonlinecc.to/*` — o botão de favoritar e os controles de episódio devem aparecer.

### Firefox

1. Acesse `about:debugging#/runtime/this-firefox`.
2. Clique em **Carregar extensão temporária** (*Load Temporary Add-on*) e selecione o arquivo `manifest.json` dentro de `anime-tracker-extension`.

> Extensões temporárias no Firefox são removidas ao reiniciar o navegador. Para uso permanente, é necessário empacotar e assinar via [addons.mozilla.org](https://addons.mozilla.org/).

Sempre que alterar `manifest.json`, `content.js` ou `style.css`, recarregue a extensão na página de extensões para aplicar as mudanças.

## Estrutura do projeto

```
anime-tracker-extension/
├── manifest.json        # Configuração da extensão (MV3), permissões e content scripts
├── content.js            # Lógica injetada nas páginas do site e nos iframes de player
├── anime-meta.js          # Cliente da Jikan API + normalização e cache de metadados
├── style.css              # Estilos dos botões, overlay do player e cartão de retomada
├── icons/                  # Ícones da extensão (16, 32, 48, 128px)
└── popup/
    ├── popup.html          # Marcação do popup de favoritos
    ├── popup.css           # Tema claro/escuro do popup
    └── popup.js            # Lista, busca, paginação e progresso dos favoritos
```

## Permissões usadas

- `storage` — para salvar favoritos, episódios vistos, progresso e cache de metadados localmente.
- `host_permissions` para `api.jikan.moe` — para buscar metadados públicos dos animes.
- `content_scripts` restritos a `animesonlinecc.to` e aos domínios de embed do Blogger/YouTube, necessários para o overlay do player funcionar dentro dos iframes.

A extensão não solicita nenhuma permissão de rede além da Jikan API e não envia dados para fora do navegador do usuário.

## Arquitetura de injeção entre iframes

A extensão usa `content_scripts` com `all_frames: true`, então o mesmo `content.js` executa em múltiplos contextos de frame.

### Contextos de execução

- **Página principal** (`animesonlinecc.to`)
  - Registra dados do episódio atual.
  - Resolve a URL do próximo episódio.
  - Salva o contexto do player em `chrome.storage.local`.
- **Iframe do Blogger** (`www.blogger.com/video.g*`)
  - Faz o resume tracking no player hospedado nesse frame.
  - Atua como ponte de navegação quando o iframe filho não consegue acessar `top`.
- **Iframe de embed do YouTube** (`youtube.com/embed/*`, `youtube-nocookie.com/embed/*`, `youtube.googleapis.com/embed/*`, com e sem `www`)
  - Contém o DOM real do player (`#movie_player`, `video`).
  - Injeta o overlay customizado diretamente em `#movie_player`.

### Fluxo de contexto entre frames

1. Na página do episódio, a extensão identifica os iframes de player.
2. Para cada `src`, salva um contexto em `episodeFrameContext` com `animeName`, `episodeUrl`, `nextEpisodeUrl` e `updatedAt`.
3. Quando o script roda dentro do iframe de player, ele lê esse contexto e aplica:
   - resume de reprodução;
   - overlay com **Pular abertura** e **Próximo episódio**.

### Regra de estabilidade da UI

Os controles customizados **não** são injetados em containers dinâmicos do YouTube, como `.ytp-right-controls`, `.ytp-left-controls` e `.ytp-chrome-controls` — esses elementos podem ser re-renderizados pelo player e remover o que foi injetado.

Em vez disso, a extensão sempre usa o container estável `#movie_player`:

```
#movie_player → .anime-player-overlay → botões customizados
```

### Fullscreen

Ao entrar em fullscreen dentro de `#movie_player`, o overlay permanece visível porque:

- continua como filho de `#movie_player`;
- usa `position: absolute`;
- usa `z-index` alto;
- usa `pointer-events` controlado para clicar apenas nos botões.

### Same-origin x cross-origin

- Se o script estiver no frame correto (embed do YouTube), ele manipula o DOM normalmente.
- Se estiver em outro frame sem acesso ao DOM do embed por restrição de origem, ele não tenta forçar a injeção nesse DOM.
- Nesses casos, usa `chrome.storage` e `postMessage` para coordenar navegação/estado entre os contextos permitidos.

## Dados e cache

| Chave (`chrome.storage.local`) | Conteúdo |
|---|---|
| `animes` | Episódios vistos, favorito, URL, imagem e metadados por anime |
| `episodeProgress` | Progresso de reprodução por episódio |
| `episodeFrameContext` | Mapa de contexto entre frames (página ↔ iframes do player) |
| `theme` | Preferência de tema claro/escuro do popup |
| Metadados Jikan | Cache local com validade de 24h (ver `isFreshCache` em `anime-meta.js`) |

## Sobre o ícone

O ícone é a letra **"A"** (de Anime Tracker), desenhada a partir do glifo geométrico da fonte Poppins Bold, com fundo **transparente** e um tratamento neon/cibernético: gradiente diagonal ciano → violeta → magenta sobre a letra e uma aura luminosa (glow em múltiplas camadas) ao redor, remetendo à estética de interfaces holográficas/sci-fi. Os arquivos estão em `icons/` nos tamanhos `16`, `32`, `48` e `128` px, conforme exigido pelo Chrome/Firefox — os tamanhos menores usam uma variante de aura mais compacta para manter a letra nítida mesmo em poucos pixels.

## Notas de desenvolvimento

- Mudou `matches` no `manifest.json`? Recarregue a extensão.
- Se o overlay não aparecer, confirme no DevTools se o contexto ativo é o frame `embed/*` (filtre por "Anime Tracker" no seletor de contexto).
- A extensão depende da estrutura HTML atual do `animesonlinecc.to` (seletores como `.sheader`, `.episodios li`, `.poster img`); mudanças no site podem exigir ajustes nos seletores em `content.js`.

## Aviso

Este projeto é um MVP para uso pessoal e não tem qualquer vínculo oficial com o `animesonlinecc.to`, com o MyAnimeList ou com a Jikan API. Use por sua conta e risco e respeite os termos de uso dos serviços envolvidos.
