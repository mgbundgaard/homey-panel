/* Demo-data, så panelet kan prøves uden en Homey. Bruges kun i demo-tilstand. */
window.DemoHomey = (() => {
  const num = (title, value, units, extra = {}) => ({ type: 'number', title, value, units, setable: false, ...extra });
  const bool = (value, setable = false) => ({ type: 'boolean', title: '', value, setable });
  const zones = {
    z1: { name: 'Opholdsstue' }, z2: { name: 'Køkken' }, z3: { name: 'Primært soveværelse' }, z4: { name: 'Gang' },
    z5: { name: 'Børneværelse' }, z6: { name: 'Kontor' }, z7: { name: 'Badeværelse' }, z8: { name: 'Toilet' }, z9: { name: 'Hjem' }, z10: { name: 'Garden' },
  };
  const light = (id, name, zone, on, dim, cls = 'light') => ({
    id, name, zone, class: cls, available: true,
    capabilitiesObj: {
      onoff: { type: 'boolean', title: 'Tændt', value: on, setable: true },
      ...(dim != null ? { dim: { type: 'number', title: 'Lysstyrke', value: dim, min: 0, max: 1, step: 0.01, setable: true } } : {}),
    },
  });
  const thermo = (id, name, zone, t, tg) => ({
    id, name, zone, class: 'thermostat', available: true, driverId: 'homey:app:com.uponor.smatrix:thermostat',
    capabilitiesObj: {
      measure_temperature: num('Temperatur', t, '°C'),
      target_temperature: { type: 'number', title: 'Ønsket temperatur', value: tg, min: 5, max: 35, step: 0.5, units: '°C', setable: true },
    },
  });
  const speaker = (id, name, zone, playing, track, artist, vol, driverId = 'homey:app:com.sonos:speaker') => ({
    id, name, zone, class: 'speaker', available: true, driverId,
    capabilitiesObj: {
      speaker_playing: { type: 'boolean', title: 'Afspiller', value: playing, setable: true },
      speaker_prev: { type: 'boolean', title: 'Forrige', value: false, setable: true },
      speaker_next: { type: 'boolean', title: 'Næste', value: false, setable: true },
      speaker_track: { type: 'string', title: 'Nummer', value: track },
      speaker_artist: { type: 'string', title: 'Kunstner', value: artist },
      volume_set: { type: 'number', title: 'Lydstyrke', value: vol, min: 0, max: 1, step: 0.01, setable: true },
      volume_mute: { type: 'boolean', title: 'Lyd fra', value: false, setable: true },
    },
  });
  const list = [
    { id: 'vent', name: 'Komfovent C6/C6M', zone: 'z9', class: 'fan', available: true, driverId: 'homey:app:com.trondole.komfovent-c6m:komfovent_c6m',
      capabilitiesObj: {
        onoff: bool(true, true),
        komfovent_control_mode: { type: 'enum', value: 'normal', setable: true, values: ['away', 'normal', 'intensive', 'boost'].map((id) => ({ id, title: id })) },
        'measure_temperature.outdoor': num('', 4, '°C'), 'measure_temperature.supply': num('', 18.6, '°C'), 'measure_temperature.extract': num('', 21.7, '°C'), 'measure_temperature.target': num('', 18.5, '°C'),
        'measure_humidity.panel1': num('', 33, '%'), measure_komfovent_flow_supply: num('', 175, 'm³/h'), measure_power: num('', 143, 'W'),
        komfovent_linked_target: num('', 0.36, '%', { min: 0.2, max: 1, step: 0.01, setable: true }),
        komfovent_heating_allowed: bool(true, true), komfovent_filter_percent: num('', 0, '%'), komfovent_alarm_count: num('', 1, ''), alarm_generic: bool(true),
      } },
    { id: 'pur', name: 'STARKVIND Air Purifier', zone: 'z9', class: 'fan', available: true, driverId: 'homey:app:com.ikea.tradfri:air_purifier_starkvind',
      capabilitiesObj: { onoff: bool(false, true), 'onoff.auto_mode': bool(false, true), measure_air_quality: { type: 'string', value: 'Good' }, fan_speed: num('', 20, '', { min: 10, max: 50, step: 5, setable: true }) } },
    thermo('t1', 'Stue', 'z1', 21.8, 22), thermo('t2', 'Soveværelse', 'z3', 19.1, 19), thermo('t3', 'Værelse nummer to', 'z5', 20.6, 21),
    thermo('t4', 'Værelse nummer et', 'z9', 20.2, 20), thermo('t5', 'Forældrebadeværelse', 'z7', 22.4, 23), thermo('t6', 'Badeværelse', 'z8', 21.9, 22),
    thermo('t7', 'Kontor lille', 'z6', 20.8, 21), thermo('t8', 'Gang', 'z4', 20.1, 20),
    light('l1', 'TRÅDFRI Dimmable Transformer', 'z3', true, 1), light('l2', 'JETSTRÖM loftslampe', 'z3', false, 0.8),
    light('l3', 'Bedroom light', 'z3', true, null, 'socket'), light('l4', 'KAJPLATS GU10', 'z7', false, 0.7),
    light('l5', 'Køkken Spots', 'z2', true, 0.77), light('l6', 'Gang Spots', 'z4', true, 0.81), light('l7', 'Bryggers Spots', 'z4', false, 0.5),
    light('l8', 'Outdoor light', 'z10', true, null), light('l9', 'GRILLPLATS Plug (Sofa Lamp)', 'z1', true, null, 'socket'),
    light('l10', 'GRILLPLATS Plug (Christmas light)', 'z10', true, null, 'socket'),
    speaker('sp1', 'Stue', 'z1', true, 'Kind of Blue — So What', 'Miles Davis', 0.28),
    speaker('sp2', 'Køkken', 'z2', false, '', '', 0.4), speaker('sp3', 'Kontor', 'z6', false, '', '', 0.2),
    speaker('cc', 'Stue', 'z1', false, '', '', 0.5, 'homey:app:com.google.chromecast:chromecast'),
    { id: 'vac', name: 'L50 Ultra', zone: 'z6', class: 'vacuumcleaner', available: true, driverId: 'homey:app:com.dreame.vacuum.cloud:vacuum',
      capabilitiesObj: { onoff: bool(false, true), vacuumcleaner_state: { type: 'enum', value: 'charging', setable: true, values: [] }, measure_battery: num('', 100, '%'), dreame_cleaning_progress: num('', 0, '%'),
        dreame_main_brush_left: num('', 0, '%'), dreame_side_brush_left: num('', 46, '%'), dreame_filter_left: num('', 0, '%'), dreame_sensor_dirty_left: num('', 0, '%'), dreame_error: { type: 'string', value: 'None' }, alarm_tank_empty: bool(true) } },
    { id: 'mow', name: 'Navimow i206 AWD', zone: 'z10', class: 'other', available: true, driverId: 'homey:app:nl.tomcoonen.navimow:mower',
      capabilitiesObj: { mower_state: { type: 'enum', value: 'idle' }, measure_battery: num('', 84, '%'), onoff: bool(false, true), start_button: bool(null, true), pause_button: bool(null, true), resume_button: bool(null, true), dock_button: bool(null, true) } },
    { id: 'dw', name: 'Opvaskemaskine', zone: 'z2', class: 'other', available: true, driverId: 'homey:app:com.home-connect:dishwasher', warningMessage: null,
      capabilitiesObj: { onoff: bool(true, true), alarm_contact: bool(false), 'bshc_string.remaining_time': { type: 'string', value: '0:42' }, 'bshc_string.progress': { type: 'string', value: '65%' } } },
    { id: 'dry', name: 'Tørretumbler', zone: 'z4', class: 'dryer', available: true, driverId: 'homey:app:com.lge.thinq.appliance:dryer',
      capabilitiesObj: { lg_dryer_current_state: { type: 'enum', value: 'POWER_OFF' }, lg_dryer_operation_mode: { type: 'enum', value: null, setable: true }, lg_remote_control_enabled: { type: 'enum', value: 'false' }, lg_remain_time: { type: 'string', value: '00:00' } } },
    { id: 'gtv', name: 'Stue Google TV', zone: 'z1', class: 'tv', available: true, driverId: 'homey:app:com.android.tv:remote',
      capabilitiesObj: { onoff: bool(true, true), current_application: { type: 'string', value: 'dk.dr.tvplayer' }, speaker_playing: bool(true, true), speaker_track: { type: 'string', value: 'TV Avisen' },
        ...Object.fromEntries(['volume_up', 'volume_down', 'volume_mute', 'key_play', 'key_pause', 'key_rewind', 'key_fast_forward', 'key_cursor_up', 'key_cursor_down', 'key_cursor_left', 'key_cursor_right', 'key_back', 'key_home', 'key_confirm'].map((k) => [k, bool(null, true)])) } },
    { id: 'sony', name: 'Sony TV Fjernbetjening', zone: 'z1', class: 'tv', available: true, driverId: 'homey:app:com.sony.ir:sony_tv',
      capabilitiesObj: { onoff: bool(false, true), volume_mute: bool(false, true), volume_up: bool(null, true), volume_down: bool(null, true) } },
  ];
  Object.keys(zones).forEach((k) => (zones[k].id = k));
  list.forEach((d) => (d.capabilities = Object.keys(d.capabilitiesObj)));
  const devices = Object.fromEntries(list.map((d) => [d.id, d]));
  const moods = { m1: { name: 'Morgen' }, m2: { name: 'Hygge' }, m3: { name: 'Film' }, m4: { name: 'Godnat' } };
  const flows = {
    f1: { id: 'f1', name: 'Godmorgen', triggerable: true, enabled: true },
    f2: { id: 'f2', name: 'Ud af huset', triggerable: true, enabled: true },
    f3: { id: 'f3', name: 'Kommer hjem', triggerable: true, enabled: true },
  };
  const adv = { a1: { id: 'a1', name: 'Natten', triggerable: true, enabled: true } };
  const wait = (v) => new Promise((r) => setTimeout(() => r(structuredClone(v)), 60));
  return {
    devices: () => wait(devices), zones: () => wait(zones), moods: () => wait(moods),
    flows: () => wait(flows), advFlows: () => wait(adv),
    setCap: (id, cap, value) => {
      const o = devices[id]?.capabilitiesObj[cap];
      if (o && !/^speaker_(next|prev)$/.test(cap)) o.value = value;
      if (cap === 'dim' && value > 0 && devices[id].capabilitiesObj.onoff) devices[id].capabilitiesObj.onoff.value = true;
      return wait(null);
    },
    actionCards: () => wait({ a: { id: 'homey:device:gtv:open_application', args: [{ name: 'app', type: 'autocomplete' }] }, b: { id: 'homey:device:gtv:open_link', args: [{ name: 'app_link', type: 'text' }] } }),
    cardOptions: () => wait([{ id: '1', name: 'DR P3' }, { id: '2', name: 'DR P4 Østjylland' }, { id: '3', name: 'Morgenmusik' }]),
    runCard: (cardId, args) => {
      if (!args.favorite) return wait(null);
      const c = devices[cardId.split(':')[2]].capabilitiesObj;
      c.speaker_playing.value = true; c.speaker_track.value = args.favorite.name; c.speaker_artist.value = 'Radio';
      return wait(null);
    },
    // Opdigtede priser med en typisk døgnkurve
    prices: (day) => wait([.62, .58, .55, .54, .56, .63, .78, .96, 1.02, .9, .76, .68, .64, .62, .66, .74, .9, 1.12, 1.2, 1.08, .92, .82, .74, .66]
      .map((v, h) => ({ DKK_per_kWh: v, time_start: new Date(`${day}T${String(h).padStart(2, '0')}:00:00`).toISOString(), time_end: new Date(new Date(`${day}T${String(h).padStart(2, '0')}:00:00`).getTime() + 36e5).toISOString() }))),
    setMood: () => wait(null), trigger: () => wait(null),
  };
})();
