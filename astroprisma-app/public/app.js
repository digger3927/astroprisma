const state = {
  campaign: null,
  catalog: null,
  models: [],
  defaultModel: 'llama3.2:latest',
  adjacentHexIds: [],
  narrativeText: '',
  isResolvingTurn: false,
  creation: {
    originId: 'astromancer',
    roleId: 'pilot',
    activeSkillName: 'SPLIT S',
    starshipId: 'vector-ace'
  }
};

// --- DOM Refs ---
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

async function api(url, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// --- Initialization ---
async function init() {
  bindTabs();
  bindPlayControls();
  bindCreationModal();

  const [data, modelInfo] = await Promise.all([api('/api/state'), api('/api/models')]);
  state.catalog = data.catalog;
  state.campaign = data.campaign;
  state.adjacentHexIds = data.adjacentHexIds || [];
  state.narrativeText = data.narrativeText || '';
  state.models = modelInfo.models || [];
  state.defaultModel = modelInfo.defaultModel || 'llama3.2:latest';

  populateModelSelects();
  renderCreationOptions();

  if (!state.campaign) {
    openCreateModal(false);
  } else {
    renderAll();
  }
}

function bindTabs() {
  $$('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      $$('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
      if (target === 'logbook') refreshLogbook();
    });
  });
}

function renderAll() {
  if (!state.campaign) return;
  renderTopHud();
  renderHexMap();
  renderDiceTray(state.campaign.lastDiceRolls || []);
  renderCombatPanel();
  renderFeed();
  renderChoices();
  renderSheet();
  $('#logbook-pre').textContent = state.narrativeText || '(Logbook empty)';
}

// --- Top HUD ---
function renderTopHud() {
  const c = state.campaign;
  $('#hdr-system').textContent = `SYSTEM: ${c.map.systemName.toUpperCase()} // ${c.player.name.toUpperCase()}`;
  $('#hud-cycle').textContent = c.cycle;
  $('#hud-hex').textContent = c.map.currentHex === 0 ? 'STAR' : `#${c.map.currentHex}`;
  $('#hud-hp').textContent = `${c.player.hp}/${c.player.maxHp}`;
  $('#hud-energy').textContent = `${c.player.energy}/${c.player.maxEnergy}`;
  $('#hud-hull').textContent = `${c.starship.hull}/${c.starship.maxHull}`;
  $('#hud-fuel').textContent = `${c.starship.fuel}/${c.starship.maxFuel}`;
  $('#hud-hyper').textContent = c.player.hyperdrive;
  const sel = $('#ollama-model-select');
  if (sel && c.ollamaModel) sel.value = c.ollamaModel;
  $('#composer-hyper-count').textContent = c.player.hyperdrive;
  const chk = $('#chk-hyperdrive');
  chk.disabled = c.player.hyperdrive <= 0;
  if (c.player.hyperdrive <= 0) chk.checked = false;
}

