function bindWeatherLink(link, homey) {
  link.addEventListener('click', async event => {
    if (typeof homey.popup !== 'function') return;
    event.preventDefault();
    try {
      await homey.popup(link.href);
    } catch {
      window.open(link.href, '_blank', 'noopener,noreferrer');
    }
  });
}

function onHomeyReady(Homey) {
  let nl, phrases, currentWeather;
  const translations = {
    nl: {
      title: 'Pelletkachel',
      controls: 'Bediening',
      fan: 'Ventilator',
      off: 'Uit',
      auto: 'Automatisch',
      standby: 'Stand-by',
      modulate: 'Uit · Op laag vermogen doorbranden',
      autoRestart: 'Aan · Automatisch uitdoven en herstarten',
      target: 'Gewenste temperatuur',
      noControls: 'Geen instellingen beschikbaar.',
      alarm: 'Storing',
      pelletsEmpty: 'Pellets op',
      pelletReserve: 'Pelletreserve bereikt',
      serviceRemaining: 'Onderhoud binnen {hours} uur',
      serviceDue: 'Onderhoud nodig',
      online: 'Online',
      turnOn: 'Kachel aanzetten',
      turnOff: 'Kachel uitzetten',
      power: 'Vermogen',
      offline: 'Onbereikbaar',
      empty: 'Koppel een kachel in Homey.',
      failed: 'Instellen mislukt.',
      readFailed: 'Status ophalen mislukt.',
    },
    en: {
      title: 'Pellet stove',
      controls: 'Controls',
      fan: 'Fan speed',
      off: 'Off',
      auto: 'Automatic',
      standby: 'Standby',
      modulate: 'Off · Keep burning at low power',
      autoRestart: 'On · Stop and restart automatically',
      target: 'Target temperature',
      noControls: 'No settings available.',
      alarm: 'Alarm',
      pelletsEmpty: 'Out of pellets',
      pelletReserve: 'Pellet reserve reached',
      serviceRemaining: 'Service due within {hours} hours',
      serviceDue: 'Service due',
      online: 'Online',
      turnOn: 'Turn stove on',
      turnOff: 'Turn stove off',
      power: 'Power',
      offline: 'Unavailable',
      empty: 'Pair a stove in Homey.',
      failed: 'Could not apply change.',
      readFailed: 'Could not load status.',
    },
  };

  const get = id => document.getElementById(id);

  bindWeatherLink(get('weatherSource'), Homey);
  const selector = get('device');
  let stoves = [],
    busy = false,
    loading = false;
  let lastHeight = 0;
  const standbySelect = get('standby');
  function setLanguage(language) {
    if (nl === (language === 'nl')) return;
    nl = language === 'nl';
    phrases = nl ? translations.nl : translations.en;
    delete get('target').dataset.range;
    delete get('fan').dataset.range;
    get('name').textContent = phrases.title;
    get('powerLabel').textContent = phrases.power;
    get('controlsLabel').textContent = phrases.controls;
    get('targetLabel').textContent = phrases.target;
    get('fanLabel').textContent = phrases.fan;
    get('standbyLabel').textContent = phrases.standby;
    standbySelect.replaceChildren(
      new Option(phrases.modulate, 'modulate'),
      new Option(phrases.autoRestart, 'auto_restart'),
    );
    get('controlsEmpty').textContent = phrases.noControls;
    get('up').setAttribute(
      'aria-label',
      nl ? 'Vermogen verhogen' : 'Increase power',
    );
    get('down').setAttribute(
      'aria-label',
      nl ? 'Vermogen verlagen' : 'Decrease power',
    );
    selector.setAttribute('aria-label', phrases.title);
    renderWeather(currentWeather);
  }

  const selectedStove = () =>
    stoves.find(stove => stove.id === selector.value) || stoves[0];

  const format = value => Number(value).toLocaleString(nl ? 'nl' : 'en');

  const temp = value => (Number.isFinite(value) ? format(value) + ' °C' : '—');

  function renderWeather(weather) {
    currentWeather = weather;
    const hour = new Date().getHours();
    const sky = get('sky');
    const code = weather?.code ?? -1;
    const isDay = weather?.isDay ?? (hour >= 7 && hour < 19);
    const scene = code + ':' + isDay;
    // Keep the animation running when only the temperature changes.
    if (sky.dataset.scene !== scene) {
      sky.dataset.scene = scene;
      sky.replaceChildren();
      paintWeather(sky, {code, isDay});
    }
    get('weatherSource').hidden = !weather;
    get('outside').textContent = weather ? temp(weather.temperature) : '';
  }

  async function refreshWeather() {
    try {
      renderWeather(await Homey.api('GET', '/weather', {}));
    } catch {
      renderWeather(null);
    }
  }

  function render() {
    const stove = selectedStove();
    get('name').textContent = stove?.name || phrases.title;
    const availability = get('availability');
    availability.hidden = !stove;
    availability.dataset.online = String(stove?.available === true);
    get('availabilityLabel').textContent = stove?.available
      ? phrases.online
      : phrases.offline;
    for (const button of [get('toggle'), get('stove')]) {
      button.disabled = busy || !stove?.available || typeof stove?.on !== 'boolean';
      button.setAttribute('aria-pressed', String(stove?.on === true));
      button.setAttribute('aria-label', stove?.on ? phrases.turnOff : phrases.turnOn);
    }
    const status = stove?.status?.trim() ?? '';
    const showStatus = stove?.available && !['burning', 'off', 'uit'].includes(status.toLowerCase());
    get('status').textContent = showStatus ? status : stove ? '' : phrases.empty;
    const notices = [];
    if (stove?.available) {
      if (stove.alarm) notices.push(`${phrases.alarm}: ${stove.alarm}`);
      if (stove.pelletsEmpty) notices.push(phrases.pelletsEmpty);
      else if (stove.pelletReserve) notices.push(phrases.pelletReserve);
      if (Number.isFinite(stove.serviceRemaining) && stove.serviceRemaining <= 25) {
        notices.push(stove.serviceRemaining === 0
          ? phrases.serviceDue
          : phrases.serviceRemaining.replace('{hours}', format(stove.serviceRemaining)));
      }
    }
    get('notices').textContent = notices.join(' · ');
    get('notices').hidden = notices.length === 0;
    const room = stove?.room;
    get('room').textContent = temp(room);
    const arc = get('arc');
    const fraction = renderMarker(get('roomMarker'), room);
    arc.setAttribute('visibility', Number.isFinite(room) ? 'visible' : 'hidden');
    const arcLength = 88 * Math.PI;
    arc.setAttribute('stroke-dasharray', fraction * arcLength + ' ' + arcLength);
    renderMarker(get('targetMarker'), stove?.target?.current);
    const power = stove?.power;
    get('stove').classList.toggle(
      'is-on',
      stove?.available === true && stove.on === true,
    );
    get('level').textContent = Number.isFinite(power?.current)
      ? format(power.current)
      : '—';
    get('up').disabled = busy || !power?.enabled || power.current >= power.max;
    get('down').disabled =
      busy || !power?.enabled || power.current <= power.min;
    renderSelect('target', 'targetField', stove?.target, temp);
    const fan = stove?.fan;
    renderSelect('fan', 'fanField', fan, value => {
      if (value === 0) return phrases.off;
      if (fan.automatic && value === 6) return phrases.auto;
      return format(value);
    });
    const standby = stove?.standby;
    get('standbyField').hidden = !standby;
    standbySelect.value = standby?.current ?? '';
    standbySelect.disabled = busy || !standby?.enabled;
    get('controlsEmpty').hidden = Boolean(stove?.target || fan || standby);
    updateHeight();
  }

  function renderMarker(marker, value) {
    const valid = Number.isFinite(value);
    marker.setAttribute('visibility', valid ? 'visible' : 'hidden');
    if (!valid) return 0;

    const fraction = Math.max(0, Math.min(1, value / 40));
    const angle = fraction * Math.PI;
    marker.setAttribute('cx', 170 - 88 * Math.cos(angle));
    marker.setAttribute('cy', 140 - 88 * Math.sin(angle));
    return fraction;
  }

  function renderSelect(id, field, control, label) {
    const select = get(id);
    get(field).hidden = !control;
    select.disabled = busy || !control?.enabled;
    if (!control) return;

    const {min, max, step, current} = control;
    const range = `${min}:${max}:${step}:${Boolean(control.automatic)}`;
    if (select.dataset.range !== range) {
      const options = [];
      for (let index = 0; index <= Math.floor((max - min) / step + 1e-8) && index < 256; index++) {
        const value = Number((min + index * step).toFixed(8));
        options.push(new Option(label(value), String(value)));
      }
      select.replaceChildren(...options);
      select.dataset.range = range;
    }
    select.value = String(Number(current?.toFixed(8)));
  }

  const widgetHeight = () => Math.ceil(get('widget').getBoundingClientRect().height) + 1;

  function updateHeight() {
    const height = widgetHeight();
    if (!height || !Homey.setHeight || height === lastHeight) return;
    lastHeight = height;
    Promise.resolve().then(() => Homey.setHeight(height)).catch(() => {
      if (lastHeight === height) lastHeight = 0;
    });
  }

  function selectSetting(control, value) {
    const stove = selectedStove();
    if (busy || !stove?.[control]?.enabled || value === '') return;
    return sendAdjustment({id: stove.id, control, value: Number(value)}, result => {
      stove[control].current = result.value;
    });
  }

  async function adjust(direction) {
    const stove = selectedStove();
    const power = stove?.power;
    if (busy || !power?.enabled) return;
    const value = Number(
      Math.max(
        power.min,
        Math.min(power.max, power.current + direction * power.step),
      ).toFixed(8),
    );
    await sendAdjustment({id: stove.id, value}, result => {
      power.current = result.value;
    });
  }

  async function sendAdjustment(payload, apply) {
    busy = true;
    get('message').textContent = '';
    render();
    try {
      apply(await Homey.api('POST', '/adjust', payload));
    } catch {
      get('message').textContent = phrases.failed;
    } finally {
      busy = false;
      render();
    }
  }

  function toggleStove() {
    const stove = selectedStove();
    if (busy || !stove?.available || typeof stove?.on !== 'boolean') return;
    return sendAdjustment({id: stove.id, on: !stove.on}, result => {
      stove.on = result.on;
    });
  }

  get('toggle').onclick = toggleStove;
  get('stove').onclick = toggleStove;
  get('up').onclick = () => adjust(1);
  get('down').onclick = () => adjust(-1);

  async function refresh() {
    if (busy || loading || document.hidden) return;
    loading = true;
    try {
      const updated = await Homey.api('GET', '/', {});
      if (busy) return;
      const selected = selector.value;
      const hadReadError = get('message').textContent === phrases.readFailed;
      if (!Array.isArray(updated)) setLanguage(updated.language);
      stoves = Array.isArray(updated) ? updated : updated.stoves;
      selector.replaceChildren(
        ...stoves.map(stove => new Option(stove.name, stove.id)),
      );
      if (stoves.some(stove => stove.id === selected))
        selector.value = selected;
      selector.hidden = stoves.length < 2;
      if (hadReadError)
        get('message').textContent = '';
      render();
    } catch {
      get('message').textContent = phrases.readFailed;
    } finally {
      loading = false;
    }
  }

  selector.onchange = render;
  get('fan').onchange = event => selectSetting('fan', event.target.value);
  standbySelect.onchange = () => {
    const stove = selectedStove();
    const value = standbySelect.value;
    if (busy || !stove?.standby?.enabled || !value) return;
    return sendAdjustment({id: stove.id, control: 'standby', value}, result => {
      stove.standby.current = result.value;
    });
  };
  get('target').onchange = event => selectSetting('target', event.target.value);
  get('controls').addEventListener('toggle', updateHeight);
  setLanguage('en');
  lastHeight = widgetHeight();
  Homey.ready({height: lastHeight});
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(updateHeight).observe(get('widget'));
  }

  refreshWeather();
  setInterval(refreshWeather, 60_000);
  refresh();
  setInterval(refresh, 5000);
}

