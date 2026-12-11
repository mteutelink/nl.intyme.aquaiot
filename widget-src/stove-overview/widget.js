function onHomeyReady(Homey) {
  const nl = (Homey.getLanguage?.() || navigator.language).startsWith('nl');
  const phrases = nl
    ? {
        title: 'Pelletkachel',
        room: 'Kamer',
        power: 'Vermogen',
        offline: 'Onbereikbaar',
        empty: 'Koppel een kachel in Homey.',
        failed: 'Instellen mislukt.',
        readFailed: 'Status ophalen mislukt.',
      }
    : {
        title: 'Pellet stove',
        room: 'Room',
        power: 'Power',
        offline: 'Unavailable',
        empty: 'Pair a stove in Homey.',
        failed: 'Power update failed.',
        readFailed: 'Could not load status.',
      };

  const get = id => document.getElementById(id);

  const selector = get('device');
  let stoves = [],
    busy = false,
    loading = false;
  get('name').textContent = phrases.title;
  get('roomLabel').textContent = phrases.room;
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
    get('outsideLabel').textContent = nl ? 'Buiten' : 'Outside';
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
    const status = stove?.status?.trim() ?? '';
    get('status').textContent = !stove
      ? phrases.empty
      : !stove.available
        ? phrases.offline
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
    const power = stove.power;
    const value = Number(
      Math.max(
        power.min,
        Math.min(power.max, power.current + direction * power.step),
      ).toFixed(8),
    );
    busy = true;
    get('message').textContent = '';
    render();
    try {
      const result = await Homey.api('POST', '/adjust', {id: stove.id, value});
      power.current = result.value;
    } catch {
      get('message').textContent = phrases.failed;
    } finally {
      busy = false;
      render();
    }
  }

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
