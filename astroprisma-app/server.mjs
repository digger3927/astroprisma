import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const SAVES_DIR = path.join(WORKSPACE_ROOT, 'saves');
const CAMPAIGN_PATH = path.join(SAVES_DIR, 'campaign.json');
const NARRATIVE_PATH = path.join(SAVES_DIR, 'narrative.txt');

fs.mkdirSync(SAVES_DIR, { recursive: true });

const catalog = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'catalog.json'), 'utf8'));
const pages = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pages.json'), 'utf8'));

const PORT = Number(process.env.PORT || 3141);
const OLLAMA_HOST = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
const DEFAULT_OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.2:latest';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

// --- Dice RNG Helpers ---
function rollDie(sides) {
  return crypto.randomInt(1, sides + 1);
}

function generateDicePool() {
  const many = (sides, n) => Array.from({ length: n }, () => rollDie(sides));
  const d66 = () => {
    const tens = rollDie(6);
    const ones = rollDie(6);
    return { tens, ones, value: tens * 10 + ones };
  };
  return {
    d4: many(4, 3),
    d6: many(6, 6),
    d8: many(8, 3),
    d10: many(10, 6),
    d12: many(12, 2),
    d20: many(20, 2),
    d66: [d66(), d66()]
  };
}

// --- Hex Map Helpers ---
const hexById = new Map(catalog.hexMap.map((h) => [h.id, h]));

function hexDistance(a, b) {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  const ds = (-a.q - a.r) - (-b.q - b.r);
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds));
}

function getAdjacentHexIds(hexId) {
  const current = hexById.get(Number(hexId));
  if (!current) return [];
  return catalog.hexMap
    .filter((h) => h.id !== 0 && h.id !== current.id && hexDistance(current, h) === 1)
    .map((h) => h.id);
}

// --- Narrative File Persistence ---
function formatTimestamp(iso = new Date().toISOString()) {
  return iso.replace('T', ' ').slice(0, 19);
}

function appendNarrativeEntry(sections) {
  const block = sections.filter(Boolean).join('\n') + '\n';
  fs.appendFileSync(NARRATIVE_PATH, block, 'utf8');
}

function initializeNarrativeFile(campaign) {
  if (fs.existsSync(NARRATIVE_PATH)) {
    const existing = fs.readFileSync(NARRATIVE_PATH, 'utf8').trim();
    if (existing.length > 0) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      fs.renameSync(NARRATIVE_PATH, path.join(SAVES_DIR, `narrative_backup_${stamp}.txt`));
    }
  }
  const p = campaign.player;
  const s = campaign.starship;
  const header = [
    '========================================================================',
    `ASTROPRISMA // LOGBOOK: ${campaign.map.systemName.toUpperCase()}`,
    `Spacefarer: ${p.name}${p.pronouns ? ` (${p.pronouns})` : ''} — ${p.origin} / ${p.role}`,
    `Starship: ${s.name} (${s.model})`,
    `Started: ${formatTimestamp(campaign.createdAt)}`,
    '========================================================================',
    ''
  ].join('\n');
  fs.writeFileSync(NARRATIVE_PATH, header, 'utf8');
}

