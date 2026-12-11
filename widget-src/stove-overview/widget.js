function onHomeyReady(Homey) {
  const nl = (Homey.getLanguage?.() || navigator.language).startsWith('nl');
  const phrases = nl
    ? {
        title: 'Pelletkachel',
        online: 'Online',
        turnOn: 'Kachel aanzetten',
        turnOff: 'Kachel uitzetten',
        power: 'Vermogen',
        offline: 'Onbereikbaar',
        empty: 'Koppel een kachel in Homey.',
        failed: 'Instellen mislukt.',
        readFailed: 'Status ophalen mislukt.',
      }
    : {
        title: 'Pellet stove',
        online: 'Online',
        turnOn: 'Turn stove on',
        turnOff: 'Turn stove off',
        power: 'Power',
        offline: 'Unavailable',
        empty: 'Pair a stove in Homey.',
        failed: 'Could not apply change.',
        readFailed: 'Could not load status.',
      };

  const get = id => document.getElementById(id);

  const selector = get('device');
  let stoves = [],
    busy = false,
    loading = false;
  get('name').textContent = phrases.title;
  get('powerLabel').textContent = phrases.power;
  get('up').setAttribute(
    'aria-label',
    nl ? 'Vermogen verhogen' : 'Increase power',
  );
  get('down').setAttribute(
    'aria-label',
    nl ? 'Vermogen verlagen' : 'Decrease power',
  );
  selector.setAttribute('aria-label', phrases.title);

  const selectedStove = () =>
    stoves.find(stove => stove.id === selector.value) || stoves[0];

  const format = value => Number(value).toLocaleString(nl ? 'nl' : 'en');

  const temp = value => (Number.isFinite(value) ? format(value) + ' °C' : '—');

  function renderWeather(weather) {
    const hour = new Date().getHours();
    const card = get('card');
    card.dataset.day = String(weather?.day ?? (hour >= 7 && hour < 19));
    const code = weather?.code ?? 0;
    card.dataset.weather =
      code === 0
        ? 'clear'
        : [45, 48].includes(code)
          ? 'fog'
          : [71, 73, 75, 77, 85, 86].includes(code)
            ? 'snow'
            : code >= 51
              ? 'rain'
              : 'cloud';
    get('weather').hidden = !weather;
    get('weatherSource').hidden = !weather;
    get('outside').textContent = temp(weather?.temperature);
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
    const toggle = get('toggle');
    toggle.disabled = busy || !stove?.available || typeof stove?.on !== 'boolean';
    toggle.setAttribute('aria-pressed', String(stove?.on === true));
    toggle.setAttribute('aria-label', stove?.on ? phrases.turnOff : phrases.turnOn);
    const status = stove?.status?.trim() ?? '';
    get('status').textContent = !stove
      ? phrases.empty
      : !stove.available
        ? ''
        : /^(aan|uit|on|off|branden|burning|working|work)$/i.test(status)
          ? ''
          : status;
    const room = stove?.room;
    get('room').textContent = temp(room);
    const arc = get('arc');
    const hasReading = Number.isFinite(room);
    arc.classList.toggle('has-reading', hasReading);
    const fraction = hasReading ? Math.max(0, Math.min(1, room / 40)) : 0;
    const angle = fraction * Math.PI;
    arc.style.setProperty('--sweep', fraction * 180 + 'deg');
    arc.style.setProperty('--marker-x', 50 - 48 * Math.cos(angle) + '%');
    arc.style.setProperty('--marker-y', 100 - 96 * Math.sin(angle) + '%');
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

  get('toggle').onclick = () => {
    const stove = selectedStove();
    if (busy || !stove?.available || typeof stove?.on !== 'boolean') return;
    return sendAdjustment({id: stove.id, on: !stove.on}, result => {
      stove.on = result.on;
    });
  };

  get('up').onclick = () => adjust(1);
  get('down').onclick = () => adjust(-1);

  async function refresh() {
    if (busy || loading || document.hidden) return;
    loading = true;
    try {
      const updated = await Homey.api('GET', '/', {});
      if (busy) return;
      const selected = selector.value;
      stoves = updated;
      selector.replaceChildren(
        ...stoves.map(stove => new Option(stove.name, stove.id)),
      );
      if (stoves.some(stove => stove.id === selected))
        selector.value = selected;
      selector.hidden = stoves.length < 2;
      if (get('message').textContent === phrases.readFailed)
        get('message').textContent = '';
      render();
    } catch {
      get('message').textContent = phrases.readFailed;
    } finally {
      loading = false;
    }
  }

  selector.onchange = render;
  Homey.ready();
  renderWeather(null);
  refreshWeather();
  setInterval(refreshWeather, 60_000);
  refresh();
  setInterval(refresh, 5000);
}
