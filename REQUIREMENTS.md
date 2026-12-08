# ASTROPRISMA Terminal — System Requirements

This project runs **100% locally** with zero external `npm` packages. It relies solely on the Node.js standard library and a local [Ollama](https://ollama.com/) instance for AI Game Master turn resolution.

---

## 1. Runtime & Software

| Component | Requirement | Notes |
| --- | --- | --- |
| **Node.js** | `>= 18.0.0` (20+ LTS recommended) | Required for native `fetch()`, `node:http`, `node:crypto`, and ES modules (`.mjs`). |
| **npm dependencies** | **None** | Pure Node.js standard library (`astroprisma-app/server.mjs`) and vanilla HTML/CSS/JS frontend. |
| **Ollama** | Latest desktop app or CLI | Required for `/api/turn` GM narration, rules adjudication, and model discovery (`/api/tags`). |
| **Web Browser** | Modern Chromium, Firefox, or Safari | Used for the SVG hex map, polyhedral dice tray, and persistent dossier UI. |
| **Operating System** | macOS, Linux, or Windows | Double-click launcher (`Launch Astroprisma.command`) is macOS-specific; all platforms can run `node astroprisma-app/server.mjs` or `npm start`. |

---

## 2. Ollama Model Requirements

- **Default model:** `llama3.2:latest` (overridable via `OLLAMA_MODEL` env var or the in-app **OLLAMA** dropdown).
- **Capabilities needed:** Chat completion (`/api/chat`) with JSON-formatted responses (`format: "json"`). Embedding-only models are automatically filtered out by the server.
- **Context & generation settings used by the server:**
  - `num_ctx`: `4096`
  - `num_predict`: `650`
  - `temperature`: `0.7`
  - Request timeout: `180s`

### Pull the default model
```bash
ollama pull llama3.2:latest
```
*(You may pull any other chat-capable Ollama model and select it directly from the top HUD bar or the character creation modal.)*

---

## 3. Environment Variables (Optional)

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3141` | HTTP port bound to `127.0.0.1`. |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Base URL of your running Ollama server. |
| `OLLAMA_MODEL` | `llama3.2:latest` | Fallback model used when a campaign does not specify one. |

---

## 4. Network & Storage

- **Bind address:** `127.0.0.1` (localhost only).
- **Cloud tokens:** `0` — all campaign state, dice RNG (`crypto.randomInt`), rule lookups, and AI GM calls stay local unless you explicitly select a `:cloud` Ollama model.
- **Local persistence (`saves/`):** Automatically created on startup (git-ignored):
  - `saves/campaign.json` — current spacefarer, starship, hex map, combat, and feed state.
  - `saves/narrative.txt` — chronological plain-text campaign logbook (rotated to `saves/narrative_backup_<timestamp>.txt` when starting a new campaign).
