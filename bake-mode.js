window.BakeMode = (() => {
  const PUBLIC_KEY = (window.BREADLAB_VAPID_PUBLIC_KEY || '').trim();
  const AUTO_METHOD = 'See the recipe steps.';
  const MAX_MINUTES = 10080; // Seven days
  const contexts = new Map();
  const dock = document.createElement('section');
  dock.className = 'editor';
  dock.hidden = true;
  document.getElementById('recipes').before(dock);

  let editor, editorRows = [], registration, registrationError = '';
  let state = null, owner = null, minimized = false, working = false;
  let message = '', clock = null, lastTest = null;

  const presets = [
    ['preferment', 'Preferment', 'Preferment rest'],
    ['autolyze', 'Autolyze', 'Autolyze'],
    ['folds', 'Stretch Fold', 'Stretch & fold'],
    ['bulk', 'Bulk', 'Bulk Fermentation'],
    ['finalShape', 'Final Shape', 'Final Shape'],
    ['bake', 'Bake', 'Bake']
  ];
  const types = {
    step: 'Recipe step',
    ...Object.fromEntries(presets.map(([type, , title]) => [type, title]))
  };
  const savedSteps = revision => {
    const value = revision?.ingredients?.[0]?.breadlab_steps;
    return value?.version === 1 && Array.isArray(value.steps) ? value.steps : [];
  };
  const durationText = minutes => {
    const h = Math.floor(minutes / 60), m = minutes % 60;
    return [h ? `${h} hr` : '', m ? `${m} min` : ''].filter(Boolean).join(' ') || 'No timer';
  };

  function minuteField(parent, initial, caption) {
    const box = add(parent, 'div');
    const fields = add(box, 'div', '', 'grid');
    const hours = numeric(add(fields, 'label', `${caption} hours`),
      Math.floor(initial / 60), 0, '1', false);
    const minutes = numeric(add(fields, 'label', `${caption} minutes`),
      initial % 60, 0, '1', false);
    hours.max = '168';
    minutes.max = '59';
    const choices = add(box, 'div', '', 'actions');
    for (const n of [15, 30, 60, 180]) {
      button(choices, durationText(n), () => {
        hours.value = Math.floor(n / 60);
        minutes.value = n % 60;
      });
    }
    return () => {
      const h = hours.value === '' ? 0 : hours.valueAsNumber;
      const m = minutes.value === '' ? 0 : minutes.valueAsNumber;
      const total = h * 60 + m;
      if (hours.validity.badInput || minutes.validity.badInput ||
          !Number.isInteger(h) || h < 0 || !Number.isInteger(m) ||
          m < 0 || m > 59 || total < 1 || total > MAX_MINUTES) {
        throw new Error('Enter a duration from 1 minute to 7 days (minutes: 0–59).');
      }
      return total;
    };
  }

  function mountSteps(template) {
    if (!editor) {
      editor = document.createElement('section');
      editor.className = 'panel';
      $('method').closest('label').before(editor);
      $('method').closest('label').firstChild.textContent = 'Method notes (optional if you add steps) ';
    }
    $('method').required = false;
    if ($('method').value === AUTO_METHOD) $('method').value = '';
    editor.replaceChildren();
    editorRows = [];
    add(editor, 'h3', 'Recipe Steps');
    add(editor, 'p',
      'Add steps in baking order. Set the timer here once; you can adjust it during a bake.', 'hint');
    const toolbar = add(editor, 'div', '', 'actions');
    const list = add(editor, 'div');
    for (const [type, label] of presets) {
      button(toolbar, label, () => insert({ type }, true));
    }

    function reorder() {
      editorRows.forEach((row, i) => {
        row.heading.textContent = `${i + 1}. ${types[row.type]}`;
        row.up.disabled = i === 0;
        row.down.disabled = i === editorRows.length - 1;
        list.append(row.box);
      });
    }
    function insert(step, focus = false) {
      const type = Object.hasOwn(types, step.type) ? step.type : 'step';
      const box = add(list, 'div', '', 'divider');
      const bar = add(box, 'div', '', 'actions');
      const heading = add(bar, 'strong');
      const row = { type, box, heading };
      function move(delta) {
        const i = editorRows.indexOf(row);
        const target = i + delta;
        if (target < 0 || target >= editorRows.length) return;
        [editorRows[i], editorRows[target]] = [editorRows[target], editorRows[i]];
        reorder();
        (delta < 0 ? row.up : row.down).focus();
      }
      row.up = button(bar, 'Move up', () => move(-1));
      row.down = button(bar, 'Move down', () => move(1));
      trash(bar, 'Remove this recipe step', () => {
        editorRows = editorRows.filter(x => x !== row);
        box.remove();
        reorder();
        toolbar.querySelector('button').focus();
      }, false);

      row.title = add(add(box, 'label', 'Step title'), 'input');
      row.title.maxLength = 100;
      row.title.required = true;
      row.title.value = step.title ?? (type === 'step' ? '' : types[type]);
      row.notes = add(add(box, 'label', 'Instructions (optional)'), 'textarea');
      row.notes.rows = 2;
      row.notes.maxLength = 4000;
      row.notes.value = step.notes || '';

      const timer = add(box, 'div');
      const startingMinutes = step.minutes ?? (type === 'preferment' ? 180 : type === 'folds' ? 30 : 0);
      timer.hidden = !startingMinutes && type !== 'folds';
      if (type === 'folds') {
        row.rounds = numeric(add(timer, 'label', 'Number of folds'), step.rounds ?? 3, 1, '1', false);
        row.rounds.max = '30';
        add(timer, 'p', 'Start the first rest when ready. Each later rest starts when you mark the previous fold done.', 'hint');
      } else {
        const toggle = button(box, timer.hidden ? 'Add timer' : 'Remove timer', () => {
          timer.hidden = !timer.hidden;
          toggle.textContent = timer.hidden ? 'Add timer' : 'Remove timer';
          if (!timer.hidden) timer.querySelector('input').focus();
        });
        box.insertBefore(toggle, timer);
      }
      row.minutes = minuteField(timer, startingMinutes, type === 'folds' ? 'Between folds:' : 'Timer:');
      row.timer = timer;
      editorRows.push(row);
      reorder();
      if (focus) (timer.hidden ? row.title : timer.querySelector('input')).focus();
    }
    for (const step of savedSteps(template)) insert(step);
  }

  function readSteps() {
    return editorRows.map((row, i) => {
      try {
        const title = row.title.value.trim();
        if (!title) throw new Error('Enter a step title.');
        const minutes = row.timer.hidden ? 0 : row.minutes();
        const result = { type: row.type, title, notes: row.notes.value.trim(), minutes };
        if (row.type === 'folds') {
          const rounds = row.rounds.valueAsNumber;
          if (!Number.isInteger(rounds) || rounds < 1 || rounds > 30) {
            throw new Error('Enter 1–30 folds.');
          }
          result.rounds = rounds;
        }
        return result;
      } catch (error) {
        throw new Error(`Step ${i + 1}: ${error.message}`);
      }
    });
  }

  function showSteps(parent, revision) {
    const steps = savedSteps(revision);
    if (!steps.length) return;
    add(parent, 'h4', 'Instructions');
    const list = add(add(parent, 'details', '', 'panel'), 'ol');
    const caption = document.createElement('summary');
    caption.textContent = 'Steps';
    list.before(caption);
    for (const step of steps) {
      const item = add(list, 'li');
      const timing = step.type === 'folds'
        ? ` — ${step.rounds} folds, ${durationText(step.minutes)} apart`
        : step.minutes ? ` — ${durationText(step.minutes)}` : '';
      add(item, 'strong', `${step.title}${timing}`);
      if (step.notes) add(item, 'div', step.notes, 'text');
    }
  }

  function storageKey() { return `breadlab.bake.v1.${owner}`; }

  function store(next) {
    if (next) localStorage.setItem(storageKey(), JSON.stringify(next));
    else localStorage.removeItem(storageKey());
    state = next;
  }

  async function preparePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) ||
        !('Notification' in window)) {
      registrationError = 'On iPhone, open Bread Lab from its Home Screen icon to enable notifications.';
    } else {
      try {
        const existing = await navigator.serviceWorker.getRegistration(location.href);
        if (!existing) await navigator.serviceWorker.register('./bake-push.js');
        registration = await navigator.serviceWorker.ready;
      } catch {
        registrationError = 'Could not start the notification service worker.';
      }
    }
    if (!working) render();
  }

  function sync() {
    const next = session?.user.id ?? null;
    if (next !== owner) {
      owner = next;
      state = null;
      minimized = false;
      message = '';
      lastTest = null;
      if (owner) {
        try { state = JSON.parse(localStorage.getItem(storageKey()) || 'null'); }
        catch { message = 'Could not read the saved bake on this device.'; }
      } else {
        contexts.clear();
      }
    }
    render();
    if (owner && !registration && !registrationError) void preparePush();
  }

  function keyBytes() {
    if (!/^[A-Za-z0-9_-]{87}$/.test(PUBLIC_KEY)) {
      throw new Error('Set the public VAPID key in bake-mode.js first.');
    }
    const base = PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(base + '='.repeat((4 - base.length % 4) % 4)),
      ch => ch.charCodeAt(0));
  }

  function enable() {
    if (!registration) throw new Error(registrationError || 'Notifications are still loading.');
    // Call subscribe directly from the tap, before any asynchronous work.
    return registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes()
    });
  }

  async function subscription() {
    if (!registration || Notification.permission !== 'granted') {
      throw new Error('Tap Enable notifications on this device first.');
    }
    const sub = await registration.pushManager.getSubscription();
    if (!sub) throw new Error('Tap Enable notifications to register this device.');
    return sub.toJSON();
  }

  async function queue(id, seconds, label, sub) {
    return check(await db.rpc('breadlab_bake_alert_start', {
      p_id: id, p_seconds: seconds,
      p_label: Array.from(label).slice(0, 120).join(''),
      p_subscription: sub
    }));
  }
  async function delivery(id) {
    return check(await db.rpc('breadlab_bake_alert_status', { p_id: id }));
  }
  async function stopTimer() {
    if (!state?.timer) return;
    check(await db.rpc('breadlab_bake_alert_stop', { p_id: state.timer.id }));
    store({ ...state, timer: null });
  }

  function alertLabel(step) {
    if (step.type === 'folds') return `Time for fold ${state.round} of ${step.rounds}`;
    if (step.type === 'preferment') return 'Check your preferment';
    return `Timer finished: ${step.title}`;
  }

  async function startTimer(minutes, step) {
    const sub = await subscription();
    const id = crypto.randomUUID();
    // Save the ID first so this bake can recover if the app closes during the request.
    store({ ...state, override: minutes, timer: { id, due: null } });
    let due;
    try {
      due = await queue(id, minutes * 60, alertLabel(step), sub);
    } catch (error) {
      const existing = await delivery(id); // If this also fails, keep the ID for recovery.
      if (!existing) {
        store({ ...state, timer: null });
        throw error;
      }
      due = existing.due_at;
    }
    store({ ...state, timer: { id, due: Date.parse(due) } });
    message = 'Timer started. You can lock your phone.';
  }

  async function advance(step, nextMinutes) {
    await stopTimer();
    if (step.type === 'folds' && state.round < step.rounds) {
      store({ ...state, round: state.round + 1, override: nextMinutes });
      await startTimer(nextMinutes, step);
    } else {
      store({ ...state, ix: state.ix + 1, round: 1, override: null });
    }
  }

  function launch(recipe, revision, batch) {
    if (working || busy || draft || !session) return;
    if (!state) {
      const configured = savedSteps(revision);
      const steps = configured.length ? configured : [{
        type: 'step', title: 'Follow the recipe method', notes: '', minutes: 0
      }];
      try {
        store({
          recipe: { id: recipe.id, name: recipe.name },
          revision: { id: revision.id, version: revision.version },
          recipeDDT: recipeDetails(revision.ingredients).ddt ?? null,
          method: revision.method, batch, steps, ix: 0, round: 1,
          timer: null, override: null
        });
        message = '';
      } catch {
        message = 'Could not save a bake on this device. Check browser storage settings.';
      }
    } else if (state.revision.id !== revision.id) {
      message = 'You already have a bake in progress on this device.';
    }
    minimized = false;
    render();
    dock.scrollIntoView({ block: 'start' });
  }

  function attach(recipe, revision, list) {
    contexts.set(String(revision.id), { recipe, revision, list });
  }

  function tick() {
    if (!clock?.isConnected || !state?.timer?.due) return;
    const seconds = Math.max(0, Math.ceil((state.timer.due - Date.now()) / 1000));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor(seconds / 60) % 60;
    const s = seconds % 60;
    clock.textContent = seconds
      ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} remaining`
      : 'Time is up. Check this step when you’re ready.';
  }

  function browseSteps(parent, steps, activeIndex) {
    const area = add(parent, 'section', '', 'bake-instructions');
    area.setAttribute('aria-label', 'Instructions');
    add(area, 'h3', 'Instructions');

    if (!steps.length) {
      add(area, 'p', 'No steps for this recipe.', 'hint');
      return null;
    }

    const hasCurrent = Boolean(steps[activeIndex]);
    let viewed = hasCurrent ? activeIndex : steps.length - 1;
    const nav = add(area, 'div', '', 'actions');
    const previous = button(nav, 'Previous', () => show(viewed - 1));
    const next = button(nav, 'Next', () => show(viewed + 1));
    const label = add(area, 'p', '', 'hint');
    label.setAttribute('role', 'status');

    const current = hasCurrent
      ? add(area, 'section', '', 'panel bake-step-current')
      : null;
    if (current) current.setAttribute('aria-current', 'step');
    const preview = add(area, 'section', '', 'panel bake-step-preview');

    function show(index) {
      if (index < 0 || index >= steps.length) return;
      viewed = index;
      const step = steps[viewed];
      const isCurrent = hasCurrent && viewed === activeIndex;
      const kind = isCurrent ? 'Current step' : 'Preview';

      label.textContent = `Step ${viewed + 1} of ${steps.length} - ${kind}`;
      previous.disabled = viewed === 0;
      next.disabled = viewed === steps.length - 1;
      if (current) current.hidden = !isCurrent;
      preview.hidden = isCurrent;
      if (isCurrent) return;

      preview.replaceChildren();
      add(preview, 'h4', step.title);
      if (step.notes) add(preview, 'p', step.notes, 'text');
      if (step.type === 'folds') {
        add(preview, 'p', `${step.rounds} folds, ${durationText(step.minutes)} apart`, 'hint');
      } else if (step.minutes) {
        add(preview, 'p', `Timer: ${durationText(step.minutes)}`, 'hint');
      }
    }

    let start = null;
    area.addEventListener('pointerdown', event => {
      if (!event.isPrimary || !['touch', 'pen'].includes(event.pointerType)) return;
      start = null;
      if (event.target.closest('button, input, select, textarea, summary, label, a')) return;
      start = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });

    area.addEventListener('pointercancel', event => {
      if (start?.id === event.pointerId) start = null;
    });

    area.addEventListener('pointerup', event => {
      if (!start || start.id !== event.pointerId) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      start = null;
      if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        show(viewed + (dx < 0 ? 1 : -1));
      }
    });

    show(viewed);
    return current;
  }

  function mountTemperature(parent) {
    const key = `breadlab.ddt.v1.${owner}`;
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch {}
    const prior = state.doughTemperature || {};
    let calculated = prior.calculated === true;
    const presets = { hand: 7, orbital: 23, spiral: 20 };
    const mixers = { hand: 'Hand', orbital: 'Orbital', spiral: 'Spiral' };
    const selected = Object.hasOwn(presets, prior.mixer) ? prior.mixer : 'spiral';
    const original = contexts.get(String(state.revision.id))?.revision?.ingredients;
    const ddt = state.recipeDDT ?? recipeDetails(original).ddt;

    const groups = { flour: [], water: [], preferment: [] };
    state.batch.ingredients.forEach((item, index) => {
      const group = categoryOf(item);
      const weight = Number(item.grams);
      if (Object.hasOwn(groups, group) && Number.isFinite(weight) && weight > 0) {
        groups[group].push({ id: String(index), name: item.name, weight });
      }
    });
    const waterWeight = groups.water.reduce((sum, item) => sum + item.weight, 0);
    const count = groups.preferment.length ? 4 : 3;

    const panel = add(parent, 'details', '', 'panel');
    add(panel, 'summary', 'Dough Temperature / Water Calculator');
    panel.open = prior.open ?? true;

    function inputAt(container, value, label, placeholder = '') {
      const input = numeric(container, value ?? '', -40, 'any', false);
      input.max = '212';
      input.setAttribute('aria-label', `${label}, degrees Fahrenheit`);
      input.placeholder = placeholder;
      return input;
    }
    function field(container, label, value, placeholder) {
      return inputAt(add(container, 'label', `${label} (\u00b0F)`), value, label, placeholder);
    }

    const grid = add(panel, 'div', '', 'grid');
    add(grid, 'p', `Target dough temperature: ${fahrenheit(ddt)}`);
    const ambient = field(grid, 'Ambient temperature', prefs.ambient);
    const mixer = select(add(grid, 'label', 'Mixer type'), mixers, selected);
    const factor = add(panel, 'p', '', 'hint');
    const actions = add(panel, 'div', '', 'actions');
    button(actions, 'Calculate Water Temperature', () => {
      calculated = true;
      calculate();
      save();
    });
    const output = add(panel, 'p', '', 'water-equation');
    output.setAttribute('role', 'status');
    const note = add(panel, 'p', '', 'hint');
    const explanation = add(panel, 'p', '', 'hint');

    const details = add(panel, 'details');
    add(details, 'summary', 'Flour and water temperatures');
    details.open = prior.ingredientsOpen ?? true;
    add(details, 'p', 'Blank flour temperatures use ambient. Actual water temperature is optional.', 'hint');

    const table = add(details, 'table', '', 'weights');
    table.setAttribute('aria-label', 'Mixing ingredient temperatures');
    const head = add(add(table, 'thead'), 'tr');
    for (const label of ['Ingredient', 'Weight', 'Temp. (\u00b0F)']) {
      add(head, 'th', label).scope = 'col';
    }
    const body = add(table, 'tbody');
    function cell(name, weight) {
      const tr = add(body, 'tr');
      add(tr, 'th', name).scope = 'row';
      add(tr, 'td', grams(weight));
      return add(tr, 'td');
    }
    const flourRows = groups.flour.map(item => ({
      ...item,
      input: inputAt(cell(item.name, item.weight), prior.values?.[item.id],
        `${item.name}, ${grams(item.weight)}`, 'Ambient')
    }));

    function savedWater() {
      if (Object.hasOwn(prior, 'actualWater')) return prior.actualWater;
      if (!waterWeight) return null;
      let total = 0;
      for (const item of groups.water) {
        const temperature = prior.values?.[item.id];
        if (!Number.isFinite(temperature)) return null;
        total += temperature * item.weight;
      }
      return total / waterWeight;
    }
    const waterCell = cell('All mixing water', waterWeight);
    const water = waterWeight
      ? inputAt(waterCell, savedWater(), 'Actual combined mixing-water temperature', 'Optional')
      : null;
    if (!water) waterCell.textContent = 'No mixing water';

    let prefRows = [];
    if (groups.preferment.length) {
      const box = add(details, 'section', '', 'panel');
      add(box, 'h4', 'Finished preferment');
      add(box, 'p', 'Measure the finished preferment, not its individual ingredients. Blank uses ambient.', 'hint');
      prefRows = groups.preferment.map(item => ({
        ...item,
        input: field(box, `${item.name} (${grams(item.weight)})`, prior.values?.[item.id], 'Ambient')
      }));
    }

    const check = add(panel, 'details');
    add(check, 'summary', 'Check measured dough temperature (optional)');
    check.open = prior.checkOpen ?? false;
    const actual = field(check, 'Measured dough temperature after mixing', prior.actual);
    const calibration = add(panel, 'p', '', 'hint');
    const saveStatus = add(panel, 'p', '', 'hint');

    const blank = input => input.value === '' && !input.validity.badInput;
    const display = n => String(Number(n.toFixed(3)));
    function weighted(rows, room) {
      let sum = 0, weight = 0;
      for (const row of rows) {
        const temp = blank(row.input) ? room : readTemperature(row.input);
        if (temp === null) return null;
        sum += row.weight * temp;
        weight += row.weight;
      }
      return weight ? sum / weight : null;
    }
    function clearResult() {
      note.textContent = '';
      explanation.textContent = '';
      calibration.textContent = '';
    }
    function calculate() {
      clearResult();
      const room = readTemperature(ambient);
      if (!Number.isFinite(ddt)) {
        output.textContent = 'Set a desired dough temperature in the recipe revision, then start a bake from that revision.';
        return;
      }
      if (room === null) {
        output.textContent = 'Enter a valid ambient temperature.';
        return;
      }
      if (!flourRows.length || !waterWeight) {
        output.textContent = 'This calculation needs final-dough flour and mixing water.';
        return;
      }
      const flour = weighted(flourRows, room);
      const pref = prefRows.length ? weighted(prefRows, room) : 0;
      if (flour === null || pref === null) {
        output.textContent = 'Correct the flour or preferment temperature, or leave it blank to use ambient.';
        return;
      }

      const friction = presets[mixer.value];
      const known = room + flour + pref;
      const required = count * ddt - (known + friction);
      const terms = prefRows.length ? [room, flour, pref, friction] : [room, flour, friction];
      output.textContent = `Water Temp = (${count} \u00d7 ${display(ddt)}) \u2212 (${terms.map(display).join(' + ')}) = ${fahrenheit(required)}`;
      const termLabels = prefRows.length
        ? 'ambient + weighted flour + finished preferment + mixer friction'
        : 'ambient + weighted flour + mixer friction';
      explanation.textContent = `In order: (${count} \u00d7 target dough temperature) \u2212 (${termLabels}).`;
      note.textContent = required < 32 || required > 212
        ? 'Result is outside the liquid-water range. Check the inputs.'
        : `Use this temperature for all ${grams(waterWeight)} of mixing water.`;

      if (!water || blank(water)) return;
      const measuredWater = readTemperature(water);
      if (measuredWater === null) {
        calibration.textContent = 'Enter a valid actual water temperature or leave it blank.';
        return;
      }
      calibration.textContent =
        `Estimated dough temperature with your actual water: ${fahrenheit((known + friction + measuredWater) / count)}.`;
      const measuredDough = readTemperature(actual);
      if (measuredDough !== null) {
        calibration.textContent +=
          ` Estimated mixer friction for this bake: ${fahrenheit(count * measuredDough - known - measuredWater)}.`;
      }
    }

    function save() {
      if (!panel.isConnected || !state) return;
      try {
        store({ ...state, doughTemperature: {
          open: panel.open, ingredientsOpen: details.open, checkOpen: check.open,
          mixer: mixer.value, calculated, actual: readTemperature(actual),
          actualWater: water ? readTemperature(water) : null,
          values: Object.fromEntries([...flourRows, ...prefRows]
            .map(row => [row.id, readTemperature(row.input)]))
        } });
        localStorage.setItem(key, JSON.stringify({ ...prefs, ambient: readTemperature(ambient) }));
        saveStatus.textContent = '';
      } catch {
        saveStatus.textContent = 'Temperature settings could not be saved on this device.';
      }
    }
    function refreshFactor() {
      factor.textContent = `Mixer friction: ${fahrenheit(presets[mixer.value])} (${mixers[mixer.value]} preset).`;
    }
    function update() {
      if (calculated) calculate();
      else output.textContent = 'Tap Calculate Water Temperature.';
      save();
    }
    panel.addEventListener('input', event => { if (event.target !== mixer) update(); });
    mixer.addEventListener('change', () => { refreshFactor(); update(); });
    for (const box of [panel, details, check]) box.addEventListener('toggle', save);
    refreshFactor();
    if (calculated) calculate();
    else output.textContent = 'Tap Calculate Water Temperature.';
  }

  function render() {
    dock.replaceChildren();
    dock.hidden = !owner;
    document.body.classList.toggle('bake-focused', Boolean(owner && state && !minimized));
    clock = null;
    if (!owner) return;

    const bar = add(dock, 'div', '', 'actions');
    add(bar, 'strong', 'Bake Mode');
    const statusLine = add(dock, 'p', message, 'hint');
    statusLine.setAttribute('role', 'status');

    async function action(task) {
      if (working || busy || !session) return;
      working = true;
      message = '';
      const buttons = [...dock.querySelectorAll('button')].filter(node => !node.disabled);
      for (const node of buttons) node.disabled = true;
      try { await task(); }
      catch (error) { message = error?.message || 'Could not complete that action.'; }
      finally { working = false; render(); }
    }
    function taskButton(parent, title, task) {
      return button(parent, title, () => void action(task));
    }
    async function report(id, isBake) {
      const row = await delivery(id);
      if (!row) {
        if (isBake) store({ ...state, timer: null });
        message = 'No reminder is queued under this timer ID.';
        return;
      }
      if (isBake && !state.timer.due) {
        store({ ...state, timer: { id, due: Date.parse(row.due_at) } });
      }
      message = ({
        pending: 'Reminder queued.',
        sending: 'Supabase is sending the reminder.',
        sent: 'The push service accepted it. Check this device’s notifications.',
        failed: `Push was not accepted${row.http_status ? ` (HTTP ${row.http_status})` : ''}. Check notification setup and try again.`,
        canceled: 'The reminder was canceled.',
        expired: 'The reminder expired without a confirmed send.'
      })[row.state] || 'Reminder status unavailable.';
    }

    if (state) {
      button(bar, minimized ? 'Resume Bake' : 'Minimize', () => {
        minimized = !minimized;
        render();
      });
      if (minimized) {
        add(dock, 'p', state.recipe.name, 'hint');
        return;
      }
    } else {
      add(dock, 'p', 'Choose a recipe, scale it, then tap Start Bake Mode.', 'hint');
    }

    const notify = add(dock, 'details', '', 'panel');
    add(notify, 'summary', 'Lock Screen notification setup');
    add(notify, 'p', registrationError ||
      'Enable notifications on the device you bake with. Send a test, then lock the device.', 'hint');
    taskButton(notify, 'Enable notifications', () => {
      const request = enable();
      return request.then(() => { message = 'Notifications enabled on this device.'; });
    });
    taskButton(notify, 'Send test notification', async () => {
      const sub = await subscription();
      const id = crypto.randomUUID();
      const due = await queue(id, 5, 'Lock Screen notifications are working.', sub);
      lastTest = id;
      message = `Test queued for ${new Date(due).toLocaleTimeString()}. Lock your phone now.`;
    });
    if (lastTest) taskButton(notify, 'Check test delivery', () => report(lastTest, false));
    if (!state) return;

    add(dock, 'h2', `${state.recipe.name} — V${state.revision.version}`);
    const weights = add(dock, 'details', '', 'panel');
    add(weights, 'summary', 'Scaled weights and loaf yield');
    summary(weights, state.batch.ingredients, state.batch.loaves, 'Bake Summary',
      state.batch.grams_per_loaf);
    showBuilds(weights, state.batch.ingredients);
    add(weights, 'h4', 'Final Dough');
    showGroups(weights, state.batch.ingredients);

    if (state.method && state.method !== AUTO_METHOD) {
      const notes = add(dock, 'details', '', 'panel');
      add(notes, 'summary', 'Recipe method / notes');
      add(notes, 'p', state.method, 'text');
      notes.open = state.steps.length === 1 && state.steps[0].title === 'Follow the recipe method';
    }
    const step = state.steps[state.ix];
    const current = browseSteps(dock, state.steps, state.ix);
    if (!step) {
      add(dock, 'h3', 'Bake finished');
      button(dock, 'Log This Batch', event => {
        if (busy || draft || working) {
          message = 'Close the other editor before opening the Bake Journal.';
          statusLine.textContent = message;
          return;
        }
        const ctx = contexts.get(String(state.revision.id));
        if (!ctx?.list.isConnected) {
          message = 'Reload Library, then return here to log this batch.';
          statusLine.textContent = message;
          return;
        }
        openBake(event.currentTarget, ctx.recipe, ctx.revision, ctx.list, state.batch);
      });
      taskButton(dock, 'Close finished bake', async () => store(null));
      mountTemperature(dock);
      return;
    }

    add(current, 'h3', step.title);
    if (step.notes) add(current, 'p', step.notes, 'text');
    if (step.type === 'folds') add(current, 'strong', `Fold ${state.round} of ${step.rounds}`);

    const defaultMinutes = state.override ?? step.minutes ?? 0;
    let readNext = () => defaultMinutes;
    if (state.timer) {
      clock = add(current, 'p', 'Timer start not yet confirmed.');
      tick();
      taskButton(current, 'Check reminder delivery', () => report(state.timer.id, true));
      taskButton(current, 'Cancel timer', async () => {
        await stopTimer();
        message = 'Timer canceled. The recipe step has not changed.';
      });
    } else {
      const tune = add(current, 'details', '', 'panel');
      add(tune, 'summary', defaultMinutes
        ? `Timer: ${durationText(defaultMinutes)} — adjust for this bake`
        : 'Add a timer for this bake');
      readNext = minuteField(tune, defaultMinutes, 'This bake:');
      taskButton(current, defaultMinutes ? 'Start timer' : 'Start optional timer',
        () => startTimer(readNext(), step));
    }

    const nextIsFold = step.type === 'folds' && state.round < step.rounds;
    taskButton(current, step.type === 'folds' ? 'Fold done' : 'Step done', async () => {
      if (state.timer?.due > Date.now() &&
          !confirm('This timer is still running. Complete the step anyway?')) return;
      if (step.type === 'folds' && !state.timer &&
          !confirm('No rest timer is running. Mark this fold done anyway?')) return;
      await advance(step, nextIsFold ? readNext() : 0);
    });
    taskButton(dock, 'End bake', async () => {
      if (!confirm('End this bake and cancel its remaining reminder? The recipe is unchanged.')) return;
      await stopTimer();
      store(null);
      message = 'Bake ended without adding a journal entry.';
    });
    mountTemperature(dock);
  }

  function logged(batch) {
    if (state && state.ix >= state.steps.length && batch === state.batch) {
      try { store(null); }
      catch { state = null; }
      message = 'Bake saved to the journal.';
      render();
    }
  }

  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', tick);
  return { sync, mountSteps, readSteps, showSteps, attach, launch, logged, AUTO_METHOD };
})();