// --- Campaign State Helpers ---
function loadCampaign() {
  if (!fs.existsSync(CAMPAIGN_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(CAMPAIGN_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function saveCampaign(campaign) {
  campaign.updatedAt = new Date().toISOString();
  fs.writeFileSync(CAMPAIGN_PATH, JSON.stringify(campaign, null, 2), 'utf8');
  return campaign;
}

function buildNewCampaign({
  playerName,
  pronouns = '',
  originId,
  roleId,
  activeSkillName,
  starshipId,
  starshipName,
  systemName,
  mode = 'journaling',
  ollamaModel = DEFAULT_OLLAMA_MODEL
}) {
  const origin = catalog.origins.find((o) => o.id === originId) || catalog.origins[0];
  const role = catalog.roles.find((r) => r.id === roleId) || catalog.roles[0];
  const ship = catalog.starships.find((s) => s.id === starshipId) || catalog.starships[0];
  const chosenSkill =
    role.activeSkills.find((sk) => sk.name === activeSkillName) || role.activeSkills[0];

  const hexes = {};
  for (const h of catalog.hexMap) {
    hexes[h.id] = {
      id: h.id,
      label: h.label,
      ring: h.ring,
      explored: h.id === 0,
      type: h.id === 0 ? 'star' : '',
      title: h.id === 0 ? 'Central Star' : '',
      summary: '',
      planetShape: '',
      satellites: []
    };
  }

  const invSlots = [
    ...origin.items,
    ...role.startingItems,
    `Scraps: ${origin.scraps}`
  ];
  while (invSlots.length < 8) invSlots.push('');

  const weapons = [
    origin.weapons[0] ? { ...origin.weapons[0] } : { name: '', effect: '', mods: [] },
    origin.weapons[1] ? { ...origin.weapons[1] } : { name: '', effect: '', mods: [] }
  ];

  const memorySlots = Array.from({ length: 6 }, (_, idx) => {
    const item = origin.hacksAndDrones[idx];
    return {
      slot: idx + 1,
      locked: idx >= 3,
      name: item ? item.name : '',
      cost: item ? item.cost : '',
      type: item ? item.type : ''
    };
  });

  const cybertech = Array.from({ length: 6 }, (_, idx) => ({
    slot: idx + 1,
    name: origin.cybertech[idx] || '',
    effect: ''
  }));

  const modules = Array.from({ length: 4 }, (_, idx) => {
    const m = ship.modules[idx];
    return m ? { ...m } : { name: '', slotType: 'Open', effect: '' };
  });

  const now = new Date().toISOString();
  const campaign = {
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    mode,
    cycle: 0,
    ollamaModel: ollamaModel || DEFAULT_OLLAMA_MODEL,
    ollamaHistory: [],
    player: {
      name: (playerName || 'Spacefarer').trim(),
      pronouns: (pronouns || '').trim(),
      origin: origin.name,
      role: role.name,
      passiveSkill: role.passive,
      activeSkills: [{ name: chosenSkill.name, effect: chosenSkill.effect, usedThisCycle: false }],
      stats: { ...origin.stats },
      hp: 20,
      maxHp: 20,
      energy: 20,
      maxEnergy: 20,
      armor: origin.armorBonus,
      exp: 0,
      scraps: origin.scraps,
      serum: 0,
      hyperdrive: 0,
      statusConditions: {
        stun: 0,
        breach: 0,
        shock: 0,
        silence: 0,
        immunity: 0,
        overheat: 0
      },
      favor: { warg: 0, isf: 0, medusa: 0, corsair: 0, synth: 0 },
      weapons,
      memorySlots,
      cybertech,
      inventory: invSlots.slice(0, 8),
      scars: [],
      notes: ''
    },
    starship: {
      name: (starshipName || ship.name).trim(),
      model: ship.name,
      hull: ship.hull,
      maxHull: ship.hull,
      fuel: 20,
      maxFuel: 20,
      shields: 0,
      control: { ...ship.control },
      engines: { ...ship.engines },
      modules,
      cargoHold: ['', '', '', '', '', ''],
      connections: [],
      crew: []
    },
    map: {
      systemName: (systemName || 'Astra-IX').trim(),
      currentHex: 0,
      hexes
    },
    combat: {
      active: false,
      mode: 'none',
      round: 0,
      turnOrder: [],
      enemies: [],
      actionDice: []
    },
    lastDiceRolls: [],
    lastChoices: [
      {
        id: 'depart-inner',
        label: 'Ignite Thrusters (Pick Hex 1–6)',
        detail: 'Click any glowing Inner Ring hex (1–6) on the Star System Map to start Cycle 1 and make your first Exploration Roll.',
        kind: 'move'
      },
      {
        id: 'ask-oracle-opening',
        label: 'Consult the ORACLE™',
        detail: 'Ask the Oracle why your spacefarer is entering this uncharted star system.',
        kind: 'oracle'
      }
    ],
    feed: [
      {
        id: crypto.randomUUID(),
        cycle: 0,
        hex: 0,
        timestamp: now,
        kind: 'system',
        text: `SYSTEM INITIALIZED // ${(playerName || 'Spacefarer').trim()} (${origin.name} / ${role.name}) aboard the ${(starshipName || ship.name).trim()} is positioned at the central STAR of system "${(systemName || 'Astra-IX').trim()}". Choose an adjacent Inner Ring hex (1–6) on the map or write your opening log entry to begin Cycle 1.`
      }
    ]
  };

  initializeNarrativeFile(campaign);
  return saveCampaign(campaign);
}

// --- Deterministic Exploration Pre-Resolver (keeps local Ollama fast & 100% rules-accurate) ---
const FACTION_BY_D10 = [
  { min: 1, max: 2, id: 'corsair', name: 'Corsair Syndicate', pages: [55, 56] },
  { min: 3, max: 4, id: 'warg', name: 'W.A.R.G.', pages: [49, 50] },
  { min: 5, max: 6, id: 'medusa', name: 'Medusa Sector', pages: [53, 54] },
  { min: 7, max: 8, id: 'isf', name: 'Intersolar Federation', pages: [51, 52] },
  { min: 9, max: 10, id: 'synth', name: 'Synth Arch', pages: [57, 58] }
];

const PLANET_TYPES = {
  1: { name: 'Gaian', page: 40 },
  2: { name: 'Calorian', page: 41 },
  3: { name: 'Vaporian', page: 40 },
  4: { name: 'Aquarian', page: 39 },
  5: { name: 'Sylvanian', page: 41 },
  6: { name: 'Ecumenopolis', page: 42 }
};

function getPlanetShape(ring, d6) {
  if (ring === 'outer') {
    if (d6 <= 2) return 'Two Moons';
    if (d6 <= 4) return 'Ringed Planet';
    return 'Giant Planet';
  }
  if (ring === 'middle') {
    if (d6 <= 2) return 'One Moon';
    if (d6 <= 4) return 'Two Moons';
    return 'Medium Planet';
  }
  if (d6 <= 2) return 'Small Planet';
  if (d6 <= 4) return 'One Moon';
  return 'Void Planet';
}

function preResolveExploration(campaign, hexId) {
  const hex = campaign.map.hexes[hexId];
  const ring = hex.ring;
  const ringPage = ring === 'outer' ? 34 : ring === 'middle' ? 35 : 36;
  const expRoll = rollDie(6);
  const rolls = [
    {
      label: `${ring.toUpperCase()} Ring Exploration (Hex ${hexId})`,
      kind: 'exploration',
      dice: [{ sides: 6, value: expRoll, role: 'Exploration' }],
      outcome: ''
    }
  ];
  const refPages = new Set([ringPage]);
  let summaryNote = '';
  let defaultType = 'neutral';
  let defaultTitle = `Hex ${hexId}`;

  if (expRoll === 1) {
    const fRoll = rollDie(10);
    const fac = FACTION_BY_D10.find((f) => fRoll >= f.min && fRoll <= f.max);
    rolls[0].outcome = '1 -> Settlement';
    rolls.push({
      label: 'Controlling Faction Roll',
      kind: 'table',
      dice: [{ sides: 10, value: fRoll, role: 'Faction' }],
      outcome: fac.name
    });
    refPages.add(31);
    refPages.add(32);
    defaultType = 'settlement';
    defaultTitle = `${fac.name} Settlement`;
    summaryNote = `Settlement controlled by ${fac.name}. Full Hull repair on entry; refuel at 3 Scraps/Fuel; trade/Wiredoc/Headquarters available.`;
  } else if (expRoll === 2) {
    const oeRoll = rollDie(6);
    const specRoll = rollDie(6);
    const parity = oeRoll % 2 === 1 ? 'ODD' : 'EVEN';
    rolls[0].outcome = `2 -> ${ring.toUpperCase()} Ring Event`;
    rolls.push(
      { label: 'Event Table (Odd/Even)', kind: 'table', dice: [{ sides: 6, value: oeRoll, role: 'Table' }], outcome: `${oeRoll} (${parity})` },
      { label: 'Specific Event Roll', kind: 'table', dice: [{ sides: 6, value: specRoll, role: 'Event' }], outcome: `Entry #${specRoll}` }
    );
    defaultType = 'neutral';
    defaultTitle = `${ring.toUpperCase()} Ring Event (${parity} #${specRoll})`;
    summaryNote = `Ring Event (${ring} ring, ${parity} table, entry #${specRoll}). Read the corresponding entry from Core Book page ${ringPage}.`;
  } else if (expRoll === 3) {
    const typeRoll = rollDie(6);
    const specRoll = rollDie(6);
    rolls[0].outcome = '3 -> Hostile Encounter';
    rolls.push(
      { label: 'Hostile Category', kind: 'table', dice: [{ sides: 6, value: typeRoll, role: 'Type' }], outcome: `Category #${typeRoll}` },
      { label: 'Hostile Specific', kind: 'table', dice: [{ sides: 6, value: specRoll, role: 'Event' }], outcome: `Entry #${specRoll}` }
    );
    refPages.add(37);
    refPages.add(59);
    refPages.add(62);
    defaultType = 'hostile';
    defaultTitle = `Hostile Encounter (${typeRoll}-${specRoll})`;
    summaryNote = `Hostile Encounter (Category ${typeRoll}, Entry ${specRoll} on page 37).`;
  } else if (expRoll === 4) {
    const typeRoll = rollDie(6);
    const specRoll = rollDie(6);
    rolls[0].outcome = '4 -> Neutral Encounter';
    rolls.push(
      { label: 'Neutral Category', kind: 'table', dice: [{ sides: 6, value: typeRoll, role: 'Type' }], outcome: `Category #${typeRoll}` },
      { label: 'Neutral Specific', kind: 'table', dice: [{ sides: 6, value: specRoll, role: 'Event' }], outcome: `Entry #${specRoll}` }
    );
    refPages.add(38);
    defaultType = 'neutral';
    defaultTitle = `Neutral Encounter (${typeRoll}-${specRoll})`;
    summaryNote = `Neutral Encounter (Category ${typeRoll}, Entry ${specRoll} on page 38). Note: if Category=1, no encounter occurs.`;
  } else if (expRoll === 5) {
    const shapeRoll = rollDie(6);
    const typeRoll = rollDie(6);
    const spotRoll = rollDie(6);
    const shape = getPlanetShape(ring, shapeRoll);
    const pType = PLANET_TYPES[typeRoll];
    rolls[0].outcome = '5 -> Planet';
    rolls.push(
      { label: 'Planet Shape', kind: 'table', dice: [{ sides: 6, value: shapeRoll, role: 'Shape' }], outcome: shape },
      { label: 'Planet Type', kind: 'table', dice: [{ sides: 6, value: typeRoll, role: 'Biome' }], outcome: pType.name },
      { label: 'Landing Spot', kind: 'table', dice: [{ sides: 6, value: spotRoll, role: 'Spot' }], outcome: `Spot #${spotRoll}` }
    );
    refPages.add(pType.page);
    defaultType = 'planet';
    defaultTitle = `${pType.name} (${shape})`;
    summaryNote = `Discovered ${shape} — ${pType.name} planet, Landing Spot #${spotRoll}.`;
  } else {
    const fRoll = rollDie(10);
    const encRoll = rollDie(6);
    const fac = FACTION_BY_D10.find((f) => fRoll >= f.min && fRoll <= f.max);
    const favorVal = campaign.player.favor[fac.id] ?? 0;
    const stance = favorVal >= 0 ? 'Neutral (Favor >= 0)' : 'Hostile (Favor < 0)';
    rolls[0].outcome = '6 -> Faction Encounter';
    rolls.push(
      { label: 'Faction Roll', kind: 'table', dice: [{ sides: 10, value: fRoll, role: 'Faction' }], outcome: `${fac.name} — ${stance}` },
      { label: 'Faction Encounter #', kind: 'table', dice: [{ sides: 6, value: encRoll, role: 'Event' }], outcome: `Entry #${encRoll}` }
    );
    refPages.add(48);
    fac.pages.forEach((p) => refPages.add(p));
    defaultType = 'faction';
    defaultTitle = `${fac.name} (${stance.split(' ')[0]})`;
    summaryNote = `Faction Encounter with ${fac.name} (${stance}), Entry #${encRoll}.`;
  }

  // Mark hex explored immediately so state stays consistent even if player stops mid-scene
  hex.explored = true;
  hex.type = defaultType;
  hex.title = defaultTitle;

  return { rolls, refPages: Array.from(refPages), summaryNote, defaultType, defaultTitle };
}

function selectCompactRuleContext(campaign, actionType, playerText, extraPageNums = []) {
  const needed = new Set(extraPageNums);
  const lower = (playerText || '').toLowerCase();
  const hex = campaign.map.hexes[campaign.map.currentHex];
  const hexType = (hex?.type || '').toLowerCase();

  if (needed.size === 0) {
    if (hexType.includes('settlement') || lower.includes('settlement') || lower.includes('buy') || lower.includes('sell') || lower.includes('refuel') || lower.includes('repair')) {
      needed.add(31);
      needed.add(32);
    }
    if (campaign.combat.active || actionType === 'combat' || lower.includes('attack') || lower.includes('fight') || lower.includes('hack') || lower.includes('shoot')) {
      needed.add(17);
      needed.add(21);
      needed.add(28);
    }
    if (lower.includes('talk') || lower.includes('social') || lower.includes('persuade') || lower.includes('connection')) {
      needed.add(12);
    }
  }

  // Cap at 2 focused pages (~1400 chars each) so local Ollama models stay fast and focused
  return Array.from(needed)
    .slice(0, 2)
    .map((p) => `--- CORE BOOK PAGE ${p} ---\n${(pages[String(p)] || '').slice(0, 1400)}`)
    .join('\n\n');
}

// --- Ollama API Integration ---
async function fetchOllamaModels() {
  const res = await fetch(`${OLLAMA_HOST}/api/tags`);
  if (!res.ok) throw new Error(`Ollama returned ${res.status}`);
  const data = await res.json();
  return (data.models || [])
    .filter((m) => !(m.capabilities || []).includes('embedding') || (m.capabilities || []).includes('completion'))
    .filter((m) => !m.name.includes('embed'))
    .map((m) => ({
      name: m.name,
      parameterSize: m.details?.parameter_size || '',
      family: m.details?.family || '',
      isCloud: m.name.includes(':cloud') || Boolean(m.remote_host)
    }));
}

async function callOllamaChat(model, messages) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 180_000);

  try {
    const res = await fetch(`${OLLAMA_HOST}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: true,
        format: 'json',
        think: false,
        options: {
          num_ctx: 4096,
          num_predict: 650,
          temperature: 0.7
        },
        messages
      })
    });

    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(`Ollama error (${res.status}): ${errTxt}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const chunk = JSON.parse(trimmed);
          if (chunk.error) throw new Error(chunk.error);
          if (chunk.message?.content) content += chunk.message.content;
        } catch (err) {
          if (err instanceof SyntaxError) continue;
          throw err;
        }
      }
    }
    if (buffer.trim()) {
      try {
        const chunk = JSON.parse(buffer.trim());
        if (chunk.message?.content) content += chunk.message.content;
      } catch {}
    }

    return parseLooseJson(content);
  } finally {
    clearTimeout(timeout);
  }
}

