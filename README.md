```text
   ╔══════════════════════════════════════════════════════════════════════════╗
   ║  SYSTEM CONTROL v1.2 // ASTROPRISMA INTERACTIVE TERMINAL                 ║
   ║  STATUS: STANDBY  |  BIND: 127.0.0.1:3141  |  CLOUD TOKENS: 0            ║
   ╚══════════════════════════════════════════════════════════════════════════╝
```

# ASTROPRISMA // Interactive Solo-RPG Terminal

A self-contained, local-first web terminal and AI Game Master companion for **[ASTROPRISMA](https://crescent-chimera.itch.io)** — built to run on your own machine with **zero cloud tokens** and **zero `npm` dependencies**.

Explore a 37-hex star system, roll live polyhedral dice and the **ORACLE™**, manage your Spacefarer and Starship dossiers, and log your voyage in plain-text `.txt` archives while a local **Ollama** model adjudicates rules, tables, and narrative turns directly from the core reference data.

> [!NOTE]
> **ASTROPRISMA** is created and published by **Camila Mera / Crescent Chimera** (© Camila Mera, Crescent Chimera). This repository provides a local terminal interface for solo play. Rulebook PDFs and personal campaign saves are excluded via `.gitignore`.

---

## :: SYSTEM ARCHITECTURE

```text
astroprisma/
├── Launch Astroprisma.command   # macOS one-click launcher (starts server + opens browser)
├── package.json                 # Node.js >= 18 manifest (`npm start`, zero external deps)
├── REQUIREMENTS.md              # Detailed runtime, Ollama, and environment specs
├── astroprisma-app/
│   ├── server.mjs               # Node.js HTTP server, dice RNG, state engine, Ollama client
│   ├── public/
│   │   ├── index.html           # 3-tab terminal shell (Play, Dossier, Logbook)
│   │   ├── styles.css           # Deep-space & prism-stripe console stylesheet
│   │   └── app.js               # Interactive SVG hex map, dice tray, sheet & feed UI
│   └── data/
│       ├── catalog.json         # Origins, roles, starships, factions, ORACLE™ tables, 37-hex map
│       ├── pages.json           # Indexed rulebook pages for focused GM context
│       └── core_book.txt        # Extracted reference text
└── saves/                       # Auto-created at runtime (git-ignored)
    ├── campaign.json            # Auto-saved Spacefarer, Starship, Hex Map & Combat state
    └── narrative.txt            # Chronological campaign logbook (+ automatic backups)
```

---

## :: QUICK START // LAUNCH SEQUENCE

See [REQUIREMENTS.md](REQUIREMENTS.md) for the full compatibility checklist.

### 1. Prerequisites
- **Node.js `18+`** (20+ LTS recommended) — [nodejs.org](https://nodejs.org/)
- **Ollama** running locally — [ollama.com](https://ollama.com/)

Verify both are installed:
```bash
node --version
ollama --version
```

### 2. Initialize Local GM Model
Start Ollama and pull the default model (`llama3.2:latest`), or any chat-capable model you prefer:
```bash
ollama serve
ollama pull llama3.2:latest
```

### 3. Clone & Boot the Terminal
```bash
git clone https://github.com/digger3927/astroprisma.git
cd astroprisma
npm start
```
Or run Node directly:
```bash
node astroprisma-app/server.mjs
```

**macOS One-Click Launch:**
Double-click `Launch Astroprisma.command` in Finder to start the server and open your browser automatically. *(If macOS blocks an unsigned `.command` file, right-click → **Open**, or run `chmod +x "Launch Astroprisma.command"`.)*

### 4. Connect to Deck
Open your browser to:
```text
http://127.0.0.1:3141
```
On first launch, the **NEW SPACEFARER** initialization modal opens so you can configure your character, starship, star system name, play mode (`Journaling Mode` or `Quick Mode`), and Ollama GM model.

---

## :: TERMINAL MODULES

### 1. `PLAY // TERMINAL`
- **Star System Hex Map:** Interactive 37-hex radial SVG map centered on the **Central Star (`HEX 0`)**. Click any adjacent hex to jump (`-1 Fuel` & `+1 Cycle`, or `-10 Hull` if Fuel is `0`). Jumping automatically refreshes per-cycle active skills and restores `+3 Energy` when at full HP.
- **Live Polyhedral Dice Tray:** Cryptographic dice RNG (`crypto.randomInt`) with live die faces for:
  - `ORACLE™ YES/NO (d6)` & `ORACLE™ WORD (2d6)`
  - `CHALLENGE (2d10)` adding your `VIG`, `GRA`, `MIN`, or `TEC` stat modifier
  - Quick polyhedral rolls (`d4`, `d6`, `d8`, `d10`, `d12`, `d20`) and **USE IN TURN** to attach a manual roll directly to your next action
- **Spacefarer Log & Action Composer:** Transmit journal entries or actions (`Cmd/Ctrl + Enter`), select quick GM choice chips, or toggle **Spend 1 Hyperdrive ⚛**.
- **Active Combat HUD:** Displays round tracking, turn order, and enemy state whenever combat triggers.

### 2. `DOSSIER // SHEETS`
Persistent **SYSTEM CONTROL v1.2** character & starship spread, auto-saved immediately to `saves/campaign.json`:
- **6 Origins:** `Ecoterrorist`, `Astromancer`, `Glitchblade`, `Desperado`, `Wirehead`, `Chromeskin`
- **6 Crew Roles:** `Pilot`, `Medic`, `Mechanic`, `Navigator`, `Gunner`, `Marine`
- **4 Starship Chassis:** `Vector Ace Fighter`, `Smuggler Speeder`, `Duskwing`, `Scarab Interceptor`
- **5 Factions:** `W.A.R.G.`, `Intersolar Federation`, `Medusa Sector`, `Corsair Syndicate`, `Synth Arch`
- Full tracking for HP, Energy, Armor, EXP, Scraps, Serum, Hyperdrive, Status Conditions (`stun`, `breach`, `shock`, `silence`, `immunity`, `overheat`), Weapons, Memory Slots, Cybertech, Inventory, Cargo Hold, Crew, and Scars.

### 3. `LOGBOOK // .TXT`
- Every resolved turn and dice roll is appended to `saves/narrative.txt`.
- View, refresh, or download `narrative.txt` directly from the terminal.
- Starting a new campaign (`NEW`) automatically archives any non-empty logbook to `saves/narrative_backup_<timestamp>.txt`.

---

## :: ENVIRONMENT OVERRIDES

Customize port, Ollama endpoint, or fallback model at launch:

```bash
PORT=3141 \
OLLAMA_HOST=http://127.0.0.1:11434 \
OLLAMA_MODEL=llama3.2:latest \
npm start
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3141` | Local HTTP port (`127.0.0.1`) |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Ollama API base URL |
| `OLLAMA_MODEL` | `llama3.2:latest` | Default GM model if none is saved in `campaign.json` |

---

## :: TROUBLESHOOTING

- **No models appear in the `OLLAMA` dropdown:**
  Ensure Ollama is running (`ollama serve`) and at least one non-embedding chat model is pulled (`ollama list`). Refresh the browser page after pulling a model.
- **Port `3141` already in use (`EADDRINUSE`):**
  Another terminal instance is already running, or start on another port with `PORT=3142 npm start`.
- **Server fails to start with syntax/fetch errors:**
  Confirm `node --version` reports `v18.0.0` or newer.
- **Saving & resuming mid-session:**
  All edits on the Dossier tab and every resolved turn write directly to `saves/campaign.json`. You can close the browser or stop the server at any time and resume from the exact Cycle and Hex on next launch.