// --- Star System Hex Map (Flat-Top Axial) ---
function renderHexMap() {
  const svg = $('#hex-map-svg');
  const c = state.campaign;
  const hexes = state.catalog.hexMap;
  const currentId = c.map.currentHex;
  const adjSet = new Set(state.adjacentHexIds);
  const currentObj = c.map.hexes[currentId];
  $('#map-ring-label').textContent =
    currentId === 0 ? 'CENTRAL STAR' : `HEX ${currentId} // ${(currentObj?.ring || '').toUpperCase()} RING`;

  const size = 34;
  const sqrt3 = Math.sqrt(3);
  const toXY = (q, r) => ({
    x: size * 1.5 * q,
    y: size * sqrt3 * (r + q / 2)
  });

  const hexPoints = (cx, cy, rad) => {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI / 180) * (60 * i);
      pts.push(`${(cx + rad * Math.cos(ang)).toFixed(1)},${(cy + rad * Math.sin(ang)).toFixed(1)}`);
    }
    return pts.join(' ');
  };

  let html = `
    <circle class="orbit-ring" cx="0" cy="0" r="${size * 1.73}"></circle>
    <circle class="orbit-ring" cx="0" cy="0" r="${size * 3.45}"></circle>
    <circle class="orbit-ring" cx="0" cy="0" r="${size * 5.2}"></circle>
  `;

  for (const h of hexes) {
    const { x, y } = toXY(h.q, h.r);
    const saved = c.map.hexes[h.id] || {};
    const isCurrent = h.id === currentId;
    const isAdj = adjSet.has(h.id);
    const typeClass = saved.type ? `type-${saved.type.toLowerCase().split(/\s+/)[0]}` : '';
    const classes = [
      'hex-cell',
      h.id === 0 ? 'star' : '',
      saved.explored ? 'explored' : '',
      typeClass,
      isAdj ? 'adjacent' : '',
      isCurrent ? 'current' : ''
    ]
      .filter(Boolean)
      .join(' ');

    html += `
      <g class="${classes}" data-hex="${h.id}">
        <polygon points="${hexPoints(x, y, size - 1.5)}"></polygon>
        <text class="hex-label" x="${x}" y="${y}">${h.label}</text>
        ${isCurrent ? `<circle class="ship-marker" cx="${x}" cy="${y - 14}" r="4.5"></circle>` : ''}
      </g>
    `;
  }

  svg.innerHTML = html;

  svg.querySelectorAll('.hex-cell').forEach((node) => {
    const hid = Number(node.dataset.hex);
    const info = c.map.hexes[hid];
    node.addEventListener('mouseenter', () => {
      if (hid === 0) {
        $('#hex-inspector').textContent = 'CENTRAL STAR — Launch point of your journey. Cannot be re-entered.';
        return;
      }
      const status = adjSet.has(hid) ? '[CLICK TO JUMP: -1 Fuel]' : '[OUT OF RANGE]';
      if (info?.explored) {
        $('#hex-inspector').textContent = `HEX ${hid} (${info.ring.toUpperCase()}) • ${info.title || info.type || 'Explored'} — ${info.summary || 'Visited.'} ${adjSet.has(hid) ? status : ''}`;
      } else {
        $('#hex-inspector').textContent = `HEX ${hid} (${info.ring.toUpperCase()} RING) • Unexplored space. ${status}`;
      }
    });

    if (adjSet.has(hid)) {
      node.addEventListener('click', () => {
        if (state.isResolvingTurn) return;
        const customText = $('#player-input').value.trim();
        $('#player-input').value = '';
        submitTurn({ actionType: 'move', targetHex: hid, playerText: customText });
      });
    }
  });
}

// --- Polyhedral SVG Dice Tray ---
function getDieSvgShape(sides) {
  switch (Number(sides)) {
    case 4:
      return `<polygon class="die-shape" points="24,4 44,40 4,40"/>`;
    case 6:
      return `<rect class="die-shape" x="6" y="6" width="36" height="36" rx="6"/>`;
    case 8:
      return `<polygon class="die-shape" points="24,3 44,24 24,45 4,24"/>`;
    case 10:
      return `<polygon class="die-shape" points="24,3 44,19 36,42 12,42 4,19"/>`;
    case 12:
      return `<polygon class="die-shape" points="24,3 38,8 45,21 41,36 24,45 7,36 3,21 10,8"/>`;
    case 20:
    default:
      return `<polygon class="die-shape" points="24,3 43,14 43,34 24,45 5,34 5,14"/>`;
  }
}

function getRoleClass(role = '') {
  const r = role.toLowerCase();
  if (r.includes('player')) return 'role-player';
  if (r.includes('challenge')) return 'role-challenge';
  if (r.includes('oracle')) return 'role-oracle';
  return '';
}

function renderDiceTray(rollGroups) {
  const stage = $('#dice-stage');
  if (!rollGroups || !rollGroups.length) {
    stage.innerHTML = `<div class="dice-empty">Rolls from Exploration, Combat, and the ORACLE™ appear here with live die faces.</div>`;
    return;
  }

  stage.innerHTML = rollGroups
    .map((group) => {
      const diceHtml = (group.dice || [])
        .map((d) => {
          const roleCls = getRoleClass(d.role);
          return `
            <div class="die-card ${roleCls}">
              <svg class="die-svg" viewBox="0 0 48 48" aria-label="d${d.sides} rolled ${d.value}">
                ${getDieSvgShape(d.sides)}
                <text class="die-num" x="24" y="${d.sides === 4 ? 29 : 24}">${d.value}</text>
              </svg>
              <span class="die-sub">d${d.sides} • ${escapeHtml(d.role || '')}</span>
            </div>
          `;
        })
        .join('');

      let modLine = '';
      if (typeof group.playerMod === 'number' || typeof group.opponentMod === 'number') {
        modLine = ` [Mods: +${group.playerMod || 0} vs +${group.opponentMod || 0}]`;
      }

      return `
        <div class="roll-group">
          <div class="roll-group-head">
            <span class="roll-group-title">${escapeHtml(group.label)}${modLine}</span>
            <span class="roll-group-outcome">${escapeHtml(group.outcome || '')}</span>
          </div>
          <div class="dice-row">${diceHtml}</div>
        </div>
      `;
    })
    .join('');
}