function parseLooseJson(raw) {
  const trimmed = (raw || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error(`Model did not return valid JSON: ${trimmed.slice(0, 200)}`);
  }
}

function normalizeTurnOutput(rawOut, preExploration) {
  const out = rawOut && typeof rawOut === 'object' ? rawOut : {};
  const preRolls = preExploration?.rolls || [];
  const modelRolls = Array.isArray(out.diceRolls)
    ? out.diceRolls
        .filter((r) => r && r.label && Array.isArray(r.dice))
        .map((r) => ({
          label: String(r.label),
          kind: ['exploration', 'challenge', 'oracle', 'combat', 'damage', 'starship', 'table'].includes(r.kind)
            ? r.kind
            : 'table',
          dice: r.dice.map((d) => ({
            sides: Number(d.sides || 6),
            value: Number(d.value || 1),
            role: String(d.role || 'Die')
          })),
          playerMod: typeof r.playerMod === 'number' ? r.playerMod : undefined,
          opponentMod: typeof r.opponentMod === 'number' ? r.opponentMod : undefined,
          outcome: String(r.outcome || '')
        }))
    : [];

  // Pre-resolved exploration rolls come first; avoid duplicating them if the model echoed them
  const combinedRolls = [...preRolls];
  for (const mr of modelRolls) {
    const dup = preRolls.some((pr) => pr.label.toLowerCase() === mr.label.toLowerCase());
    if (!dup) combinedRolls.push(mr);
  }

  const choices = Array.isArray(out.choices) && out.choices.length
    ? out.choices.slice(0, 4).map((c, idx) => ({
        id: String(c.id || `choice-${idx + 1}`),
        label: String(c.label || `Option ${idx + 1}`),
        detail: String(c.detail || ''),
        kind: ['narrative', 'combat', 'oracle', 'move', 'settlement', 'social'].includes(c.kind)
          ? c.kind
          : 'narrative'
      }))
    : [
        { id: 'explore-further', label: 'Investigate closer', detail: 'Examine the scene or hail anyone nearby.', kind: 'narrative' },
        { id: 'consult-oracle', label: 'Consult ORACLE™', detail: 'Ask the Oracle for deeper insight.', kind: 'oracle' }
      ];

  return {
    gmNarrative: String(out.gmNarrative || 'The sensors hum quietly across the sector as you weigh your next move.'),
    mechanicsSummary: String(out.mechanicsSummary || preExploration?.summaryNote || 'Turn resolved.'),
    diceRolls: combinedRolls,
    stateUpdates: out.stateUpdates && typeof out.stateUpdates === 'object' ? out.stateUpdates : {},
    choices
  };
}

