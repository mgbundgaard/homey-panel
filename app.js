/* Hjem — vægpanel til Homey Pro
 * Ren HTML/JS, ingen build. Taler direkte med Homey Pro's Web API med en API-nøgle.
 */
(() => {
  'use strict';

  // ---------- Konfiguration ----------
  const STORE_KEY = 'homey-panel-config-v1';
  const POLL_MS = 4000;            // enheder
  const SLOW_POLL_MS = 5 * 60000;  // zoner, moods, flows
  const NIGHT_FROM = 22, NIGHT_TO = 6, DIM_AFTER_MS = 60000;

  const defaults = {
    address: '', token: '', demo: false, night: true, markup: 0,
    pick: { climate: null, lights: null, speakers: null, tv: null, appliances: null, moods: null, flows: null },
  };
  let cfg = load();

  function load() {
    try {
      const c = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      return { ...defaults, ...c, pick: { ...defaults.pick, ...(c.pick || {}) } };
    } catch { return structuredClone(defaults); }
  }
  function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(cfg)); } catch {} }

  // URL-parameter ?demo for hurtig forhåndsvisning
  if (new URLSearchParams(location.search).has('demo')) cfg.demo = true;

  // ---------- Hjælpere ----------
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d = 1) => (typeof v === 'number' ? v.toLocaleString('da-DK', { maximumFractionDigits: d, minimumFractionDigits: 0 }) : '–');

  function normalizeAddress(a) {
    a = (a || '').trim().replace(/\/+$/, '');
    const ip = a.match(/^(?:https?:\/\/)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ip) return `https://${ip.slice(1).join('-')}.homey.homeylocal.com`;
    if (a && !/^https?:\/\//.test(a)) a = 'https://' + a;
    return a;
  }

  let toastTimer;
  function toast(msg, err = false) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 3500);
  }
  function setStatus(ok) { $('#status').className = 'status ' + (ok ? 'ok' : 'bad'); }

  // ---------- API ----------
  async function http(method, path, body, c = cfg) {
    const res = await fetch(normalizeAddress(c.address) + path, {
      method,
      headers: { Authorization: 'Bearer ' + c.token.trim(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    if (!res.ok) {
      let msg = res.status + ' ' + res.statusText;
      try { const j = await res.json(); msg = j.error_description || j.error || j.message || msg; } catch {}
      const e = new Error(msg); e.status = res.status; throw e;
    }
    const txt = await res.text();
    return txt ? JSON.parse(txt) : null;
  }

  const realApi = {
    devices: () => http('GET', '/api/manager/devices/device/'),
    zones: () => http('GET', '/api/manager/zones/zone/'),
    moods: () => http('GET', '/api/manager/moods/mood/').catch(() => ({})),
    flows: () => http('GET', '/api/manager/flow/flow/').catch(() => ({})),
    advFlows: () => http('GET', '/api/manager/flow/advancedflow/').catch(() => ({})),
    setCap: (id, cap, value) => http('PUT', `/api/manager/devices/device/${id}/capability/${cap}`, { value }),
    setMood: (id) => http('POST', `/api/manager/moods/mood/${id}/set`, {}),
    trigger: (kind, id) => http('POST', `/api/manager/flow/${kind === 'adv' ? 'advancedflow' : 'flow'}/${id}/trigger`, {}),
  };
  // Flow-kort på en enhed: kort-id er "homey:device:<id>:<kort>", og uri er de tre første led.
  const cardPath = (cardId) => `/api/manager/flow/flowcardaction/${encodeURIComponent(cardId.split(':', 3).join(':'))}/${encodeURIComponent(cardId)}`;
  Object.assign(realApi, {
    actionCards: () => http('GET', '/api/manager/flow/flowcardaction/'),
    cardOptions: (cardId, arg) => http('GET', `${cardPath(cardId)}/autocomplete?name=${encodeURIComponent(arg)}&query=`),
    runCard: (cardId, args) => http('POST', `${cardPath(cardId)}/run`, { args }),
    prices: (day) => ElPris.fetchDay(day),
  });
  const api = () => (cfg.demo ? window.DemoHomey : realApi);

  // ---------- State ----------
  const S = { devices: {}, zones: {}, moods: {}, flows: [], speaker: null, lastSlow: 0 };
  const pending = new Map();   // "id:cap" -> { value, until } (optimistisk UI)
  let interactingUntil = 0;    // pause render mens man trækker i en slider

  function capVal(d, cap) {
    const p = pending.get(d.id + ':' + cap);
    if (p && p.until > Date.now()) return p.value;
    return d.capabilitiesObj?.[cap]?.value;
  }
  const has = (d, cap) => d.capabilitiesObj && cap in d.capabilitiesObj;
  const zoneName = (id) => S.zones[id]?.name || 'Andet';

  // ---------- Klassificering ----------
  const driverOf = (d) => String(d.driverId || d.driverUri || d.driver?.id || '');
  const isSpeaker = (d) => d.class === 'speaker' || has(d, 'speaker_playing');
  const isSonos = (d) => /sonos/i.test(driverOf(d));
  const isLight = (d) => !isSpeaker(d) && (d.class === 'light' || d.virtualClass === 'light' ||
    (d.class === 'socket' && /light|lys|lamp/i.test(d.name)));
  const isVent = (d) => /komfovent|ventilat/i.test(d.name) || ['fan', 'airtreatment', 'airpurifier', 'dehumidifier', 'humidifier'].includes(d.class);
  const isThermo = (d) => !isVent(d) && !isLight(d) && (['thermostat', 'heater'].includes(d.class) || has(d, 'target_temperature'));
  const hasClimateMeasure = (d) => has(d, 'measure_temperature') || has(d, 'measure_humidity') || has(d, 'measure_co2');
  const isClimate = (d) => !isSpeaker(d) && !isLight(d) && !isAppliance(d) &&
    (isVent(d) || isThermo(d) || (['sensor', 'airconditioning'].includes(d.class) && hasClimateMeasure(d)));
  const APPLIANCES = ['vacuumcleaner', 'dryer', 'washer', 'dishwasher', 'lawnmower', 'oven', 'coffeemachine', 'kettle'];
  const isAppliance = (d) => APPLIANCES.includes(d.class) ||
    /navimow|opvask|tørretumbler|vaskemaskine|støvsuger/i.test(d.name) || /homeconnect|thinq|dreame|navimow/i.test(driverOf(d));
  const isMusic = (devs) => { const sonos = devs.some(isSonos); return (d) => isSpeaker(d) && (!sonos || isSonos(d)); };

  function pickList(section, all, auto) {
    const p = cfg.pick[section];
    if (Array.isArray(p) && p.length) return p.map((id) => all.find((x) => x.id === id)).filter(Boolean);
    return all.filter(auto);
  }

  // ---------- Rendering ----------
  const last = {};
  function put(id, html) { if (last[id] !== html) { $('#' + id).innerHTML = html; last[id] = html; } }

  const ICON = {
    bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>',
    prev: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M16 5h2v14h-2zM4 5l11 7-11 7z"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
    vol: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    mute: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m22 9-6 6M16 9l6 6"/></svg>',
    note: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  };

  function unitOf(d, cap) { return d.capabilitiesObj?.[cap]?.units || ({ measure_temperature: '°', target_temperature: '°', measure_humidity: '%', measure_co2: 'ppm' }[cap] || ''); }
  function titleOf(d, cap) { return d.capabilitiesObj?.[cap]?.title || cap; }

  // Homey gemmer mange procenter som 0–1
  const isFraction = (o, cap) => cap === 'dim' || cap === 'volume_set' || (o.max === 1 && (o.min ?? 0) >= 0 && (o.min === 0 || o.units === '%'));

  function rangeHTML(d, cap, cls = '') {
    const o = d.capabilitiesObj[cap];
    const isDim = isFraction(o, cap);
    const min = isDim ? Math.round((o.min ?? 0) * 100) : (o.min ?? 0), max = isDim ? 100 : (o.max ?? 100);
    const step = isDim ? 1 : (o.step ?? 1);
    const raw = capVal(d, cap) ?? min;
    const v = isDim ? Math.round(raw * 100) : raw;
    const pct = ((v - min) / ((max - min) || 1)) * 100;
    return `<input type="range" class="${cls}" min="${min}" max="${max}" step="${step}" value="${v}"
      style="--pct:${pct}%" data-dev="${d.id}" data-cap="${cap}" data-scale="${isDim ? 100 : 1}">`;
  }

  // ---------- Danske kort til kendte enheder ----------
  const DA = {
    vacuum: { cleaning: 'Gør rent', spot_cleaning: 'Pletrengøring', stopped: 'Stoppet', docked: 'I dock', charging: 'Oplader' },
    mower: { idle: 'Klar', mowing: 'Slår græs', paused: 'På pause', docked: 'I ladestation', charging: 'Oplader', returning: 'Kører hjem', error: 'Fejl', unknown: 'Ukendt' },
    dryer: { POWER_OFF: 'Slukket', INITIAL: 'Klar', DETECTING: 'Måler tøjet', PAUSE: 'På pause', COOLING: 'Køler ned', RUNNING: 'Tørrer', WRINKLE_CARE: 'Antikrøl', END: 'Færdig', RESERVED: 'Udskudt start', ERROR: 'Fejl' },
    vent: { away: 'Ude', normal: 'Normal', intensive: 'Intensiv', boost: 'Boost' },
  };
  const numCap = (d, c) => { const v = capVal(d, c); return typeof v === 'number' ? v : null; };
  const isTime = (t) => typeof t === 'string' && /[1-9]/.test(t);
  const pctCap = (d, c) => (numCap(d, c) == null ? null : Math.round(numCap(d, c)));

  const switchHTML = (d, cap, label = 'Tænd/sluk') => `<button class="switch ${capVal(d, cap) ? 'on' : ''}" data-action="toggle" data-dev="${d.id}" data-cap="${cap}" aria-label="${label}"></button>`;
  const switchRow = (d, cap, label) => (has(d, cap) ? `<div class="ctl-row"><span>${label}</span>${switchHTML(d, cap, label)}</div>` : '');
  const sliderRow = (d, cap, label, text) => (has(d, cap) ? `<div class="ctl"><div class="ctl-label"><span>${label}</span><span class="rv">${text}</span></div>${rangeHTML(d, cap, 'climate-range')}</div>` : '');
  const measure = (v, unit, label) => (v == null ? '' : `<div class="measure"><div class="v">${fmt(v)}${unit}</div><div class="l">${label}</div></div>`);
  const alarmHTML = (t) => `<div class="alarm">⚠ ${esc(t)}</div>`;
  const noteHTML = (t) => `<div class="note">${esc(t)}</div>`;

  // Handlingsknapper. "confirm" kræver to tryk, så en maskine ikke startes ved et uheld.
  let armed = '';
  function actsHTML(d, acts) {
    const list = acts.filter((a) => a && has(d, a.cap));
    return list.length ? `<div class="acts">${list.map((a) => {
      const key = `${d.id}:${a.cap}:${a.value ?? ''}`;
      return `<button class="${armed === key ? 'armed' : ''}" data-action="act" data-dev="${d.id}" data-cap="${a.cap}" data-value="${a.value ?? ''}" data-key="${key}" ${a.confirm ? 'data-confirm="1"' : ''}>${armed === key ? 'Tryk igen' : a.label}</button>`;
    }).join('')}</div>` : '';
  }
  function shell(d, title, right, body) {
    return `<div class="card ${d.available === false ? 'offline' : ''}"><div class="card-title"><span>${esc(title)}</span>${right}</div>${d.available === false ? noteHTML('Ingen forbindelse') : body}</div>`;
  }
  const stateTag = (t, active) => `<span class="tag ${active ? 'on' : ''}">${esc(t)}</span>`;
  const battery = (d) => (pctCap(d, 'measure_battery') == null ? '' : `Batteri ${pctCap(d, 'measure_battery')} %`);

  function ventCard(d) {
    const mode = capVal(d, 'komfovent_control_mode');
    const filter = pctCap(d, 'komfovent_filter_percent'), alarms = numCap(d, 'komfovent_alarm_count');
    const flow = numCap(d, 'measure_komfovent_flow_supply'), target = numCap(d, 'measure_temperature.target');
    const info = [flow != null ? `Luft ${fmt(flow, 0)} m³/h` : '', target != null ? `mål ${fmt(target)}°` : '', numCap(d, 'measure_power') != null ? `${fmt(numCap(d, 'measure_power'), 0)} W` : ''].filter(Boolean).join(' · ');
    return shell(d, 'Ventilation', switchHTML(d, 'onoff'), `
      <div class="measures">${measure(numCap(d, 'measure_temperature.outdoor'), '°', 'Udeluft')}${measure(numCap(d, 'measure_temperature.supply'), '°', 'Indblæsning')}${measure(numCap(d, 'measure_temperature.extract'), '°', 'Udsugning')}${measure(numCap(d, 'measure_humidity.panel1'), '%', 'Fugt')}</div>
      ${info ? noteHTML(info) : ''}
      <div class="ctl"><div class="seg four">${(d.capabilitiesObj.komfovent_control_mode.values || []).map((v) => `<button class="${mode === v.id ? 'on' : ''}" data-action="set" data-dev="${d.id}" data-cap="komfovent_control_mode" data-value="${esc(v.id)}" data-type="enum">${esc(DA.vent[v.id] || v.title?.da || v.title?.en || v.title || v.id)}</button>`).join('')}</div></div>
      ${sliderRow(d, 'komfovent_linked_target', 'Luftmængde', Math.round((numCap(d, 'komfovent_linked_target') ?? 0) * 100) + '%')}
      ${switchRow(d, 'komfovent_heating_allowed', 'Elvarme')}
      ${filter != null && filter <= 10 ? alarmHTML(filter === 0 ? 'Filteret er brugt op (0 % tilbage)' : `Filteret skal snart skiftes (${filter} % tilbage)`) : ''}
      ${capVal(d, 'alarm_generic') ? alarmHTML(alarms > 1 ? `${alarms} alarmer på anlægget` : 'Alarm på anlægget') : ''}`);
  }

  function purifierCard(d) {
    const on = !!capVal(d, 'onoff'), auto = !!capVal(d, 'onoff.auto_mode');
    return shell(d, 'Luftrenser', switchHTML(d, 'onoff'), `
      ${on ? `${capVal(d, 'measure_air_quality') ? noteHTML('Luftkvalitet: ' + capVal(d, 'measure_air_quality')) : ''}${switchRow(d, 'onoff.auto_mode', 'Automatisk')}${auto ? '' : sliderRow(d, 'fan_speed', 'Hastighed', fmt(numCap(d, 'fan_speed'), 0))}` : noteHTML('Slukket')}
      ${capVal(d, 'alarm_replace_filter') ? alarmHTML('Skift filter') : ''}`);
  }

  function vacuumCard(d) {
    const st = capVal(d, 'vacuumcleaner_state'), busy = /cleaning/.test(st || '');
    const worn = [['dreame_main_brush_left', 'hovedbørste'], ['dreame_side_brush_left', 'sidebørste'], ['dreame_filter_left', 'filter'], ['dreame_sensor_dirty_left', 'sensorer']].filter(([c]) => pctCap(d, c) != null && pctCap(d, c) <= 5).map(([, n]) => n);
    const warn = [['alarm_tank_empty', 'Vandtanken er tom'], ['alarm_generic.dirty_water', 'Tøm det beskidte vand'], ['alarm_bin_full', 'Støvposen er fuld'], ['alarm_stuck', 'Sidder fast'], ['alarm_problem', 'Der er et problem'], ['alarm_generic.detergent', 'Mangler sæbe']].filter(([c]) => capVal(d, c) === true);
    const err = capVal(d, 'dreame_error');
    return shell(d, 'Støvsuger', stateTag(DA.vacuum[st] || st || '–', busy), `
      ${noteHTML([battery(d), busy && pctCap(d, 'dreame_cleaning_progress') != null ? `${pctCap(d, 'dreame_cleaning_progress')} % færdig` : ''].filter(Boolean).join(' · '))}
      ${actsHTML(d, [busy ? { cap: 'vacuumcleaner_state', value: 'stopped', label: 'Stop' } : { cap: 'vacuumcleaner_state', value: 'cleaning', label: 'Start', confirm: true }, { cap: 'vacuumcleaner_state', value: 'docked', label: 'Til dock' }])}
      ${warn.map(([, t]) => alarmHTML(t)).join('')}${err && !/^none$/i.test(err) ? alarmHTML('Fejl: ' + err) : ''}
      ${worn.length ? noteHTML('Trænger til skift/rens: ' + worn.join(', ')) : ''}`);
  }

  function mowerCard(d) {
    const st = capVal(d, 'mower_state'), paused = st === 'paused', busy = st === 'mowing';
    return shell(d, 'Plæneklipper', stateTag(DA.mower[st] || st || '–', busy), `
      ${noteHTML(battery(d))}
      ${actsHTML(d, [busy ? { cap: 'pause_button', label: 'Pause' } : paused ? { cap: 'resume_button', label: 'Fortsæt', confirm: true } : { cap: 'start_button', label: 'Start', confirm: true }, { cap: 'dock_button', label: 'Kør hjem' }])}
      ${st === 'error' ? alarmHTML('Plæneklipperen melder fejl') : ''}`);
  }

  function dryerCard(d) {
    const st = capVal(d, 'lg_dryer_current_state'), off = !st || st === 'POWER_OFF';
    const remote = String(capVal(d, 'lg_remote_control_enabled')) === 'true', left = capVal(d, 'lg_remain_time');
    const busy = ['RUNNING', 'COOLING', 'DETECTING', 'WRINKLE_CARE'].includes(st);
    return shell(d, 'Tørretumbler', stateTag(DA.dryer[st] || st || 'Slukket', busy), `
      ${!off && isTime(left) ? noteHTML(`${left} tilbage`) : ''}
      ${remote && !off ? actsHTML(d, [busy ? { cap: 'lg_dryer_operation_mode', value: 'STOP', label: 'Pause' } : { cap: 'lg_dryer_operation_mode', value: 'START', label: 'Start', confirm: true }]) : ''}
      ${capVal(d, 'alarm_generic') ? alarmHTML('Tørretumbleren melder fejl') : ''}`);
  }

  function dishwasherCard(d) {
    const on = !!capVal(d, 'onoff'), lost = /lost|retry/i.test(d.warningMessage || '');
    const left = capVal(d, 'bshc_string.remaining_time'), prog = capVal(d, 'bshc_string.progress');
    const busy = on && !!prog && !/^(0|100)\s*%?$/.test(prog);
    return shell(d, 'Opvaskemaskine', stateTag(busy ? 'Vasker' : on ? 'Tændt' : 'Slukket', busy), `
      ${busy ? noteHTML([isTime(left) ? `${left} tilbage` : '', prog].filter(Boolean).join(' · ')) : ''}
      ${lost ? noteHTML('Home Connect svarer ikke lige nu') : capVal(d, 'alarm_contact') ? noteHTML('Lågen er åben') : ''}`);
  }

  function deviceCard(d, compact) {
    if (has(d, 'komfovent_control_mode')) return ventCard(d);
    if (has(d, 'onoff.auto_mode') && has(d, 'fan_speed')) return purifierCard(d);
    if (has(d, 'vacuumcleaner_state')) return vacuumCard(d);
    if (has(d, 'mower_state')) return mowerCard(d);
    if (has(d, 'lg_dryer_current_state')) return dryerCard(d);
    if (/home-?connect/i.test(driverOf(d)) && /dishwasher|opvask/i.test(driverOf(d) + d.name)) return dishwasherCard(d);
    return genericCard(d, compact);
  }

  // Ukendte enheder: kun det vigtigste
  function genericCard(d, compact = false) {
    const caps = d.capabilities || Object.keys(d.capabilitiesObj || {});
    const o = (c) => d.capabilitiesObj[c] || {};
    const measures = caps.filter((c) => (c.startsWith('measure_') || c.startsWith('meter_')) && typeof capVal(d, c) === 'number' && !c.startsWith('meter_')).slice(0, compact ? 3 : 6);
    const strings = caps.filter((c) => !o(c).setable && (o(c).type === 'string' || o(c).type === 'enum') && capVal(d, c) != null && capVal(d, c) !== '').slice(0, 3);
    const alarms = caps.filter((c) => c.startsWith('alarm_') && capVal(d, c) === true);
    const controls = caps.filter((c) => o(c).setable && c !== 'onoff' && !/button/.test(c) && (!compact || o(c).type !== 'number')).slice(0, 3);
    const enumTitle = (c) => { const v = capVal(d, c); const hit = (o(c).values || []).find((x) => String(x.id) === String(v)); return hit ? (hit.title?.da || hit.title?.en || hit.title) : v; };
    return `<div class="card ${d.available === false ? 'offline' : ''}">
      <div class="card-title"><span>${esc(d.name)}</span>
        ${has(d, 'onoff') && o('onoff').setable !== false ? `<button class="switch ${capVal(d, 'onoff') ? 'on' : ''}" data-action="toggle" data-dev="${d.id}" data-cap="onoff" aria-label="Tænd/sluk"></button>` : ''}
      </div>
      ${measures.length ? `<div class="measures">${measures.map((c) => `<div class="measure"><div class="v">${fmt(capVal(d, c))}${esc(unitOf(d, c))}</div><div class="l">${esc(titleOf(d, c))}</div></div>`).join('')}</div>` : ''}
      ${strings.map((c) => `<div class="kv"><span>${esc(titleOf(d, c))}</span><b>${esc(enumTitle(c))}</b></div>`).join('')}
      ${controls.map((c) => controlHTML(d, c)).join('')}
      ${alarms.map((c) => `<div class="alarm">⚠ ${esc(titleOf(d, c))}</div>`).join('')}
    </div>`;
  }

  function thermoHTML(d) {
    const t = capVal(d, 'measure_temperature'), tg = capVal(d, 'target_temperature'), h = capVal(d, 'measure_humidity');
    const o = d.capabilitiesObj.target_temperature || {};
    const step = o.step || 0.5;
    const heating = has(d, 'is_heating') ? !!capVal(d, 'is_heating') : tg != null && t != null && tg > t + 0.2;
    return `<div class="sensor thermo ${heating ? 'heating' : ''} ${d.available === false ? 'offline' : ''}">
      <div class="name">${esc(d.name)}</div>
      <div class="big">${typeof t === 'number' ? fmt(t) + '°' : '–'}</div>
      ${typeof h === 'number' ? `<div class="small">${fmt(h, 0)}% fugt</div>` : ''}
      ${has(d, 'target_temperature') && o.setable !== false ? `<div class="tgt">
        <button data-action="step" data-dev="${d.id}" data-cap="target_temperature" data-delta="-${step}" aria-label="Lavere">−</button>
        <span>${typeof tg === 'number' ? fmt(tg) + '°' : '–'}</span>
        <button data-action="step" data-dev="${d.id}" data-cap="target_temperature" data-delta="${step}" aria-label="Højere">+</button></div>` : ''}
    </div>`;
  }

  function renderClimate(list) {
    if (!list.length) return '<div class="empty">Ingen klima-enheder fundet. Vælg dem under Indstillinger.</div>';
    const vents = list.filter(isVent).sort((a, b) => (/komfovent/i.test(b.name) ? 1 : 0) - (/komfovent/i.test(a.name) ? 1 : 0));
    const thermos = list.filter((d) => !isVent(d) && isThermo(d)).sort((a, b) => a.name.localeCompare(b.name, 'da'));
    const sensors = list.filter((d) => !isVent(d) && !isThermo(d));
    let html = vents.map((d) => deviceCard(d)).join('');
    if (thermos.length) html += `<h3 class="sub">Varme</h3><div class="sensors">${thermos.map(thermoHTML).join('')}</div>`;
    if (sensors.length) {
      html += `<div class="sensors" style="margin-top:10px">${sensors.map((d) => {
        const t = capVal(d, 'measure_temperature'), h = capVal(d, 'measure_humidity'), co2 = capVal(d, 'measure_co2');
        const big = typeof t === 'number' ? fmt(t) + '°' : typeof h === 'number' ? fmt(h, 0) + '%' : typeof co2 === 'number' ? fmt(co2, 0) : '–';
        const small = [typeof t === 'number' && typeof h === 'number' ? fmt(h, 0) + '% fugt' : '', typeof co2 === 'number' && typeof t === 'number' ? fmt(co2, 0) + ' ppm' : ''].filter(Boolean).join(' · ');
        return `<div class="sensor ${d.available === false ? 'offline' : ''}"><div class="name">${esc(d.name)}</div><div class="big">${big}</div>${small ? `<div class="small">${small}</div>` : ''}</div>`;
      }).join('')}</div>`;
    }
    return html;
  }

  function renderAppliances(list) {
    if (!list.length) return '<div class="empty">Ingen apparater valgt.</div>';
    return `<div class="appl">${list.map((d) => deviceCard(d, true)).join('')}</div>`;
  }

  function controlHTML(d, cap) {
    const o = d.capabilitiesObj[cap];
    const label = esc(titleOf(d, cap));
    if (o.type === 'enum' && Array.isArray(o.values)) {
      const cur = capVal(d, cap);
      return `<div class="ctl"><div class="ctl-label">${label}</div><div class="seg">${o.values.map((v) =>
        `<button class="${String(cur) === String(v.id) ? 'on' : ''}" data-action="set" data-dev="${d.id}" data-cap="${cap}" data-value="${esc(v.id)}" data-type="enum">${esc(v.title?.da || v.title?.en || v.title || v.id)}</button>`).join('')}</div></div>`;
    }
    if (o.type === 'boolean') {
      return `<div class="ctl"><div class="ctl-label"><span>${label}</span><button class="switch ${capVal(d, cap) ? 'on' : ''}" data-action="toggle" data-dev="${d.id}" data-cap="${cap}"></button></div></div>`;
    }
    if (o.type === 'number' && cap.startsWith('target_temperature')) {
      const v = capVal(d, cap);
      return `<div class="ctl"><div class="ctl-label">${label}</div><div class="stepper">
        <button data-action="step" data-dev="${d.id}" data-cap="${cap}" data-delta="-${o.step || 0.5}">−</button>
        <div class="val">${fmt(v)}${esc(unitOf(d, cap))}</div>
        <button data-action="step" data-dev="${d.id}" data-cap="${cap}" data-delta="${o.step || 0.5}">+</button></div></div>`;
    }
    if (o.type === 'number') {
      const v = capVal(d, cap);
      const shown = isFraction(o, cap) ? Math.round((v ?? 0) * 100) + '%' : fmt(v) + esc(unitOf(d, cap));
      return `<div class="ctl"><div class="ctl-label"><span>${label}</span><span class="rv">${shown}</span></div>${rangeHTML(d, cap, 'climate-range')}</div>`;
    }
    return '';
  }

  function renderLights(list) {
    if (!list.length) return '<div class="empty">Ingen lys fundet.</div>';
    const byZone = {};
    for (const d of list) (byZone[d.zone] ||= []).push(d);
    const zones = Object.keys(byZone).sort((a, b) => zoneName(a).localeCompare(zoneName(b), 'da'));
    return zones.map((z) => {
      const ds = byZone[z].sort((a, b) => a.name.localeCompare(b.name, 'da'));
      const anyOn = ds.some((d) => capVal(d, 'onoff'));
      return `<div class="zone" style="--n:${Math.min(ds.length, 3)};--n2:${Math.min(ds.length, 2)}"><div class="zone-head"><span class="zname">${esc(zoneName(z))}</span>
        ${anyOn && ds.length > 1 ? `<button data-action="zone-off" data-zone="${esc(z)}">Sluk alle</button>` : ''}</div>
        <div class="lights">${ds.map(lightHTML).join('')}</div></div>`;
    }).join('');
  }

  // "GRILLPLATS Plug (Sofa Lamp)" -> "Sofa Lamp"
  const lightName = (n) => n.match(/\bplug\b.*\(([^)]+)\)\s*$/i)?.[1] || n;

  function lightHTML(d) {
    const on = !!capVal(d, 'onoff');
    const dim = has(d, 'dim') ? capVal(d, 'dim') : null;
    const state = d.available === false ? 'Offline' : on ? (dim != null ? Math.round(dim * 100) + '%' : 'Tændt') : 'Slukket';
    return `<div class="light ${on ? 'on' : ''} ${d.available === false ? 'offline' : ''}">
      <button class="tap" data-action="toggle" data-dev="${d.id}" data-cap="onoff">
        <span class="bulb">${ICON.bulb}</span>
        <span><div class="lname">${esc(lightName(d.name))}</div><div class="lstate">${state}</div></span>
      </button>
      ${has(d, 'dim') && d.capabilitiesObj.dim.setable !== false ? rangeHTML(d, 'dim') : ''}
    </div>`;
  }

  function imageUrl(d) {
    const img = (d.images || []).find((i) => i.imageObj?.url) || null;
    if (!img) return '';
    const u = img.imageObj.url;
    if (/^https?:/.test(u) || u.startsWith('data:')) return u;
    return normalizeAddress(cfg.address) + u + (img.imageObj.lastUpdated ? '?t=' + img.imageObj.lastUpdated : '');
  }

  function renderSpeakers(list) {
    if (!list.length) return '<div class="empty">Ingen højttalere fundet.</div>';
    if (!list.find((d) => d.id === S.speaker)) {
      S.speaker = (list.find((d) => capVal(d, 'speaker_playing')) || list[0]).id;
    }
    const d = list.find((x) => x.id === S.speaker);
    const label = (s) => list.filter((x) => x.name === s.name).length > 1 ? `${s.name} (${isSonos(s) ? 'Sonos' : zoneName(s.zone)})` : s.name;
    const playing = !!capVal(d, 'speaker_playing');
    const muted = !!capVal(d, 'volume_mute');
    const art = cfg.demo ? '' : imageUrl(d);
    return `<div class="card ${d.available === false ? 'offline' : ''}">
      ${list.length > 1 ? `<div class="tabs">${list.map((s) => `<button class="${s.id === d.id ? 'on' : ''}" data-action="speaker" data-id="${s.id}">${capVal(s, 'speaker_playing') ? '<span class="dot"></span>' : ''}${esc(label(s))}</button>`).join('')}</div>` : `<div class="card-title">${esc(d.name)}</div>`}
      ${radioHTML(d)}
      <div class="np">
        <div class="art" ${art ? `style="background-image:url('${esc(art)}')"` : ''}>${art ? '' : ICON.note}</div>
        <div><div class="track">${esc(String(capVal(d, 'speaker_track') || '').replace(/^\s*\/\s*/, '') || (playing ? 'Afspiller' : 'Intet spiller'))}</div>
        <div class="artist">${esc(capVal(d, 'speaker_artist') || capVal(d, 'speaker_album') || '')}</div></div>
      </div>
      <div class="transport">
        ${has(d, 'speaker_prev') ? `<button data-action="press" data-dev="${d.id}" data-cap="speaker_prev" aria-label="Forrige">${ICON.prev}</button>` : ''}
        ${has(d, 'speaker_playing') ? `<button class="play" data-action="toggle" data-dev="${d.id}" data-cap="speaker_playing" aria-label="Afspil/pause">${playing ? ICON.pause : ICON.play}</button>` : ''}
        ${has(d, 'speaker_next') ? `<button data-action="press" data-dev="${d.id}" data-cap="speaker_next" aria-label="Næste">${ICON.next}</button>` : ''}
      </div>
      ${has(d, 'volume_set') ? `<div class="vol">
        ${has(d, 'volume_mute') ? `<button class="mute" data-action="toggle" data-dev="${d.id}" data-cap="volume_mute" aria-label="Lyd fra">${muted ? ICON.mute : ICON.vol}</button>` : ICON.vol}
        ${rangeHTML(d, 'volume_set')}</div>` : ''}
    </div>`;
  }

  // ---------- Radio (Sonos-favoritter) ----------
  const STATIONS = [
    { key: 'P3', label: 'P3', re: /\bP3\b/i },
    { key: 'P4', label: 'P4', re: /\bP4\b/i },
  ];
  const favCache = {};   // enheds-id -> { card, arg, options }
  let radioBusy = '';

  function radioHTML(d) {
    const now = [capVal(d, 'speaker_track'), capVal(d, 'speaker_artist'), capVal(d, 'speaker_album')].filter(Boolean).join(' ');
    const playing = !!capVal(d, 'speaker_playing');
    return `<div class="radio">${STATIONS.map((s) => {
      const on = playing && s.re.test(now);
      return `<button class="${on ? 'on' : ''} ${radioBusy === s.key ? 'busy' : ''}" data-action="radio" data-station="${s.key}" data-dev="${d.id}" aria-label="Afspil DR ${s.label} i ${esc(d.name)}"><small>DR</small>${s.label}</button>`;
    }).join('')}</div>`;
  }

  async function favorites(id) {
    if (favCache[id]) return favCache[id];
    const a = api();
    const load = async (card, arg) => {
      const r = await a.cardOptions(card, arg);
      return (favCache[id] = { card, arg, options: Array.isArray(r) ? r : Object.values(r || {}) });
    };
    try { return await load(`homey:device:${id}:cloud_play_sonos_favorite`, 'favorite'); }
    catch (e) { if (e.status === 401 || e.status === 403 || e instanceof TypeError) throw e; }
    // Kortet hedder noget andet (fx en anden Sonos-app): find det i listen
    const cards = Object.values((await a.actionCards()) || {});
    for (const c of cards) {
      const cid = String(c.id || '');
      if (!cid.startsWith(`homey:device:${id}:`) || !/favou?rite/i.test(cid)) continue;
      const arg = (c.args || []).find((x) => x.type === 'autocomplete');
      if (arg) return load(cid, arg.name);
    }
    throw new Error('Højttaleren har intet favorit-kort i Homey');
  }

  async function playStation(id, key) {
    const st = STATIONS.find((s) => s.key === key), d = dev(id);
    if (!st || !d || radioBusy) return;
    radioBusy = key; render();
    try {
      let err;
      try {
        const f = await favorites(id);
        const fav = f.options.find((o) => st.re.test(o.name || ''));
        if (!fav) { delete favCache[id]; throw new Error(`Fandt ingen Sonos-favorit med "${st.label}". Gem stationen som favorit i Sonos-appen.`); }
        await api().runCard(f.card, { [f.arg]: fav });
        toast(`${fav.name} i ${d.name}`);
      } catch (e) { err = e; }
      if (err) {
        // Reserve: et flow, der kan startes, og som har stationen i navnet
        const fl = S.flows.find((f) => st.re.test(f.name));
        if (fl) { await api().trigger(fl.kind, fl.id); toast('Startede flowet ' + fl.name); }
        else if (err.status === 401 || err.status === 403) throw new Error('API-nøglen må ikke starte radioen. Giv den fuld adgang til Flows i Homey.');
        else throw err;
      }
      setTimeout(() => refresh(), 1500);
    } catch (e) { toast(e instanceof TypeError ? explain(e) : e.message, true); }
    finally { radioBusy = ''; render(); }
  }

  // ---------- Google TV ----------
  const isGoogleTv = (d) => has(d, 'key_home') && has(d, 'current_application');
  const APPS = [
    // DR1-linket er det samme, som flowet "Google TV tændt → DR1 live" bruger
    { key: 'dr1', label: 'DR1', link: 'https://www.dr.dk/drtv/kanal/dr1_20875', play: true },
    { key: 'tv2', label: 'TV 2 Play', re: /^tv ?2 play$/i, pkg: 'dk.tv2.tv2playtv' },
    { key: 'netflix', label: 'Netflix', re: /^netflix$/i, link: 'netflix://' },
    { key: 'youtube', label: 'YouTube', re: /^youtube$/i, link: 'https://www.youtube.com' },
  ];
  const APP_NAMES = [[/dk\.dr\./, 'DR TV'], [/tv2/, 'TV 2 Play'], [/netflix/, 'Netflix'], [/youtube/, 'YouTube'], [/launcher/, 'Startskærm'], [/spotify/, 'Spotify'], [/disney/, 'Disney+'], [/hbo|wbd/, 'HBO Max'], [/mediashell|chromecast/, 'Cast']];
  const appName = (a) => APP_NAMES.find(([re]) => re.test(a))?.[1] || '';
  const TV = { cards: {}, loading: {}, remote: false, busy: '' };
  const screenOf = (d) => allDevices().find((x) => x.class === 'tv' && x.id !== d.id && x.zone === d.zone && has(x, 'volume_up'));

  // Find TV'ets kort "Open app" og "Open app link"
  async function loadTvCards(id) {
    if (TV.cards[id] || TV.loading[id]) return;
    TV.loading[id] = true;
    try {
      const a = api(), mine = Object.values((await a.actionCards()) || {}).filter((c) => String(c.id).startsWith(`homey:device:${id}:`) && /:open_/i.test(c.id));
      const found = { link: null, app: null, options: [] };
      for (const c of mine) {
        const arg = (c.args || []).find((x) => x.type !== 'device');
        if (!arg) continue;
        if (/link/i.test(c.id) || /link/i.test(arg.name)) found.link = { card: c.id, arg: arg.name };
        else {
          found.app = { card: c.id, arg: arg.name, type: arg.type };
          const r = arg.type === 'autocomplete' ? await a.cardOptions(c.id, arg.name) : arg.values;
          found.options = Array.isArray(r) ? r : Object.values(r || {});
        }
      }
      TV.cards[id] = found;
      render();
    } catch { setTimeout(() => { TV.loading[id] = false; }, 60000); }
  }
  const optName = (o) => String(o.name ?? o.title?.da ?? o.title?.en ?? o.title ?? o.label ?? '');
  function appTarget(id, app) {
    const c = TV.cards[id];
    if (!c) return null;
    // Apps, der ikke er på listen, sendes i samme format: navn + pakke-id
    const opt = app.re && c.app && (c.options.find((o) => app.re.test(optName(o))) || (app.pkg && { name: app.label, id: app.pkg }));
    if (opt) return { card: c.app.card, args: { [c.app.arg]: c.app.type === 'dropdown' ? opt.id : opt } };
    return app.link && c.link ? { card: c.link.card, args: { [c.link.arg]: app.link } } : null;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function openApp(id, key) {
    const app = APPS.find((a) => a.key === key), t = app && appTarget(id, app), d = dev(id);
    if (!t || TV.busy) return;
    TV.busy = key; render();
    try {
      if (!capVal(d, 'onoff')) {
        pending.set(id + ':onoff', { value: true, until: Date.now() + 8000 });
        await api().setCap(id, 'onoff', true);
        await sleep(1500);   // kort, så "tændt → DR1"-flowet ikke når at overtage
      }
      await api().runCard(t.card, t.args);
      toast('Åbner ' + app.label);
      if (app.play) { await sleep(6000); await api().setCap(id, 'key_play', true); }
    } catch (e) { toast(explain(e), true); }
    finally { TV.busy = ''; render(); setTimeout(() => refresh(), 1000); }
  }

  function renderTv(list) {
    return list.map((d) => {
      loadTvCards(d.id);
      const on = !!capVal(d, 'onoff'), playing = !!capVal(d, 'speaker_playing'), scr = screenOf(d), vol = scr || d;
      const app = appName(String(capVal(d, 'current_application') || ''));
      const now = on ? [app, app === 'Startskærm' ? '' : capVal(d, 'speaker_track')].filter(Boolean).join(' · ') || 'Tændt' : 'Slukket';
      const key = (cap, label, aria, dd = d) => (has(dd, cap) ? `<button data-action="key" data-dev="${dd.id}" data-cap="${cap}" aria-label="${aria}">${label}</button>` : '<span></span>');
      const apps = APPS.filter((a) => appTarget(d.id, a));
      return shell(d, 'Google TV', switchHTML(d, 'onoff'), `
        <div class="tv-now">${esc(now)}</div>
        ${apps.length ? `<div class="tv-apps">${apps.map((a) => `<button class="${TV.busy === a.key ? 'busy' : ''}" data-action="tv-app" data-dev="${d.id}" data-app="${a.key}">${a.label}</button>`).join('')}</div>` : ''}
        <div class="tv-row">
          ${key('key_rewind', '⏪︎', 'Spol tilbage')}
          <button class="main" data-action="key" data-dev="${d.id}" data-cap="${playing ? 'key_pause' : 'key_play'}" aria-label="${playing ? 'Pause' : 'Afspil'}">${playing && on ? ICON.pause : ICON.play}</button>
          ${key('key_fast_forward', '⏩︎', 'Spol frem')}
          <i></i>
          ${key('volume_down', '−', 'Skru ned', vol)}
          <button data-action="toggle" data-dev="${vol.id}" data-cap="volume_mute" aria-label="Lyd fra">${capVal(vol, 'volume_mute') ? ICON.mute : ICON.vol}</button>
          ${key('volume_up', '+', 'Skru op', vol)}
        </div>
        ${TV.remote ? `<div class="dpad">
          ${key('key_back', 'Tilbage', 'Tilbage')}${key('key_cursor_up', '▲', 'Op')}${key('key_home', 'Hjem', 'Startskærm')}
          ${key('key_cursor_left', '◀︎', 'Venstre')}${key('key_confirm', 'OK', 'OK')}${key('key_cursor_right', '▶︎', 'Højre')}
          <span></span>${key('key_cursor_down', '▼', 'Ned')}${scr ? `<button data-action="toggle" data-dev="${scr.id}" data-cap="onoff" aria-label="Tænd eller sluk TV-skærmen">Skærm</button>` : '<span></span>'}
        </div>` : ''}
        <button class="tv-more" data-action="tv-remote">${TV.remote ? 'Skjul piletaster' : 'Vis piletaster'}</button>`);
    }).join('');
  }

  // ---------- Elpris ----------
  const P = { days: {}, day: 'today', hour: null, error: false, last: 0 };
  const kr = (v) => v.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const hh = (h) => String(h).padStart(2, '0');

  async function refreshPrices() {
    if (Date.now() - P.last < 5 * 60000) return;
    P.last = Date.now();
    const now = new Date(), keys = [ElPris.dayKey(now), ElPris.dayKey(now, 1)];
    for (const k of Object.keys(P.days)) if (!keys.includes(k)) delete P.days[k];
    for (const k of keys) {
      if (P.days[k] || (k === keys[1] && ElPris.hourNow(now) < 13)) continue;
      try { const r = await api().prices(k); if (r?.length) P.days[k] = r; if (k === keys[0]) P.error = false; }
      catch { if (k === keys[0]) { P.error = true; P.last = Date.now() - 4 * 60000; } }   // prøv igen om et minut
    }
    renderPrice();
  }

  function renderPrice() {
    const now = new Date(), kT = ElPris.dayKey(now), kM = ElPris.dayKey(now, 1);
    const view = (k) => (P.days[k] ? ElPris.analyse(P.days[k], cfg.markup) : null);
    const today = view(kT), tom = view(kM);
    const cur = today?.hours.find((h) => h.start <= now && now < h.end);
    const pill = $('#price-pill');
    pill.hidden = !cur;
    if (!cur) {
      put('price', `<div class="empty">${P.error ? 'Kan ikke hente elprisen lige nu. Prøver igen om lidt.' : 'Henter elpris…'}</div>`);
      return;
    }
    const L = ElPris.LEVELS;
    const pillHTML = `<i></i><span>${L[cur.level]}</span><b>${kr(cur.total)} kr.</b>`;
    pill.className = 'pill ' + cur.level;
    if (last.pill !== pillHTML) { pill.innerHTML = pillHTML; last.pill = pillHTML; }

    if (!tom) P.day = 'today';
    const shown = P.day === 'tomorrow' ? tom : today;
    const max = Math.max(...shown.hours.map((h) => h.total));
    const diff = Math.round((cur.total / today.avg - 1) * 100);
    const best = ElPris.cheapestWindow([...today.hours, ...(tom?.hours || [])].filter((h) => h.end > now), 3);
    const sel = P.hour != null ? shown.hours[P.hour] : null;
    const bestDay = best && best.start >= ElPris.dayStart(tom) ? 'i morgen ' : '';
    put('price', `<div class="card price ${cur.level}">
      <div class="price-now"><div><span class="num">${kr(cur.total)}</span> <span class="unit">kr./kWh</span></div>
        <span class="level">${L[cur.level]} lige nu</span></div>
      <div class="price-sub"><span>${diff === 0 ? 'Som dagens gennemsnit' : `${Math.abs(diff)} % ${diff < 0 ? 'under' : 'over'} dagens snit`}</span>
        ${tom ? `<span class="daytabs"><button class="${P.day === 'today' ? 'on' : ''}" data-action="price-day" data-day="today">I dag</button><button class="${P.day === 'tomorrow' ? 'on' : ''}" data-action="price-day" data-day="tomorrow">I morgen</button></span>` : ''}</div>
      <div class="bars">${shown.hours.map((h, i) => `<button class="bar ${h.level} ${h === cur ? 'now' : ''} ${h.end <= now ? 'past' : ''} ${h === sel ? 'sel' : ''}" data-action="price-hour" data-i="${i}" aria-label="Kl. ${hh(h.hour)}: ${kr(h.total)} kr., ${L[h.level]}"><i style="height:${Math.max(4, (h.total / max) * 100)}%"></i></button>`).join('')}</div>
      <div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
      <div class="price-tip">${sel ? `Kl. ${hh(sel.hour)}–${hh((sel.hour + 1) % 24)}: <b>${kr(sel.total)} kr.</b> (${L[sel.level].toLowerCase()})`
        : best ? `Billigste 3 timer: <b>${best.start <= now ? `nu til kl. ${hh(best.to)}` : `${bestDay}kl. ${hh(best.from)}–${hh(best.to)}`}</b>, ca. ${kr(best.avg)} kr.` : ''}</div>
    </div>`);
  }

  // Flows med "→" i navnet er hjælpe-flows til fysiske knapper og vises kun, hvis man selv vælger dem
  const autoFlow = (f) => !/→|->/.test(f.name);

  function renderChips(items, action) {
    if (!items.length) return '<div class="empty">Ingen fundet.</div>';
    return items.map((m) => `<button class="chip" data-action="${action}" data-id="${esc(m.id)}" ${m.kind ? `data-kind="${m.kind}"` : ''}>${esc(m.name)}</button>`).join('');
  }

  function allDevices() { return Object.values(S.devices).map((d) => ({ ...d, id: d.id || d._id })); }
  function moodList() { return Object.entries(S.moods).map(([id, m]) => ({ id, name: m.name })).sort((a, b) => a.name.localeCompare(b.name, 'da')); }

  function render() {
    if (Date.now() < interactingUntil) return;
    const devs = allDevices();
    put('climate', renderClimate(pickList('climate', devs, isClimate)));
    put('lights', renderLights(pickList('lights', devs, isLight)));
    put('speakers', renderSpeakers(pickList('speakers', devs, isMusic(devs))));
    put('appliances', renderAppliances(pickList('appliances', devs, isAppliance)));
    const tvs = pickList('tv', devs, isGoogleTv);
    $('#tv-h').hidden = $('#tv').hidden = !tvs.length;
    put('tv', renderTv(tvs));
    renderPrice();
    const moods = pickList('moods', moodList(), () => true), flows = pickList('flows', S.flows, autoFlow);
    $('#moods-h').hidden = $('#moods').hidden = !moods.length;
    $('#flows-h').hidden = $('#flows').hidden = !flows.length;
    put('moods', renderChips(moods, 'mood'));
    put('flows', renderChips(flows, 'flow'));
  }

  // ---------- Hentning ----------
  let pollTimer, failing = 0;
  async function refresh(force = false) {
    if (!cfg.demo && (!cfg.address || !cfg.token)) { setStatus(false); showFirstRun(); return; }
    try {
      const a = api();
      if (force || Date.now() - S.lastSlow > SLOW_POLL_MS) {
        const [zones, moods, flows, adv] = await Promise.all([a.zones(), a.moods(), a.flows(), a.advFlows()]);
        S.zones = zones || {}; S.moods = moods || {};
        S.flows = [
          ...Object.values(flows || {}).filter((f) => f.triggerable && f.enabled !== false).map((f) => ({ id: f.id, name: f.name, kind: 'flow' })),
          ...Object.values(adv || {}).filter((f) => f.triggerable && f.enabled !== false).map((f) => ({ id: f.id, name: f.name, kind: 'adv' })),
        ].sort((x, y) => x.name.localeCompare(y.name, 'da'));
        S.lastSlow = Date.now();
      }
      S.devices = (await a.devices()) || {};
      setStatus(true);
      if (failing > 1) toast('Forbundet igen');
      failing = 0;
      render();
    } catch (e) {
      failing++;
      setStatus(false);
      if (failing === 1 || failing % 15 === 0) toast(explain(e), true);
    }
  }
  function explain(e) {
    if (e.status === 401 || e.status === 403) return 'Homey afviste API-nøglen. Tjek nøglen og dens rettigheder.';
    if (e instanceof TypeError) return 'Kan ikke nå Homey. Tjek adressen, og at tabletten er på samme netværk og har lov til at bruge lokalnettet.';
    return 'Fejl: ' + e.message;
  }
  function startPolling() {
    clearInterval(pollTimer);
    refresh(true);
    pollTimer = setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  // ---------- Handlinger ----------
  async function setCap(id, cap, value, holdMs = 6000) {
    pending.set(id + ':' + cap, { value, until: Date.now() + holdMs });
    render();
    try { await api().setCap(id, cap, value); }
    catch (e) { pending.delete(id + ':' + cap); render(); toast(explain(e), true); }
  }
  const dev = (id) => allDevices().find((d) => d.id === id);

  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const { action, dev: id, cap } = el.dataset;
    switch (action) {
      case 'toggle': { const d = dev(id); if (d) setCap(id, cap, !capVal(d, cap)); break; }
      case 'press': setCap(id, cap, true, 800); break;
      case 'set': {
        const v = el.dataset.type === 'enum' ? el.dataset.value : JSON.parse(el.dataset.value);
        setCap(id, cap, v); break;
      }
      case 'step': {
        const d = dev(id); if (!d) break;
        const o = d.capabilitiesObj[cap];
        let v = (capVal(d, cap) ?? 20) + parseFloat(el.dataset.delta);
        if (o.min != null) v = Math.max(o.min, v);
        if (o.max != null) v = Math.min(o.max, v);
        setCap(id, cap, Math.round(v * 10) / 10); break;
      }
      case 'key': try { await api().setCap(id, cap, true); if (/play|pause/.test(cap)) setTimeout(() => refresh(), 800); } catch (e) { toast(explain(e), true); } break;
      case 'tv-app': openApp(id, el.dataset.app); break;
      case 'tv-remote': TV.remote = !TV.remote; render(); break;
      case 'act': {
        const key = el.dataset.key;
        if (el.dataset.confirm && armed !== key) {
          armed = key; render();
          setTimeout(() => { if (armed === key) { armed = ''; render(); } }, 4000);
          break;
        }
        armed = ''; render();
        try { await api().setCap(id, cap, el.dataset.value || true); toast('Sendt'); setTimeout(() => refresh(), 1500); }
        catch (e) { toast(explain(e), true); }
        break;
      }
      case 'zone-off': {
        const z = el.dataset.zone;
        pickList('lights', allDevices(), isLight).filter((d) => d.zone === z && capVal(d, 'onoff')).forEach((d) => setCap(d.id, 'onoff', false));
        break;
      }
      case 'speaker': S.speaker = el.dataset.id; render(); break;
      case 'radio': playStation(id, el.dataset.station); break;
      case 'price-day': P.day = el.dataset.day; P.hour = null; renderPrice(); break;
      case 'price-hour': { const i = Number(el.dataset.i); P.hour = P.hour === i ? null : i; renderPrice(); break; }
      case 'mood': fire(el, () => api().setMood(el.dataset.id)); break;
      case 'flow': fire(el, () => api().trigger(el.dataset.kind, el.dataset.id)); break;
      case 'open-settings': openSettings(); break;
      case 'test': testConnection(); break;
      case 'demo': cfg.demo = true; save(); $('#settings').close(); S.lastSlow = 0; P.days = {}; P.last = 0; refreshPrices(); startPolling(); toast('Demo-tilstand — ingen rigtige enheder styres'); break;
      case 'save': saveSettings(); break;
      case 'reset': if (confirmReset()) { localStorage.removeItem(STORE_KEY); location.reload(); } break;
    }
  });

  async function fire(el, fn) {
    el.classList.add('fired');
    try { await fn(); setTimeout(() => el.classList.remove('fired'), 900); }
    catch (e) { el.classList.remove('fired'); toast(explain(e), true); }
  }

  // Sliders: live label, send ved slip
  document.addEventListener('pointerdown', (ev) => { if (ev.target.matches('input[type=range]')) interactingUntil = Date.now() + 60000; });
  document.addEventListener('input', (ev) => {
    const r = ev.target;
    if (!r.matches('input[type=range]')) return;
    interactingUntil = Date.now() + 60000;
    const pct = ((r.value - r.min) / ((r.max - r.min) || 1)) * 100;
    r.style.setProperty('--pct', pct + '%');
    const rv = r.closest('.ctl')?.querySelector('.rv'); if (rv) rv.textContent = r.value + (r.dataset.scale === '100' ? '%' : '');
    const ls = r.closest('.light')?.querySelector('.lstate'); if (ls) ls.textContent = r.value + '%';
  });
  document.addEventListener('change', (ev) => {
    const r = ev.target;
    if (!r.matches('input[type=range]')) return;
    const scale = Number(r.dataset.scale) || 1;
    let value = Number(r.value) / scale;
    interactingUntil = 0;
    if (r.dataset.cap === 'dim') { const d = dev(r.dataset.dev); if (d && !capVal(d, 'onoff') && value > 0) pending.set(d.id + ':onoff', { value: true, until: Date.now() + 6000 }); }
    setCap(r.dataset.dev, r.dataset.cap, value);
  });

  // ---------- Indstillinger ----------
  function showFirstRun() {
    put('climate', '<div class="card">Velkommen! Tryk på ⚙ øverst til højre for at forbinde til din Homey Pro — eller prøv demoen.</div>');
  }

  function openSettings() {
    $('#cfg-address').value = cfg.demo && !cfg.address ? '' : cfg.address;
    $('#cfg-token').value = cfg.token;
    $('#cfg-night').checked = cfg.night;
    $('#cfg-markup').value = cfg.markup || '';
    $('#test-result').textContent = '';
    buildPickers();
    $('#settings').showModal();
  }

  function buildPickers() {
    const devs = allDevices().sort((a, b) => a.name.localeCompare(b.name, 'da'));
    const sections = [
      ['climate', 'Klima & ventilation', devs, isClimate, (d) => zoneName(d.zone)],
      ['lights', 'Lys', devs, isLight, (d) => zoneName(d.zone)],
      ['speakers', 'Musik', devs, isMusic(devs), (d) => zoneName(d.zone)],
      ['tv', 'TV', devs.filter((d) => isGoogleTv(d)), isGoogleTv, (d) => zoneName(d.zone)],
      ['appliances', 'Apparater', devs, isAppliance, (d) => zoneName(d.zone)],
      ['moods', 'Stemninger', moodList(), () => true, () => ''],
      ['flows', 'Flows', S.flows, autoFlow, (f) => (f.kind === 'adv' ? 'Avanceret' : '')],
    ];
    if (!devs.length) { $('#pickers').innerHTML = '<p class="muted">Forbind først — så kan du vælge enheder her.</p>'; return; }
    $('#pickers').innerHTML = sections.map(([key, title, items, auto, sub]) => {
      const chosen = cfg.pick[key];
      const shown = new Set(pickList(key, items, auto).map((x) => x.id));
      const candidates = key === 'moods' || key === 'flows' ? items : items.filter((d) => auto(d) || (chosen || []).includes(d.id) || key === 'climate' && (has(d, 'measure_temperature') || has(d, 'measure_humidity')) || key === 'lights' && has(d, 'onoff') || key === 'speakers' && isSpeaker(d) || key === 'appliances' && !isLight(d) && !isSpeaker(d));
      return `<details class="picker" data-key="${key}"><summary>${title} <span class="muted">— ${chosen?.length ? 'valgt manuelt' : 'automatisk'} (${shown.size})</span></summary>
        <div class="opts">${candidates.map((x) => `<label><input type="checkbox" value="${esc(x.id)}" ${chosen?.length && shown.has(x.id) ? 'checked' : ''}> ${esc(x.name)} <small>${sub(x) === x.name ? '' : esc(sub(x))}</small></label>`).join('') || '<span class="muted">Intet at vælge</span>'}</div></details>`;
    }).join('');
  }

  async function testConnection() {
    const c = { ...cfg, address: $('#cfg-address').value, token: $('#cfg-token').value };
    const out = $('#test-result');
    if (!c.address || !c.token) { out.textContent = 'Udfyld adresse og nøgle.'; return; }
    out.textContent = 'Tester…';
    try {
      const d = await http('GET', '/api/manager/devices/device/', undefined, c);
      out.textContent = `✓ Forbundet — ${Object.keys(d || {}).length} enheder fundet`;
    } catch (e) { out.textContent = '✕ ' + explain(e); }
  }

  function saveSettings() {
    const addr = $('#cfg-address').value.trim();
    const tok = $('#cfg-token').value.trim();
    const changedConn = addr !== cfg.address || tok !== cfg.token;
    cfg.address = addr; cfg.token = tok; cfg.night = $('#cfg-night').checked;
    cfg.markup = parseFloat($('#cfg-markup').value.replace(',', '.')) || 0;
    if (changedConn && addr && tok) cfg.demo = false;
    document.querySelectorAll('details.picker').forEach((det) => {
      const ids = [...det.querySelectorAll('input:checked')].map((i) => i.value);
      cfg.pick[det.dataset.key] = ids.length ? ids : null;
    });
    if (changedConn) cfg.pick = { ...defaults.pick };
    save();
    $('#settings').close();
    Object.keys(last).forEach((k) => delete last[k]);
    if (changedConn) { S.devices = {}; S.lastSlow = 0; TV.cards = {}; TV.loading = {}; P.days = {}; P.last = 0; refreshPrices(); startPolling(); } else render();
    toast('Gemt');
  }

  function confirmReset() { return window.confirm('Slet adresse, nøgle og alle valg på denne enhed?'); }

  // ---------- Ur, nat-dæmpning ----------
  function tick() {
    const now = new Date();
    $('#time').textContent = now.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    $('#date').textContent = now.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long' });
    const h = now.getHours();
    const night = cfg.night && (h >= NIGHT_FROM || h < NIGHT_TO);
    $('#dimmer').hidden = !(night && Date.now() - lastTouch > DIM_AFTER_MS);
  }
  let lastTouch = Date.now();
  ['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, (e) => {
    const wasDim = !$('#dimmer').hidden;
    lastTouch = Date.now();
    if (wasDim) { $('#dimmer').hidden = true; e.preventDefault(); e.stopPropagation(); }
  }, true));
  setInterval(tick, 1000); tick();

  // ---------- Start ----------
  refreshPrices();
  setInterval(refreshPrices, 60000);
  setInterval(renderPrice, 30000);   // skift time uden at vente på data
  if (cfg.demo || (cfg.address && cfg.token)) startPolling(); else { setStatus(false); showFirstRun(); }
})();