// --- Combat HUD ---
function renderCombatPanel() {
  const panel = $('#combat-panel');
  const combat = state.campaign.combat;
  if (!combat || !combat.active) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  $('#combat-mode-tag').textContent = combat.mode === 'starship' ? 'STARSHIP BATTLE' : 'GROUND COMBAT';
  $('#combat-round').textContent = `ROUND ${combat.round || 1}`;

  const enemiesHtml = (combat.enemies || [])
    .map((e) => {
      const statText =
        combat.mode === 'starship'
          ? `HULL ${e.hull ?? e.hp ?? '?'}/${e.maxHull ?? '?'} • SHIELDS ${e.shields ?? 0} • ACT ${e.actions ?? 1}`
          : `HP ${e.hp ?? '?'}/${e.maxHp ?? '?'} • ARMOR ${e.armor ?? 0} • VIG ${e.vig ?? 0} GRA ${e.gra ?? 0}`;
      return `
        <div class="msg" style="padding:8px 10px; margin-bottom:6px;">
          <div class="msg-meta"><span class="msg-sender">${escapeHtml(e.name)}</span><span>DIFF ${e.difficulty ?? 1}</span></div>
          <div style="font-family:var(--font-mono); font-size:11px;">${statText}</div>
          ${e.notes ? `<div style="font-size:11px; color:var(--text-muted); margin-top:3px;">${escapeHtml(e.notes)}</div>` : ''}
        </div>
      `;
    })
    .join('');

  const actionDiceHtml =
    combat.mode === 'starship' && combat.actionDice?.length
      ? `<div style="font-family:var(--font-mono); font-size:11px; color:var(--gold); margin-top:6px;">ACTION DICE: [${combat.actionDice.join('] [')}]</div>`
      : '';

  $('#combat-body').innerHTML = `${enemiesHtml}${actionDiceHtml}`;
}

// --- Narrative Feed & Choices ---
function renderFeed() {
  const feed = $('#narrative-feed');
  feed.innerHTML = (state.campaign.feed || [])
    .map((m) => {
      const sender = m.kind === 'player'
        ? state.campaign.player.name.toUpperCase()
        : m.kind === 'gm'
          ? `ASTROPRISMA // ${m.model || state.campaign.ollamaModel || 'OLLAMA'}`
          : 'SYSTEM';
      const rollsHtml =
        m.rolls && m.rolls.length
          ? `<div class="msg-rolls-inline">${m.rolls
              .map((r) => {
                const ds = (r.dice || []).map((d) => `d${d.sides}:${d.value}`).join(' ');
                return `<span class="roll-badge">${escapeHtml(r.label)} [${ds}] → ${escapeHtml(r.outcome)}</span>`;
              })
              .join('')}</div>`
          : '';
      const mechHtml = m.mechanicsSummary
        ? `<div class="msg-mech">▸ ${escapeHtml(m.mechanicsSummary)}</div>`
        : '';

      return `
        <article class="msg ${m.kind}">
          <div class="msg-meta">
            <span class="msg-sender">${escapeHtml(sender)}</span>
            <span>CYCLE ${m.cycle} • HEX ${m.hex === 0 ? 'STAR' : m.hex}</span>
          </div>
          <div class="msg-body">${escapeHtml(m.text)}</div>
          ${rollsHtml}
          ${mechHtml}
        </article>
      `;
    })
    .join('');
  feed.scrollTop = feed.scrollHeight;
}

function renderChoices() {
  const bar = $('#choices-bar');
  const choices = state.campaign.lastChoices || [];
  bar.innerHTML = '';
  for (const ch of choices) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'choice-btn';
    btn.innerHTML = `<span class="choice-title">${escapeHtml(ch.label)}</span><span class="choice-detail">${escapeHtml(ch.detail)}</span>`;
    btn.addEventListener('click', () => {
      if (state.isResolvingTurn) return;
      if (ch.kind === 'move' && state.campaign.cycle === 0) {
        $('#player-input').focus();
        $('#composer-hint').textContent = 'Click any glowing magenta Hex (1–6) on the Star System Map to jump!';
        return;
      }
      const existing = $('#player-input').value.trim();
      const text = existing ? `${existing}\n\n[Choice: ${ch.label}]` : `${ch.label} — ${ch.detail}`;
      $('#player-input').value = '';
      submitTurn({ actionType: ch.kind || 'narrative', playerText: text });
    });
    bar.appendChild(btn);
  }
}