function applyStateUpdates(campaign, updates = {}) {
  const p = campaign.player;
  const s = campaign.starship;
  const numClamp = (val, min, max) => Math.max(min, Math.min(max, Math.round(val)));

  if (typeof updates.hp === 'number') p.hp = numClamp(updates.hp, 0, p.maxHp);
  if (typeof updates.energy === 'number') p.energy = numClamp(updates.energy, 0, p.maxEnergy);
  if (typeof updates.armor === 'number') p.armor = Math.max(0, Math.round(updates.armor));
  if (typeof updates.exp === 'number') p.exp = Math.max(0, Math.round(updates.exp));
  if (typeof updates.scraps === 'number') p.scraps = Math.max(0, Math.round(updates.scraps));
  if (typeof updates.serum === 'number') p.serum = Math.max(0, Math.round(updates.serum));
  if (typeof updates.hyperdrive === 'number') p.hyperdrive = numClamp(updates.hyperdrive, 0, 5);

  if (typeof updates.hull === 'number') s.hull = numClamp(updates.hull, 0, s.maxHull);
  if (typeof updates.fuel === 'number') s.fuel = numClamp(updates.fuel, 0, s.maxFuel);
  if (typeof updates.shields === 'number') s.shields = Math.max(0, Math.round(updates.shields));

  if (updates.statusConditions && typeof updates.statusConditions === 'object') {
    for (const [k, v] of Object.entries(updates.statusConditions)) {
      if (k in p.statusConditions && typeof v === 'number') {
        p.statusConditions[k] = Math.max(0, Math.round(v));
      }
    }
  }

  if (updates.favorDeltas && typeof updates.favorDeltas === 'object') {
    for (const [k, v] of Object.entries(updates.favorDeltas)) {
      if (k in p.favor && typeof v === 'number') {
        p.favor[k] += Math.round(v);
      }
    }
  }

  if (Array.isArray(updates.removeItems)) {
    for (const rem of updates.removeItems) {
      if (typeof rem !== 'string') continue;
      const idx = p.inventory.findIndex((item) => item && item.toLowerCase().includes(rem.toLowerCase()));
      if (idx !== -1) p.inventory[idx] = '';
    }
  }

  if (Array.isArray(updates.addItems)) {
    for (const item of updates.addItems) {
      if (typeof item !== 'string' || !item.trim()) continue;
      const emptyIdx = p.inventory.findIndex((x) => !x);
      if (emptyIdx !== -1) {
        p.inventory[emptyIdx] = item;
      } else {
        const cargoIdx = s.cargoHold.findIndex((x) => !x);
        if (cargoIdx !== -1) s.cargoHold[cargoIdx] = item;
      }
    }
  }

  if (Array.isArray(updates.addWeapons)) {
    for (const w of updates.addWeapons) {
      if (!w?.name) continue;
      const emptyIdx = p.weapons.findIndex((x) => !x || !x.name);
      if (emptyIdx !== -1) {
        p.weapons[emptyIdx] = { name: w.name, effect: w.effect || '', mods: [] };
      }
    }
  }

  if (Array.isArray(updates.addHacksOrDrones)) {
    for (const hd of updates.addHacksOrDrones) {
      if (!hd?.name) continue;
      const slot = p.memorySlots.find((m) => !m.locked && !m.name);
      if (slot) {
        slot.name = hd.name;
        slot.cost = hd.cost || '';
        slot.type = hd.type || 'Hack';
      }
    }
  }

  if (Array.isArray(updates.addCybertech)) {
    for (const c of updates.addCybertech) {
      if (!c?.name) continue;
      const slot = p.cybertech.find((x) => !x.name);
      if (slot) {
        slot.name = c.name;
        slot.effect = c.effect || '';
      }
    }
  }

  if (Array.isArray(updates.addScars)) {
    for (const scar of updates.addScars) {
      if (typeof scar === 'string' && scar && !p.scars.includes(scar)) p.scars.push(scar);
    }
  }

  if (updates.hexUpdate && typeof updates.hexUpdate.id === 'number') {
    const h = campaign.map.hexes[updates.hexUpdate.id];
    if (h) {
      if (typeof updates.hexUpdate.explored === 'boolean') h.explored = updates.hexUpdate.explored;
      if (updates.hexUpdate.type) h.type = updates.hexUpdate.type;
      if (updates.hexUpdate.title) h.title = updates.hexUpdate.title;
      if (updates.hexUpdate.summary) h.summary = updates.hexUpdate.summary;
      if (updates.hexUpdate.planetShape) h.planetShape = updates.hexUpdate.planetShape;
    }
  }

  if (updates.combat && typeof updates.combat === 'object') {
    campaign.combat = {
      active: Boolean(updates.combat.active),
      mode: updates.combat.mode || (updates.combat.active ? 'ground' : 'none'),
      round: updates.combat.round || (updates.combat.active ? 1 : 0),
      turnOrder: Array.isArray(updates.combat.turnOrder) ? updates.combat.turnOrder : [],
      enemies: Array.isArray(updates.combat.enemies) ? updates.combat.enemies : [],
      actionDice: Array.isArray(updates.combat.actionDice) ? updates.combat.actionDice : []
    };
  }

  if (updates.connectionUpsert && updates.connectionUpsert.name) {
    const c = updates.connectionUpsert;
    const existing = s.connections.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
    if (existing) {
      if (c.location) existing.location = c.location;
      if (typeof c.affinity === 'number') existing.affinity = c.affinity;
      if (c.notes) existing.notes = c.notes;
    } else {
      s.connections.push({
        name: c.name,
        location: c.location || `Hex ${campaign.map.currentHex}`,
        affinity: typeof c.affinity === 'number' ? c.affinity : 0,
        maxAffinity: 3,
        notes: c.notes || ''
      });
    }
  }
}

