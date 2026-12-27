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
    const list = add(add(parent, 'details', '', 'panel'), 'ol');
    const caption = document.createElement('summary');
    caption.textContent = 'Recipe Steps';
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

  function render() {
    dock.replaceChildren();
    dock.hidden = !owner;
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
      return;
    }

    const current = add(dock, 'section', '', 'panel');
    add(current, 'p', `Step ${state.ix + 1} of ${state.steps.length}`, 'hint');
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