// --- Play Controls & API Calls ---
function bindPlayControls() {
  $('#turn-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#player-input').value.trim();
    if (!text || state.isResolvingTurn) return;
    $('#player-input').value = '';
    submitTurn({ actionType: 'narrative', playerText: text });
  });

  $('#player-input').addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      $('#turn-form').requestSubmit();
    }
  });

  // Quick dice buttons
  $$('[data-quick-roll]').forEach((btn) => {
    btn.addEventListener('click', () => runQuickRoll({ kind: btn.dataset.quickRoll }));
  });

  $('#btn-roll-challenge').addEventListener('click', () => {
    const stat = $('#challenge-stat').value;
    runQuickRoll({ kind: 'challenge', stat, label: `Challenge Roll (${stat.toUpperCase()})` });
  });

  $$('.poly-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sides = Number(btn.dataset.die);
      runQuickRoll({ kind: 'custom', sides, count: 1, label: `Manual d${sides}` });
    });
  });

  $('#btn-use-oracle-turn').addEventListener('click', () => {
    const last = state.campaign?.lastDiceRolls?.[0];
    if (!last || state.isResolvingTurn) return;
    const ds = (last.dice || []).map((d) => `d${d.sides}=${d.value}`).join(', ');
    const promptLine = `[Using Tray Roll — ${last.label}: ${ds} => ${last.outcome}]`;
    const input = $('#player-input');
    input.value = input.value.trim() ? `${promptLine}\n${input.value}` : promptLine;
    input.focus();
  });

  $('#btn-new-campaign').addEventListener('click', () => openCreateModal(true));
  $('#btn-refresh-log').addEventListener('click', refreshLogbook);

  $('#ollama-model-select').addEventListener('change', async (e) => {
    const chosen = e.target.value;
    if (!state.campaign) return;
    state.campaign.ollamaModel = chosen;
    try {
      await api('/api/campaign/save', 'POST', { ollamaModel: chosen });
      $('#save-indicator').textContent = `MODEL: ${chosen}`;
    } catch {}
  });
}

function populateModelSelects() {
  const models = state.models.length
    ? state.models
    : [{ name: state.defaultModel, parameterSize: '', isCloud: false }];
  const activeModel = state.campaign?.ollamaModel || state.defaultModel;

  const optsHtml = models
    .map((m) => {
      const label = m.parameterSize ? `${m.name} (${m.parameterSize})` : m.name;
      return `<option value="${escapeHtml(m.name)}">${escapeHtml(label)}</option>`;
    })
    .join('');

  ['#ollama-model-select', '#cf-model'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.innerHTML = optsHtml;
    if (models.some((m) => m.name === activeModel)) {
      el.value = activeModel;
    }
  });
}

async function runQuickRoll(payload) {
  try {
    $('#dice-status').textContent = 'ROLLING...';
    const data = await api('/api/roll', 'POST', payload);
    if (data.campaign) state.campaign = data.campaign;
    renderDiceTray([data.roll]);
    $('#dice-status').textContent = data.roll.outcome.toUpperCase();
  } catch (err) {
    $('#dice-status').textContent = 'ERR';
    alert(err.message);
  }
}

async function submitTurn({ actionType, targetHex = null, playerText = '' }) {
  state.isResolvingTurn = true;
  const btn = $('#btn-submit-turn');
  btn.disabled = true;
  btn.textContent = 'OLLAMA GM THINKING...';
  $('#dice-status').textContent = 'RESOLVING...';
  $('#save-indicator').textContent = 'PROCESSING...';

  const useHyperdrive = $('#chk-hyperdrive').checked;
  const preRolledManual = state.campaign?.lastDiceRolls?.length ? state.campaign.lastDiceRolls : null;
  const ollamaModel = $('#ollama-model-select')?.value || state.campaign?.ollamaModel;

  try {
    const data = await api('/api/turn', 'POST', {
      actionType,
      targetHex,
      playerText,
      useHyperdrive,
      preRolledManual,
      ollamaModel
    });

    $('#chk-hyperdrive').checked = false;
    state.campaign = data.campaign;
    state.adjacentHexIds = data.adjacentHexIds || [];
    state.narrativeText = data.narrativeText || '';
    renderAll();
    $('#dice-status').textContent = (data.campaign.lastDiceRolls?.length || 0) + ' ROLL(S)';
    $('#save-indicator').textContent = 'SAVED TO DISK';
  } catch (err) {
    alert(`Turn error: ${err.message}`);
    $('#save-indicator').textContent = 'ERROR';
  } finally {
    state.isResolvingTurn = false;
    btn.disabled = false;
    btn.textContent = 'TRANSMIT // RESOLVE TURN';
  }
}

async function refreshLogbook() {
  const res = await fetch('/api/narrative');
  state.narrativeText = await res.text();
  $('#logbook-pre').textContent = state.narrativeText || '(Logbook empty)';
}