const SYSTEM_PROMPT = `You are the ASTROPRISMA Game Master & ORACLE™ Rules Engine running a solo retrofuturistic sci-fi RPG.
The player focuses ONLY on roleplay, writing, and choices—YOU handle rules, dice resolution, and sheet updates.

CORE ASTROPRISMA RULES:
- Stats: VIGOR (vig), GRACE (gra), MIND (min), TECH (tec).
- Challenge Roll: 2xd10 (Player d10 + Stat vs Challenge d10 + Opponent Stat or 0 vs environment). Higher total wins.
- Oracle Yes/No (d6): 1=No,And; 2=No; 3=No,But; 4=Yes,But; 5=Yes; 6=Yes,And.
- Ground Combat: Turn order d10+GRA. Player gets 1 Main Action (Weapon/Hack/Cybertech/Drone/Escape) + 1 Side Action. Enemy rolls d10 on move list.
- Starship Combat: Player rolls Engines d6 Action Dice and spends them on ship modules. Enemy rolls d10 per Action. Shields block 1 hit each.
- NEVER invent random numbers: consume values IN ORDER from SERVER_DICE_POOL if you need extra rolls, and list them in diceRolls.

OUTPUT FORMAT: Respond ONLY with a single valid JSON object matching this exact structure:
{
  "gmNarrative": "2-3 vivid paragraphs describing the scene and outcome.",
  "mechanicsSummary": "1-line summary of rules/changes applied.",
  "diceRolls": [
    {
      "label": "Challenge Roll (GRACE)",
      "kind": "challenge",
      "dice": [{"sides": 10, "value": 7, "role": "Player"}, {"sides": 10, "value": 4, "role": "Challenge"}],
      "playerMod": 2,
      "opponentMod": 0,
      "outcome": "9 vs 4 -> SUCCESS"
    }
  ],
  "stateUpdates": {
    "hp": 20, "energy": 20, "armor": 0, "exp": 0, "scraps": 50, "serum": 0, "hyperdrive": 0,
    "hull": 20, "fuel": 19, "shields": 0,
    "favorDeltas": {"warg": 0, "isf": 0, "medusa": 0, "corsair": 0, "synth": 0},
    "addItems": [], "removeItems": [],
    "hexUpdate": {"id": 1, "explored": true, "type": "planet", "title": "Short Title", "summary": "1-sentence summary"}
  },
  "choices": [
    {"id": "c1", "label": "Short action title", "detail": "1-sentence description", "kind": "narrative"},
    {"id": "c2", "label": "Short action title", "detail": "1-sentence description", "kind": "social"}
  ]
}
Only include fields in stateUpdates that actually changed (or keep them at current values). Always return 2 to 4 choices.`;

