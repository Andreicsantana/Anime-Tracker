<div align="center">

<img src="anime-tracker-extension/icons/icon128.png" width="96" height="96" alt="Anime Tracker Icon" />

# Anime Tracker

**A Manifest V3 browser extension for tracking watched episodes, favorites, and playback progress on `animesonlinecc.to`.**

![Manifest](https://img.shields.io/badge/Manifest-V3-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![API](https://img.shields.io/badge/Metadata-Jikan%20API-2E51A2?style=for-the-badge)
![Storage](https://img.shields.io/badge/Storage-Local%20Only-10B981?style=for-the-badge)

</div>

---

## Overview

**Anime Tracker** injects directly into `animesonlinecc.to` pages and embedded video players (Blogger, YouTube) to add native-like tracking and playback features:

- Track exactly which episodes you have watched (individually or in bulk).
- Resume playback from where you left off.
- Skip intros (`+90s`) and jump to the next episode without leaving the player.
- Bookmark favorite anime and monitor completion progress from a central popup.
- Enrich each title with metadata (score, airing status, broadcast day, synopsis, studio, genres) fetched from the [Jikan API](https://jikan.moe/) (unofficial MyAnimeList API).

> [!NOTE]
> All user data is stored locally via `chrome.storage.local` — nothing is sent to external tracking servers.

---

## Features

| Area | Capabilities |
|---|---|
| **Episode Tracking** | Mark episodes as watched individually or in bulk (*"Mark all"*) on the anime page |
| **Favorites** | One-click favorite button on anime detail pages |
| **Playback Resume** | Saves video timestamps and prompts *"Resume episode?"* when reopening |
| **Player Overlay** | Floating **Skip Intro** (up to 90s) and **Next Episode** buttons (with countdown in the final 90s) |
| **Jikan Metadata** | Score, status (airing/finished), broadcast day, total episodes, studio, genres, and synopsis with a 24h local cache |
| **Favorites Popup** | Searchable, paginated list of favorited anime with `watched/available` progress bars and light/dark themes |

---

## Installation

### Chrome / Edge / Brave (Developer Mode)

1. Download or clone this repository.
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the [`anime-tracker-extension`](anime-tracker-extension) folder.
5. Visit `https://animesonlinecc.to/*` — the favorite button and episode controls will appear automatically.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...** and select [`anime-tracker-extension/manifest.json`](anime-tracker-extension/manifest.json).

> [!NOTE]
> Temporary add-ons in Firefox are removed when the browser restarts. Permanent installation requires packaging and signing via [addons.mozilla.org](https://addons.mozilla.org/).

Reload the extension from the extensions page whenever you edit `manifest.json`, `content.js`, or `style.css`.

---

## Project Structure

```text
anime-tracker-extension/
├── manifest.json         # MV3 configuration, permissions, and content scripts
├── content.js            # Logic injected into site pages and player iframes
├── anime-meta.js         # Jikan API client, normalization, and 24h metadata cache
├── style.css             # Styles for buttons, player overlay, and resume prompt
├── icons/                # Extension icons (16, 32, 48, 128 px)
└── popup/
    ├── popup.html        # Favorites popup markup
    ├── popup.css         # Light/dark popup theme
    └── popup.js          # List rendering, search, pagination, and progress bars
```

---

## Permissions

| Permission | Purpose |
|---|---|
| `storage` | Persists favorites, watched episodes, playback progress, and metadata cache locally |
| `host_permissions` (`api.jikan.moe`) | Fetches public anime metadata from the Jikan API |
| `content_scripts` | Restricted to `animesonlinecc.to` and Blogger/YouTube embed domains for the player overlay |

No network requests are made outside of the Jikan API.

---

## Cross-Frame Injection Architecture

The extension registers `content_scripts` with `"all_frames": true`, so `content.js` runs across multiple frame contexts:

### Execution Contexts

- **Main Page (`animesonlinecc.to`)**: Registers current episode data, resolves the next episode URL, and saves player context to `chrome.storage.local`.
- **Blogger Iframe (`www.blogger.com/video.g*`)**: Handles resume tracking on Blogger-hosted players and acts as a navigation bridge when child iframes cannot access `top`.
- **YouTube Embed Iframe (`youtube.com/embed/*`, `youtube-nocookie.com/embed/*`, `youtube.googleapis.com/embed/*`)**: Holds the actual player DOM (`#movie_player`, `video`) and mounts the custom overlay.

### Inter-Frame Context Flow

1. On the episode page, the extension detects player iframes.
2. For each `src`, it stores a context entry in `episodeFrameContext` containing `animeName`, `episodeUrl`, `nextEpisodeUrl`, and `updatedAt`.
3. Inside the player iframe, `content.js` reads this context to enable playback resume and the **Skip Intro** / **Next Episode** overlay.

### UI Stability & Fullscreen

Custom controls are never injected into dynamic YouTube containers (such as `.ytp-right-controls` or `.ytp-chrome-controls`), as YouTube re-renders them. Instead, the overlay mounts inside `#movie_player`:

```text
#movie_player → .anime-player-overlay → custom buttons
```

Because `.anime-player-overlay` is a child of `#movie_player` with `position: absolute`, a high `z-index`, and scoped `pointer-events`, it stays visible and interactive in fullscreen mode. When origin restrictions prevent direct DOM access from another frame, coordination falls back to `chrome.storage` and `postMessage`.

---

## Storage & Cache Keys

| Key (`chrome.storage.local`) | Contents |
|---|---|
| `animes` | Watched episodes, favorite status, URL, poster image, and metadata per anime |
| `episodeProgress` | Playback timestamp progress per episode |
| `episodeFrameContext` | Cross-frame context map (`page ↔ player iframes`) |
| `theme` | Popup light/dark theme preference |
| Jikan Metadata | 24-hour local cache (see `isFreshCache` in [`anime-meta.js`](anime-tracker-extension/anime-meta.js)) |

---

## Development Notes

- Updated `matches` in `manifest.json`? Reload the extension in the browser.
- If the overlay does not appear, verify in DevTools that the active console context is the `embed/*` frame.
- This extension relies on the current HTML structure of `animesonlinecc.to` (e.g., `.sheader`, `.episodios li`, `.poster img`); site layout changes may require updating selectors in [`content.js`](anime-tracker-extension/content.js).

---

## Disclaimer

This project is a personal MVP with no official affiliation with `animesonlinecc.to`, MyAnimeList, or the Jikan API. Use at your own risk and respect the terms of service of all involved platforms.