// --- TAB 2: PERSISTENT CHARACTER & STARSHIP SHEET ---
let saveDebounce = null;
function scheduleSheetSave() {
  $('#sheet-save-status').textContent = 'SAVING...';
  $('#sheet-save-status').style.background = '#f6c844';
  clearTimeout(saveDebounce);
  saveDebounce = setTimeout(async () => {
    try {
      const data = await api('/api/campaign/save', 'POST', {
        player: state.campaign.player,
        starship: state.campaign.starship,
        map: { systemName: state.campaign.map.systemName }
      });
      state.campaign = data.campaign;
      renderTopHud();
      $('#sheet-save-status').textContent = 'SYNCED TO DISK';
      $('#sheet-save-status').style.background = '#3be08c';
    } catch (err) {
      $('#sheet-save-status').textContent = 'SAVE ERROR';
      $('#sheet-save-status').style.background = '#ff4757';
    }
  }, 240);
}

function dialSvg(val, max) {
  const ratio = Math.max(0, Math.min(1, val / Math.max(1, max)));
  const deg = -135 + ratio * 270;
  return `
    <svg class="dial-knob" viewBox="0 0 60 60">
      <circle cx="30" cy="30" r="24" fill="#fbf8f1" stroke="#16161d" stroke-width="2.5"/>
      <circle cx="30" cy="30" r="18" fill="#16161d"/>
      <g transform="rotate(${deg} 30 30)">
        <line x1="30" y1="30" x2="30" y2="12" stroke="#e92b6e" stroke-width="3" stroke-linecap="round"/>
      </g>
    </svg>
  `;
}