function buildTurnUserPrompt(campaign, {
  playerText,
  actionType,
  movedFrom,
  movedTo,
  wasUnexplored,
  preExploration,
  dicePool,
  preRolledManual,
  ruleContext
}) {
  const currentHexObj = campaign.map.hexes[campaign.map.currentHex];
  const compactState = {
    cycle: campaign.cycle,
    currentHex: currentHexObj,
    player: {
      name: campaign.player.name,
      origin: campaign.player.origin,
      role: campaign.player.role,
      stats: campaign.player.stats,
      hp: campaign.player.hp,
      energy: campaign.player.energy,
      armor: campaign.player.armor,
      exp: campaign.player.exp,
      scraps: campaign.player.scraps,
      serum: campaign.player.serum,
      hyperdrive: campaign.player.hyperdrive,
      favor: campaign.player.favor,
      weapons: campaign.player.weapons.filter((w) => w?.name),
      memorySlots: campaign.player.memorySlots.filter((m) => m?.name),
      inventory: campaign.player.inventory.filter(Boolean)
    },
    starship: {
      name: campaign.starship.name,
      model: campaign.starship.model,
      hull: campaign.starship.hull,
      fuel: campaign.starship.fuel,
      shields: campaign.starship.shields,
      control: campaign.starship.control,
      engines: campaign.starship.engines,
      modules: campaign.starship.modules.filter((m) => m?.name)
    },
    combat: campaign.combat
  };

  return `STATE:
${JSON.stringify(compactState)}

SERVER_DICE_POOL (use in order for any additional rolls):
${JSON.stringify(dicePool)}
${preExploration ? `\nEXPLORATION ALREADY ROLLED BY SERVER:\n${JSON.stringify(preExploration.rolls)}\nSummary: ${preExploration.summaryNote}\n` : ''}${preRolledManual ? `\nPLAYER/ORACLE TRAY ROLL:\n${JSON.stringify(preRolledManual)}\n` : ''}${movedTo !== null && movedTo !== undefined ? `MOVEMENT: Moved from Hex ${movedFrom} to Hex ${movedTo} (${currentHexObj.ring} ring). Unexplored before arrival: ${wasUnexplored}.\n` : ''}ACTION TYPE: ${actionType}
PLAYER INPUT:
"""
${playerText}
"""
${ruleContext ? `\nCORE BOOK REFERENCE:\n${ruleContext}` : ''}`;
}

// --- HTTP Request Helpers ---
function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > 2_000_000) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
  });
}