function draw(parent, tag, attributes) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  parent.append(element);
  return element;
}

function paintWeather(svg, w) {
  const c = w.code,
    night = w.isDay === false,
    clear = c === 0,
    cloud = c >= 1 && c <= 3,
    fog = c === 45 || c === 48,
    snow = (c >= 71 && c <= 77) || c === 85 || c === 86,
    rain = (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;
  const defs = draw(svg, 'defs', {}),
    id = 'sky-' + ++weatherSceneId;
  const grad = draw(defs, 'linearGradient', {
    id,
    x1: '0%',
    y1: '0%',
    x2: '0%',
    y2: '100%',
  });
  draw(grad, 'stop', {
    offset: '0%',
    'stop-color': night ? '#172641' : clear ? '#477fa8' : '#53677e',
  });
  draw(grad, 'stop', {
    offset: '100%',
    'stop-color': night ? '#111a2b' : '#303e50',
  });
  draw(svg, 'rect', {
    width: 340,
    height: 172,
    rx: 10,
    fill: 'url(#' + id + ')',
  });
  if (clear || c === 1 || c === 2) {
    if (night) {
      draw(svg, 'path', {
        d: 'M266 9 A16 16 0 1 0 282 33 A15 15 0 0 1 266 9',
        fill: '#c6d9fc',
      });
      for (let i = 0; i < 16; i++)
        draw(svg, 'circle', {
          cx: (i * 83) % 340,
          cy: (i * 29) % 85,
          r: i % 3 === 0 ? 1.4 : 0.7,
          fill: '#dbe7ff',
          opacity: 0.65,
        });
    } else draw(svg, 'circle', {cx: 264, cy: 25, r: 14, fill: '#ffe2a1'});
  }
  if (cloud || fog || snow || rain) {
    const g = draw(svg, 'g', {
      class: 'weather-cloud',
      fill: '#b9c9dc',
      opacity: 0.22,
    });
    draw(g, 'path', {
      d: 'M-25 43Q-5 24 18 32Q31 4 58 22Q83 13 96 37Q123 35 135 57H-25Z M177 25Q193 7 211 18Q233 -6 261 18Q287 11 301 29Q330 21 355 44V53H177Z',
    });
  }
  if (fog) {
    // Repeat each drifting layer one viewBox width apart for a seamless loop.
    const blur = draw(defs, 'filter', {
      id: id + '-mist', x: '-10%', y: '-25%', width: '120%', height: '150%',
    });
    draw(blur, 'feGaussianBlur', {stdDeviation: '4 2.4'});
    const layers = [
      'M-16 21 Q22 17 42 9 T83 9 Q109 2 152 14 Q116 11 89 18 T-16 21Z ' +
      'M155 40 Q190 35 210 27 T252 27 Q272 19 317 32 Q283 29 254 38 T155 40Z ' +
      'M16 83 Q53 79 74 68 T116 69 Q135 61 176 74 Q150 71 116 80 T16 83Z',
      'M38 52 Q69 50 99 39 T143 40 Q164 34 196 47 Q154 44 131 53 T38 52Z ' +
      'M181 86 Q217 82 245 70 T287 70 Q314 61 355 76 Q327 72 292 82 T181 86Z ' +
      'M-12 121 Q16 116 49 103 T95 105 Q112 99 149 112 Q124 109 88 118 T-12 121Z',
      'M163 116 Q197 111 216 101 T265 101 Q282 97 322 107 Q294 104 258 115 T163 116Z ' +
      'M-24 150 Q13 147 44 136 T91 135 Q111 130 142 142 Q115 139 88 146 T-24 150Z ' +
      'M151 167 Q187 164 212 151 T266 151 Q285 145 325 159 Q290 155 262 164 T151 167Z',
    ];
    layers.forEach((d, index) => {
      const layer = draw(svg, 'g', {class: 'weather-fog fog-layer-' + index});
      for (const x of [-340, 0, 340, 680]) {
        draw(layer, 'path', {
          d,
          transform: 'translate(' + x + ' 0)',
          filter: 'url(#' + id + '-mist)',
          fill: '#e1ecf6',
          opacity: (night ? 0.3 : 0.24) - index * 0.035,
        });
      }
    });
  }
  if (snow || rain) {
    const g = draw(svg, 'g', {
      class: snow ? 'weather-snow' : 'weather-rain',
      opacity: 0.45,
    });
    for (let i = 0; i < 34; i++) {
      const x = (i * 79) % 340,
        y = ((i * 43) % 220) - 30;
      if (snow)
        draw(g, 'circle', {
          cx: x,
          cy: y,
          r: 1 + (i % 3) * 0.45,
          fill: '#dbeaff',
        });
      else
        draw(g, 'line', {
          x1: x,
          y1: y,
          x2: x - 5,
          y2: y + 16,
          stroke: '#b3d5fa',
          'stroke-width': 1.2,
        });
    }
  }
  draw(svg, 'rect', {
    width: 340,
    height: 172,
    rx: 10,
    fill: '#111827',
    opacity: 0.12,
  });
}

let weatherSceneId = 0;