function renderSheet() {
  const c = state.campaign;
  const p = c.player;
  const s = c.starship;
  const container = $('#sheet-container');

  const meterCells = (val, max, cls, fieldKey) =>
    Array.from({ length: max }, (_, i) => {
      const filled = i < val;
      return `<div class="meter-cell ${filled ? `filled ${cls}` : ''}" data-meter="${fieldKey}" data-val="${i + 1}" title="Set to ${i + 1}"></div>`;
    }).join('');

  container.innerHTML = `
    <!-- LEFT PAGE: PLAYER SHEET -->
    <div class="sheet-page">
      <div class="hazard-bar"></div>

      <div class="sheet-box">
        <span class="sheet-tag">SYSTEM CONTROL v1.2</span>
        <div class="dials-row">
          ${renderDialControl('HEALTH', 'player.hp', p.hp, p.maxHp)}
          ${renderDialControl('ARMOR', 'player.armor', p.armor, 10)}
          ${renderDialControl('EXP', 'player.exp', p.exp, 50)}
          ${renderDialControl('ENERGY', 'player.energy', p.energy, p.maxEnergy)}
        </div>
      </div>

      <div class="sheet-box">
        <div class="sheet-field-grid">
          <div class="sheet-field">
            <label>HYPERDRIVE ⚛</label>
            <div class="meter-row">
              <div class="meter-cells">${meterCells(p.hyperdrive, 5, 'hull', 'hyperdrive')}</div>
              <input type="number" min="0" max="5" class="dial-val-input" data-bind="player.hyperdrive" value="${p.hyperdrive}"/>
            </div>
          </div>
          <div class="sheet-field-grid">
            <div class="sheet-field"><label>SCRAPS</label><input type="number" min="0" data-bind="player.scraps" value="${p.scraps}"/></div>
            <div class="sheet-field"><label>SERUM</label><input type="number" min="0" data-bind="player.serum" value="${p.serum}"/></div>
          </div>
        </div>
      </div>

      <div class="sheet-box">
        <span class="sheet-tag">FACTION FAVOR</span>
        <div class="faction-grid">
          ${state.catalog.factions
            .map(
              (f) => `
            <div class="faction-box">
              <label>${escapeHtml(f.name)}</label>
              <input type="number" data-bind="player.favor.${f.id}" value="${p.favor[f.id] ?? 0}"/>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="sheet-box">
        <span class="sheet-tag">CORE STATS &amp; STATUS CONDITIONS</span>
        <div class="stats-column" style="margin-bottom:10px;">
          ${['vig', 'gra', 'min', 'tec']
            .map(
              (st) => `
            <div class="stat-row-dial">
              <span class="stat-name">${st === 'vig' ? 'VIGOR' : st === 'gra' ? 'GRACE' : st === 'min' ? 'MIND' : 'TECH'}</span>
              <input type="number" min="-2" max="10" data-bind="player.stats.${st}" value="${p.stats[st]}"/>
            </div>
          `
            )
            .join('')}
        </div>
        <div class="status-grid">
          ${state.catalog.statusConditions
            .map(
              (st) => `
            <div class="status-item" title="${escapeHtml(st.effect)}">
              <span>${st.name.toUpperCase()}</span>
              <input type="number" min="0" data-bind="player.statusConditions.${st.id}" value="${p.statusConditions[st.id] ?? 0}"/>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="sheet-box">
        <span class="sheet-tag">CYBERTECH (6 SLOTS)</span>
        <div class="slots-list">
          ${p.cybertech
            .map(
              (cy, i) => `
            <div class="slot-row">
              <span class="slot-idx">${i + 1}</span>
              <input class="slot-input" placeholder="Empty implant slot..." data-bind="player.cybertech.${i}.name" value="${escapeHtml(cy.name)}"/>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="sheet-box">
        <span class="sheet-tag">IDENTITY &amp; NOTES</span>
        <div class="sheet-field-grid" style="margin-bottom:8px;">
          <div class="sheet-field"><label>NAME</label><input data-bind="player.name" value="${escapeHtml(p.name)}"/></div>
          <div class="sheet-field"><label>ORIGIN / ROLE</label><input data-bind="player.origin" value="${escapeHtml(p.origin)}"/></div>
        </div>
        <div class="sheet-field" style="margin-bottom:8px;">
          <label>PASSIVE &amp; ACTIVE SKILLS</label>
          <div style="font-family:var(--font-mono); font-size:11px; line-height:1.4; padding:6px; border:1px solid #ccc; background:#fff;">
            <strong>${escapeHtml(p.role)} Passive:</strong> ${escapeHtml(p.passiveSkill)}<br/>
            ${p.activeSkills.map((sk) => `<strong>${escapeHtml(sk.name)}:</strong> ${escapeHtml(sk.effect)}`).join('<br/>')}
          </div>
        </div>
        <div class="sheet-field">
          <label>PLAYER NOTES &amp; ABYSSAL SCARS</label>
          <textarea rows="3" data-bind="player.notes">${escapeHtml(p.notes || '')}</textarea>
        </div>
      </div>
    </div>

    <!-- RIGHT PAGE: GEAR + STARSHIP SHEET -->
    <div class="sheet-page">
      <div class="sheet-box">
        <span class="sheet-tag">WEAPONS &amp; MEMORY SLOTS</span>
        <div class="sheet-field-grid" style="margin-bottom:8px;">
          ${p.weapons
            .map(
              (w, i) => `
            <div class="sheet-field">
              <label>WEAPON ${i + 1}</label>
              <input placeholder="Weapon name" data-bind="player.weapons.${i}.name" value="${escapeHtml(w?.name || '')}" style="margin-bottom:4px;"/>
              <input placeholder="Effect / Mods" data-bind="player.weapons.${i}.effect" value="${escapeHtml(w?.effect || '')}"/>
            </div>
          `
            )
            .join('')}
        </div>
        <div class="slots-list">
          ${p.memorySlots
            .map(
              (m, i) => `
            <div class="slot-row">
              <span class="slot-idx">${m.locked ? '🔒' : i + 1}</span>
              <input class="slot-input" placeholder="${m.locked ? 'Locked (unlock with Cybertech)' : 'HACK or DRONE...'}" data-bind="player.memorySlots.${i}.name" value="${escapeHtml(m.name || '')}"/>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="sheet-box">
        <span class="sheet-tag">INVENTORY (8 SLOTS)</span>
        <div class="sheet-field-grid">
          ${p.inventory
            .map(
              (item, i) => `
            <div class="slot-row">
              <span class="slot-idx">${i + 1}</span>
              <input class="slot-input" placeholder="Empty slot" data-bind="player.inventory.${i}" value="${escapeHtml(item || '')}"/>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="hazard-bar"></div>

      <div class="sheet-box">
        <span class="sheet-tag">STARSHIP // CONTROL PANEL</span>
        <div class="sheet-field-grid" style="margin-bottom:10px;">
          <div class="sheet-field"><label>SHIP NAME</label><input data-bind="starship.name" value="${escapeHtml(s.name)}"/></div>
          <div class="sheet-field"><label>CLASS / MODEL</label><input data-bind="starship.model" value="${escapeHtml(s.model)}"/></div>
        </div>

        <div class="meter-row">
          <strong style="font-family:var(--font-display); font-size:12px; width:56px;">HULL</strong>
          <div class="meter-cells">${meterCells(s.hull, s.maxHull, 'hull', 'hull')}</div>
          <input type="number" min="0" max="20" class="dial-val-input" data-bind="starship.hull" value="${s.hull}"/>
        </div>

        <div class="meter-row">
          <strong style="font-family:var(--font-display); font-size:12px; width:56px;">FUEL</strong>
          <div class="meter-cells">${meterCells(s.fuel, s.maxFuel, 'fuel', 'fuel')}</div>
          <input type="number" min="0" max="20" class="dial-val-input" data-bind="starship.fuel" value="${s.fuel}"/>
        </div>

        <div class="sheet-field" style="margin-top:6px; margin-bottom:8px;">
          <label>ACTIVE SHIELDS</label>
          <input type="number" min="0" style="width:90px;" data-bind="starship.shields" value="${s.shields}"/>
        </div>

        <div class="sheet-field-grid" style="margin-bottom:8px;">
          <div class="sheet-field">
            <label>CONTROL: ${escapeHtml(s.control.name)}</label>
            <input data-bind="starship.control.effect" value="${escapeHtml(s.control.effect)}"/>
          </div>
          <div class="sheet-field">
            <label>ENGINES: ${escapeHtml(s.engines.name)}</label>
            <input data-bind="starship.engines.effect" value="${escapeHtml(s.engines.effect)}"/>
          </div>
        </div>

        <div class="slots-list">
          ${s.modules
            .map(
              (m, i) => `
            <div class="slot-row">
              <span class="slot-idx">M${i + 1}</span>
              <input class="slot-input" placeholder="Open Module Slot" data-bind="starship.modules.${i}.name" value="${escapeHtml(m.name ? `${m.name} — ${m.effect}` : '')}"/>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="sheet-box">
        <span class="sheet-tag">CARGO HOLD (6 SLOTS)</span>
        <div class="sheet-field-grid">
          ${s.cargoHold
            .map(
              (item, i) => `
            <div class="slot-row">
              <span class="slot-idx">${i + 1}</span>
              <input class="slot-input" placeholder="Empty cargo" data-bind="starship.cargoHold.${i}" value="${escapeHtml(item || '')}"/>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="sheet-box">
        <span class="sheet-tag">CONNECTIONS &amp; CREW</span>
        ${
          s.connections.length
            ? s.connections
                .map(
                  (cn) => `
              <div class="conn-card">
                <strong>${escapeHtml(cn.name)}</strong> (${escapeHtml(cn.location)}) — Affinity ${cn.affinity}/${cn.maxAffinity || 3}
                ${cn.notes ? `<div>${escapeHtml(cn.notes)}</div>` : ''}
              </div>
            `
                )
                .join('')
            : `<div style="font-family:var(--font-mono); font-size:11px; color:var(--ink-muted);">No NPC connections logged yet.</div>`
        }
      </div>
    </div>
  `;

  // Bind sheet live edits
  container.querySelectorAll('[data-bind]').forEach((el) => {
    el.addEventListener('input', () => {
      const val = el.type === 'number' ? Number(el.value || 0) : el.value;
      setByPath(state.campaign, el.dataset.bind, val);
      scheduleSheetSave();
    });
  });

  container.querySelectorAll('[data-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const path = btn.dataset.step;
      const delta = Number(btn.dataset.delta);
      const max = Number(btn.dataset.max || 999);
      const cur = Number(getByPath(state.campaign, path) || 0);
      const next = Math.max(0, Math.min(max, cur + delta));
      setByPath(state.campaign, path, next);
      renderSheet();
      renderTopHud();
      scheduleSheetSave();
    });
  });

  container.querySelectorAll('[data-meter]').forEach((cell) => {
    cell.addEventListener('click', () => {
      const kind = cell.dataset.meter;
      const val = Number(cell.dataset.val);
      if (kind === 'hull') state.campaign.starship.hull = val;
      if (kind === 'fuel') state.campaign.starship.fuel = val;
      if (kind === 'hyperdrive') state.campaign.player.hyperdrive = val;
      renderSheet();
      renderTopHud();
      scheduleSheetSave();
    });
  });
}

function renderDialControl(label, bindPath, val, max) {
  return `
    <div class="dial-widget">
      <span class="dial-label">${label}</span>
      ${dialSvg(val, max)}
      <div class="dial-controls">
        <button type="button" data-step="${bindPath}" data-delta="-1" data-max="${max}">-</button>
        <input class="dial-val-input" type="number" min="0" max="${max}" data-bind="${bindPath}" value="${val}"/>
        <button type="button" data-step="${bindPath}" data-delta="1" data-max="${max}">+</button>
      </div>
    </div>
  `;
}

// --- Character Creation Modal ---
function bindCreationModal() {
  $('#btn-close-modal').addEventListener('click', () => {
    $('#create-modal').classList.add('hidden');
  });

  $('#create-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      playerName: $('#cf-name').value.trim(),
      pronouns: $('#cf-pronouns').value.trim(),
      systemName: $('#cf-system').value.trim(),
      starshipName: $('#cf-ship-name').value.trim(),
      mode: $('#cf-mode').value,
      ollamaModel: $('#cf-model')?.value || state.defaultModel,
      originId: state.creation.originId,
      roleId: state.creation.roleId,
      activeSkillName: state.creation.activeSkillName,
      starshipId: state.creation.starshipId
    };
    const data = await api('/api/campaign/new', 'POST', payload);
    state.campaign = data.campaign;
    state.adjacentHexIds = data.adjacentHexIds || [];
    state.narrativeText = data.narrativeText || '';
    $('#create-modal').classList.add('hidden');
    renderAll();
  });
}

function openCreateModal(allowCancel) {
  $('#btn-close-modal').classList.toggle('hidden', !allowCancel);
  $('#create-modal').classList.remove('hidden');
}

function renderCreationOptions() {
  const cat = state.catalog;
  if (!cat) return;

  $('#cf-origins').innerHTML = cat.origins
    .map(
      (o) => `
    <div class="pick-card ${state.creation.originId === o.id ? 'selected' : ''}" data-origin="${o.id}">
      <div class="pick-card-title">${escapeHtml(o.name.toUpperCase())}</div>
      <div class="pick-card-stats">VIG ${o.stats.vig} • GRA ${o.stats.gra} • MIN ${o.stats.min} • TEC ${o.stats.tec}</div>
      <div class="pick-card-desc">${escapeHtml(o.description)}</div>
    </div>
  `
    )
    .join('');

  $$('[data-origin]').forEach((el) =>
    el.addEventListener('click', () => {
      state.creation.originId = el.dataset.origin;
      renderCreationOptions();
    })
  );

  $('#cf-roles').innerHTML = cat.roles
    .map(
      (r) => `
    <div class="pick-card ${state.creation.roleId === r.id ? 'selected' : ''}" data-role="${r.id}">
      <div class="pick-card-title">${escapeHtml(r.name.toUpperCase())}</div>
      <div class="pick-card-stats">${escapeHtml(r.category)}</div>
      <div class="pick-card-desc">Passive: ${escapeHtml(r.passive)}</div>
    </div>
  `
    )
    .join('');

  $$('[data-role]').forEach((el) =>
    el.addEventListener('click', () => {
      state.creation.roleId = el.dataset.role;
      const roleObj = cat.roles.find((r) => r.id === state.creation.roleId);
      state.creation.activeSkillName = roleObj.activeSkills[0].name;
      renderCreationOptions();
    })
  );

  const curRole = cat.roles.find((r) => r.id === state.creation.roleId) || cat.roles[0];
  $('#cf-skill-picker').innerHTML = curRole.activeSkills
    .map(
      (sk) => `
    <div class="skill-radio ${state.creation.activeSkillName === sk.name ? 'selected' : ''}" data-skill="${escapeHtml(sk.name)}">
      <strong>${escapeHtml(sk.name)}</strong>
      <span>${escapeHtml(sk.effect)}</span>
    </div>
  `
    )
    .join('');

  $$('[data-skill]').forEach((el) =>
    el.addEventListener('click', () => {
      state.creation.activeSkillName = el.dataset.skill;
      renderCreationOptions();
    })
  );

  $('#cf-ships').innerHTML = cat.starships
    .map(
      (sh) => `
    <div class="pick-card ${state.creation.starshipId === sh.id ? 'selected' : ''}" data-ship="${sh.id}">
      <div class="pick-card-title">${escapeHtml(sh.name.toUpperCase())}</div>
      <div class="pick-card-stats">${escapeHtml(sh.control.name)} • ${escapeHtml(sh.engines.name)}</div>
      <div class="pick-card-desc">${sh.modules.map((m) => m.name).join(' | ')}</div>
    </div>
  `
    )
    .join('');

  $$('[data-ship]').forEach((el) =>
    el.addEventListener('click', () => {
      state.creation.starshipId = el.dataset.ship;
      renderCreationOptions();
    })
  );
}

// --- Helpers ---
function getByPath(obj, pathStr) {
  return pathStr.split('.').reduce((acc, k) => (acc ? acc[k] : undefined), obj);
}

function setByPath(obj, pathStr, val) {
  const parts = pathStr.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]]) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

init().catch((err) => {
  console.error(err);
  alert(`Failed to initialize Astroprisma Terminal: ${err.message}`);
});