// --- Server ---
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/models') {
      try {
        const models = await fetchOllamaModels();
        return sendJson(res, 200, { ok: true, host: OLLAMA_HOST, models, defaultModel: DEFAULT_OLLAMA_MODEL });
      } catch (err) {
        return sendJson(res, 200, { ok: false, host: OLLAMA_HOST, models: [], defaultModel: DEFAULT_OLLAMA_MODEL, error: err.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      const campaign = loadCampaign();
      const narrativeText = fs.existsSync(NARRATIVE_PATH) ? fs.readFileSync(NARRATIVE_PATH, 'utf8') : '';
      return sendJson(res, 200, {
        campaign,
        catalog,
        adjacentHexIds: campaign ? getAdjacentHexIds(campaign.map.currentHex) : [],
        narrativeText
      });
    }

    if (req.method === 'GET' && pathname === '/api/narrative') {
      const text = fs.existsSync(NARRATIVE_PATH) ? fs.readFileSync(NARRATIVE_PATH, 'utf8') : '';
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(text);
    }

    if (req.method === 'POST' && pathname === '/api/campaign/new') {
      const body = await readBody(req);
      const campaign = buildNewCampaign(body);
      return sendJson(res, 200, {
        campaign,
        adjacentHexIds: getAdjacentHexIds(campaign.map.currentHex),
        narrativeText: fs.readFileSync(NARRATIVE_PATH, 'utf8')
      });
    }

    if (req.method === 'POST' && pathname === '/api/campaign/save') {
      const body = await readBody(req);
      const existing = loadCampaign();
      if (!existing) return sendJson(res, 404, { error: 'No active campaign' });
      const updated = {
        ...existing,
        ollamaModel: body.ollamaModel || existing.ollamaModel || DEFAULT_OLLAMA_MODEL,
        player: body.player ? { ...existing.player, ...body.player } : existing.player,
        starship: body.starship ? { ...existing.starship, ...body.starship } : existing.starship,
        map: body.map ? { ...existing.map, ...body.map } : existing.map,
        combat: body.combat ? { ...existing.combat, ...body.combat } : existing.combat
      };
      saveCampaign(updated);
      return sendJson(res, 200, {
        campaign: updated,
        adjacentHexIds: getAdjacentHexIds(updated.map.currentHex)
      });
    }

    if (req.method === 'POST' && pathname === '/api/roll') {
      const body = await readBody(req);
      const campaign = loadCampaign();
      const kind = body.kind || 'custom';
      let result;

      if (kind === 'challenge') {
        const pVal = rollDie(10);
        const cVal = rollDie(10);
        const statKey = body.stat || 'vig';
        const pMod = Number(campaign?.player?.stats?.[statKey] ?? body.playerMod ?? 0);
        const oMod = Number(body.opponentMod ?? 0);
        const pTot = pVal + pMod;
        const cTot = cVal + oMod;
        result = {
          label: body.label || `Challenge Roll (${statKey.toUpperCase()})`,
          kind: 'challenge',
          dice: [
            { sides: 10, value: pVal, role: 'Player Die' },
            { sides: 10, value: cVal, role: 'Challenge Die' }
          ],
          playerMod: pMod,
          opponentMod: oMod,
          outcome: `${pTot} vs ${cTot} -> ${pTot > cTot ? 'SUCCESS' : 'FAILURE'}`
        };
      } else if (kind === 'oracle_yesno') {
        const d = rollDie(6);
        result = {
          label: body.label || 'ORACLE™ Yes/No',
          kind: 'oracle',
          dice: [{ sides: 6, value: d, role: 'Oracle d6' }],
          outcome: catalog.oracle.yesNo[String(d)]
        };
      } else if (kind === 'oracle_open') {
        const d1 = rollDie(6);
        const d2 = rollDie(6);
        const word = catalog.oracle.openEnded[String(d1)][String(d2)];
        result = {
          label: body.label || 'ORACLE™ Open-Ended',
          kind: 'oracle',
          dice: [
            { sides: 6, value: d1, role: 'Row' },
            { sides: 6, value: d2, role: 'Col' }
          ],
          outcome: `Prompt: ${word}`
        };
      } else {
        const sides = Number(body.sides || 6);
        const count = Math.min(8, Math.max(1, Number(body.count || 1)));
        const dice = Array.from({ length: count }, (_, i) => ({
          sides,
          value: rollDie(sides),
          role: count > 1 ? `Die ${i + 1}` : `d${sides}`
        }));
        const sum = dice.reduce((a, b) => a + b.value, 0);
        result = {
          label: body.label || `${count}d${sides}`,
          kind: 'table',
          dice,
          outcome: count > 1 ? `Total: ${sum}` : `Rolled ${sum}`
        };
      }

      if (campaign) {
        campaign.lastDiceRolls = [result];
        saveCampaign(campaign);
      }
      return sendJson(res, 200, { roll: result, campaign });
    }

    if (req.method === 'POST' && pathname === '/api/turn') {
      const body = await readBody(req);
      const campaign = loadCampaign();
      if (!campaign) return sendJson(res, 404, { error: 'No active campaign. Create a character first.' });

      if (body.ollamaModel) {
        campaign.ollamaModel = body.ollamaModel;
      }
      const model = campaign.ollamaModel || DEFAULT_OLLAMA_MODEL;

      const actionType = body.actionType || 'narrative';
      let playerText = (body.playerText || '').trim();
      let movedFrom = null;
      let movedTo = null;
      let wasUnexplored = false;
      let preExploration = null;

      if (actionType === 'move' && body.targetHex !== undefined && body.targetHex !== null) {
        const targetId = Number(body.targetHex);
        const adjacent = getAdjacentHexIds(campaign.map.currentHex);
        if (!adjacent.includes(targetId)) {
          return sendJson(res, 400, { error: `Hex ${targetId} is not adjacent to Hex ${campaign.map.currentHex}.` });
        }
        movedFrom = campaign.map.currentHex;
        movedTo = targetId;
        wasUnexplored = !campaign.map.hexes[targetId]?.explored;

        campaign.map.currentHex = targetId;
        campaign.cycle += 1;
        if (campaign.starship.fuel > 0) {
          campaign.starship.fuel = Math.max(0, campaign.starship.fuel - 1);
        } else {
          campaign.starship.hull = Math.max(0, campaign.starship.hull - 10);
        }
        if (campaign.player.hp >= campaign.player.maxHp) {
          campaign.player.energy = Math.min(campaign.player.maxEnergy, campaign.player.energy + 3);
        }
        for (const sk of campaign.player.activeSkills) sk.usedThisCycle = false;

        if (wasUnexplored) {
          preExploration = preResolveExploration(campaign, targetId);
        }

        if (!playerText) {
          playerText = wasUnexplored
            ? `I pilot the ${campaign.starship.name} into unexplored Hex ${targetId} (${campaign.map.hexes[targetId].ring.toUpperCase()} Ring) and scan the sector.`
            : `I navigate the ${campaign.starship.name} back to Hex ${targetId} (${campaign.map.hexes[targetId].title || 'explored sector'}).`;
        }
      }

      if (body.useHyperdrive && campaign.player.hyperdrive > 0) {
        campaign.player.hyperdrive -= 1;
        playerText = `[SPENDING 1 HYPERDRIVE ⚛] ${playerText}`;
      }

      if (!playerText) {
        return sendJson(res, 400, { error: 'Please write an action or select a choice.' });
      }

      const dicePool = generateDicePool();
      const ruleContext = selectCompactRuleContext(
        campaign,
        actionType,
        playerText,
        preExploration?.refPages || []
      );

      const userTurnPrompt = buildTurnUserPrompt(campaign, {
        playerText,
        actionType,
        movedFrom,
        movedTo,
        wasUnexplored,
        preExploration,
        dicePool,
        preRolledManual: body.preRolledManual || null,
        ruleContext
      });

      const history = Array.isArray(campaign.ollamaHistory) ? campaign.ollamaHistory.slice(-6) : [];
      const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        ...history,
        { role: 'user', content: userTurnPrompt }
      ];

      const rawOut = await callOllamaChat(model, messages);
      const out = normalizeTurnOutput(rawOut, preExploration);

      applyStateUpdates(campaign, out.stateUpdates);
      campaign.lastDiceRolls = out.diceRolls;
      campaign.lastChoices = out.choices;

      // Save compact turn history (without the raw Core Book pages) for coherence
      const compactAssistant = JSON.stringify({
        gmNarrative: out.gmNarrative,
        mechanicsSummary: out.mechanicsSummary,
        choices: out.choices.map((c) => c.label)
      });
      campaign.ollamaHistory = [
        ...history,
        { role: 'user', content: `[Cycle ${campaign.cycle}, Hex ${campaign.map.currentHex}] ${playerText}` },
        { role: 'assistant', content: compactAssistant }
      ].slice(-8);

      const now = new Date().toISOString();
      campaign.feed.push(
        {
          id: crypto.randomUUID(),
          cycle: campaign.cycle,
          hex: campaign.map.currentHex,
          timestamp: now,
          kind: 'player',
          text: playerText
        },
        {
          id: crypto.randomUUID(),
          cycle: campaign.cycle,
          hex: campaign.map.currentHex,
          timestamp: now,
          kind: 'gm',
          model,
          text: out.gmNarrative,
          mechanicsSummary: out.mechanicsSummary,
          rolls: campaign.lastDiceRolls,
          choices: campaign.lastChoices
        }
      );

      if (campaign.feed.length > 120) {
        campaign.feed = campaign.feed.slice(-120);
      }

      saveCampaign(campaign);

      const rollLines = out.diceRolls.map((r) => {
        const diceStr = (r.dice || []).map((d) => `d${d.sides}=${d.value}`).join(', ');
        return `  • ${r.label}: [${diceStr}] -> ${r.outcome}`;
      });

      appendNarrativeEntry([
        `------------------------------------------------------------------------`,
        `[CYCLE ${campaign.cycle} | HEX ${campaign.map.currentHex} (${campaign.map.hexes[campaign.map.currentHex]?.ring?.toUpperCase() || 'STAR'}) | ${formatTimestamp(now)}]`,
        '',
        'PLAYER:',
        playerText,
        '',
        ...(rollLines.length ? ['ROLLS:', ...rollLines, ''] : []),
        `ASTROPRISMA GM (${model}):`,
        out.gmNarrative,
        out.mechanicsSummary ? `[Mechanics: ${out.mechanicsSummary}]` : '',
        ''
      ]);

      return sendJson(res, 200, {
        campaign,
        adjacentHexIds: getAdjacentHexIds(campaign.map.currentHex),
        turn: out,
        narrativeText: fs.readFileSync(NARRATIVE_PATH, 'utf8')
      });
    }

    // Serve static files
    if (req.method === 'GET') {
      const safePath = pathname === '/' ? '/index.html' : pathname;
      const fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
      if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(fullPath).pipe(res);
    }

    res.writeHead(405);
    res.end('Method not allowed');
  } catch (err) {
    console.error('API error:', err);
    return sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`ASTROPRISMA Terminal (Ollama: ${OLLAMA_HOST}) running at http://127.0.0.1:${PORT}`);
});
