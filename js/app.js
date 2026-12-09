/*
 * app.js — game loop, UI rendering, analytics and experiments for the RPS battle.
 */
(function () {
  'use strict';
  const { MOVES, NAME, EMOJI, beats, outcome, AGENTS, PREDICTORS, createAgent } = window.RPS;
  const { BOTS, runExperiment } = window.RPSSim;

  const $ = (s) => document.querySelector(s);
  const pct = (x) => (x * 100).toFixed(1) + '%';
  const HARD_AGENT = 'ensemble';
  const LIVE_GESTURE_DELAY_MS = 300;
  const MOVE_WINDOW_MS = 1000;
  const BETWEEN_ROUNDS_MS = 1800;

  const state = {
    agentId: 'ensemble',
    target: 10,
    agent: null,
    history: [],      // { n, h, a, r, strategy, predicted, confidence }
    score: { h: 0, a: 0, d: 0 },
    lastDecision: null,
    over: false,
    busy: false,
    input: 'buttons', // 'buttons' | 'camera'
    difficulty: 'easy',
    roundToken: 0,     // invalidates pending countdowns on a reset or input change
    timedRound: null,  // locked AI decision, deadline and timeout during the Shoot window
    timedPlaying: false,
    autoTimer: null,
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------------------------------------------------------------- Setup
  function init() {
    const sel = $('#agent-select');
    for (const [id, a] of Object.entries(AGENTS)) {
      const o = document.createElement('option');
      o.value = id; o.textContent = a.name;
      if (id === state.agentId) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => { state.agentId = sel.value; newMatch(); });
    $('#mode-select').addEventListener('change', (e) => {
      const custom = e.target.value === 'custom';
      $('#target-label').hidden = !custom;
      if (custom) { setCustomTarget(); $('#target-input').focus(); } else { state.target = +e.target.value; newMatch(); }
    });
    // Fires on Enter, the spinner arrows, or leaving the box, so a half-typed number doesn't restart the match.
    $('#target-input').addEventListener('change', setCustomTarget);
    $('#new-match').addEventListener('click', newMatch);
    document.querySelectorAll('.move').forEach((b) => b.addEventListener('click', () => playButton(b.dataset.move)));
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
    $('#export-csv').addEventListener('click', exportRounds);
    $('#exp-run').addEventListener('click', runExperiments);
    $('#exp-export').addEventListener('click', exportExperiment);
    document.querySelectorAll('.seg').forEach((b) => b.addEventListener('click', () => setInput(b.dataset.input)));
    document.querySelectorAll('.diff').forEach((b) => b.addEventListener('click', () => setDifficulty(b.dataset.diff)));
    $('#timed-go').addEventListener('click', toggleTimedMatch);
    $('#timed-bar').style.animationDuration = `${MOVE_WINDOW_MS}ms`;
    $('#live-go').addEventListener('click', liveRound);
    $('#live-auto').addEventListener('change', (e) => { if (!e.target.checked) clearTimeout(state.autoTimer); });
    window.RPSVision.onFrame((c) => {
      $('#cam-seen').textContent = c.move ? `${EMOJI[c.move]} ${NAME[c.move]} (${pct(c.score)})` : 'no hand';
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.timedPlaying) pauseTimedMatch();
    });

    document.addEventListener('keydown', (e) => {
      if (e.target.matches('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const onPlay = $('#tab-play').classList.contains('active');
      const map = { r: 'R', p: 'P', s: 'S', 1: 'R', 2: 'P', 3: 'S' };
      if (map[k] && onPlay && state.input === 'buttons' && !(isTimedHard() && e.repeat)) playButton(map[k]);
      if (k === ' ' && onPlay && (state.input === 'camera' || isTimedHard())) {
        e.preventDefault();
        if (state.input === 'camera') liveRound();
        else if (!e.repeat) toggleTimedMatch();
      }
      if (k === 'n') newMatch();
    });
    window.addEventListener('resize', drawChart);
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawChart);

    $('#about-predictors').innerHTML = Object.values(PREDICTORS)
      .map((p) => `<li><strong>${p.name}</strong> — ${p.desc}</li>`).join('');

    newMatch();
  }

  function setCustomTarget() {
    const input = $('#target-input');
    const typed = Math.round(parseFloat(input.value));
    const wins = Number.isFinite(typed) ? Math.max(1, Math.min(999, typed)) : 10;
    input.value = wins;
    state.target = wins;
    newMatch();
  }

  function showTab(id) {
    if (id !== 'play' && state.timedPlaying) pauseTimedMatch();
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === id));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + id));
    if (id === 'analytics') drawChart();
  }

  // ---------------------------------------------------------------- Game loop
  function isTimedHard() {
    return state.input === 'buttons' && state.difficulty === 'hard';
  }

  function setDifficulty(diff) {
    if (diff === state.difficulty || (diff === 'medium' && state.input !== 'camera')) return;
    state.difficulty = diff;
    newMatch();
  }

  function cancelRound() {
    state.roundToken++;
    state.busy = false;
    clearTimeout(state.autoTimer);
    clearTimeout(state.timedRound?.timer);
    state.timedRound = null;
    state.timedPlaying = false;
    $('#countdown').textContent = '';
  }

  function newMatch() {
    cancelRound();
    state.agent = createAgent(state.difficulty === 'hard' ? HARD_AGENT : state.agentId);
    state.history = [];
    state.score = { h: 0, a: 0, d: 0 };
    state.over = false;
    state.lastDecision = null;
    renderDifficulty();
    resetHands();
    showReadyPrompt();
    renderAll();
  }

  function showReadyPrompt() {
    const prompt = isTimedHard() ? 'Press Play match'
      : state.input === 'camera' ? 'Press Play round' : 'Choose your move';
    setResult(prompt, '');
    showPendingDecision();
  }

  function showPendingDecision() {
    $('#decision-status').textContent = isTimedHard() ? 'Wait for “Shoot!” before choosing.'
      : state.difficulty === 'hard'
      ? 'The AI waits for your move on “Shoot!”'
      : 'Both moves lock at “Shoot!”';
  }

  function renderDifficulty() {
    document.querySelectorAll('.diff').forEach((b) => {
      const active = b.dataset.diff === state.difficulty;
      b.hidden = b.dataset.diff === 'medium' && state.input !== 'camera';
      b.classList.toggle('active', active);
      b.setAttribute('aria-checked', active);
    });

    const hard = state.difficulty === 'hard';
    const timed = isTimedHard();
    const cameraCounter = hard && !timed;
    const agentId = hard ? HARD_AGENT : state.agentId;
    $('#opponent-control').hidden = cameraCounter;
    $('#agent-select').disabled = hard;
    $('#agent-select').value = agentId;
    $('#agent-desc').textContent = cameraCounter ? 'The AI wins every completed round.' : AGENTS[agentId].desc;
    $('#mind-board-title').hidden = cameraCounter;
    $('#mind-board').hidden = cameraCounter;
    $('#timed-controls').hidden = !timed;

    const fullStrategy = 'the AI follows the selected opponent’s full strategy.';
    const easyStrategy = state.input === 'buttons' ? fullStrategy : 'the AI sometimes plays a random move.';
    $('#decision-summary').innerHTML = {
      easy: `<strong>Easy</strong> — ${easyStrategy}`,
      medium: `<strong>Medium</strong> — ${fullStrategy}`,
      hard: timed ? '<strong>Hard</strong> — rounds advance automatically. Choose within one second of “Shoot!” A timeout gives the AI the round.'
        : '<strong>Hard</strong> — the AI sees your move on “Shoot!” and plays the winning counter.',
    }[state.difficulty];
  }

  function resetHands() {
    for (const hand of [$('#hand-h'), $('#hand-a')]) {
      hand.classList.remove('shake');
      hand.textContent = '❔';
    }
  }

  function playButton(move) {
    if (state.input !== 'buttons') return;
    if (isTimedHard()) return finishTimedRound(move);
    return startButtonRound(move);
  }

  function toggleTimedMatch() {
    if (!isTimedHard() || state.over) return;
    if (state.timedPlaying) {
      pauseTimedMatch();
    } else {
      state.timedPlaying = true;
      startButtonRound();
    }
  }

  function pauseTimedMatch() {
    if (state.busy) resetHands();
    cancelRound();
    setResult('Match paused', '');
    $('#decision-status').textContent = 'Press Space or Play match to resume.';
    renderRoundControls();
  }

  async function startButtonRound(move) {
    if (state.input !== 'buttons' || state.over || state.busy) return;
    state.busy = true;
    const round = ++state.roundToken;
    shakeHands();
    setResult('Rock… Paper… Scissors…', '');
    showPendingDecision();
    renderRoundControls();
    await sleep(480);
    if (round !== state.roundToken) return;
    if (move) {
      play(move);
      return;
    }

    // Learn only from actual choices in completed button rounds.
    const history = state.history.filter((entry) => entry.input === 'buttons' && !entry.timedOut);
    const decision = state.agent.decide(history);
    requestAnimationFrame(() => {
      if (round !== state.roundToken) return;
      setResult('Shoot!', 'shoot');
      state.timedRound = {
        decision,
        deadline: performance.now() + MOVE_WINDOW_MS,
        timer: setTimeout(finishTimedRound, MOVE_WINDOW_MS),
      };
      $('#decision-status').textContent = 'Press R, P, or S, or click a move.';
      renderRoundControls();
    });
  }

  function finishTimedRound(move) {
    if (!state.timedRound) return;
    const { decision, deadline, timer } = state.timedRound;
    clearTimeout(timer);
    state.timedRound = null;
    const timedOut = !move || performance.now() >= deadline;
    play(timedOut ? 'R' : move, { lockedDecision: decision, timedOut });
  }

  function shakeHands() {
    const hh = $('#hand-h'), ha = $('#hand-a');
    hh.textContent = '✊'; ha.textContent = '✊';
    hh.classList.remove('shake'); ha.classList.remove('shake');
    void hh.offsetWidth;
    hh.classList.add('shake'); ha.classList.add('shake');
  }

  function play(h, { live, lockedDecision, timedOut = false } = {}) {
    const cameraCounter = live && state.difficulty === 'hard';
    const counter = timedOut || cameraCounter;
    const dec = counter
      ? { move: beats(h), label: timedOut ? 'Timeout counter' : 'Countered your move', predictedHuman: null, confidence: null }
      : lockedDecision ?? state.agent.decide(state.history, live && state.difficulty === 'easy' ? 0.5 : 0);
    const a = dec.move;
    const r = outcome(h, a);
    $('#decision-status').textContent = timedOut ? 'Time expired. Your move defaulted to Rock and the AI played Paper.'
      : cameraCounter ? 'The AI countered your move on “Shoot!”'
      : lockedDecision ? 'The AI committed its move at “Shoot!”' : 'Both moves locked at “Shoot!”';

    if (!counter) state.agent.update(h);
    state.history.push({
      n: state.history.length + 1, h, a, r, difficulty: state.difficulty, timedOut,
      strategy: dec.label,
      predicted: dec.predictedHuman, confidence: dec.confidence,
      input: live ? 'camera' : 'buttons', gesture: live ? live.confidence : null,
    });
    if (r > 0) state.score.h++; else if (r < 0) state.score.a++; else state.score.d++;
    state.lastDecision = dec;

    $('#hand-h').textContent = EMOJI[h];
    $('#hand-a').textContent = EMOJI[a];
    const cue = live || lockedDecision ? '' : 'Shoot! ';
    if (timedOut) setResult('Time’s up! AI wins this round.', 'lose');
    else if (r > 0) setResult(`${cue}You win! ${NAME[h]} beats ${NAME[a]}`, 'win');
    else if (r < 0) setResult(`${cue}AI wins! ${NAME[a]} beats ${NAME[h]}`, 'lose');
    else setResult(`${cue}Draw — both played ${NAME[h]}`, 'draw');
    if (state.target && (state.score.h >= state.target || state.score.a >= state.target)) {
      state.over = true;
      state.timedPlaying = false;
      const humanWon = state.score.h >= state.target;
      const message = humanWon ? `🏆 You won the match ${state.score.h}–${state.score.a}!`
        : `🤖 AI wins the match ${state.score.a}–${state.score.h}. Press N for a rematch.`;
      setResult(cue + message, humanWon ? 'win' : 'lose');
    }
    state.busy = false;
    renderAll();
    scheduleAuto();
  }

  // ---------------------------------------------------------------- Live camera mode
  async function setInput(mode) {
    const changed = mode !== state.input;
    if (changed) {
      if (state.busy) resetHands();
      cancelRound();
    }
    state.input = mode;
    // Camera Medium and button Easy use the same strategy, so keep the match in progress.
    if (mode === 'buttons' && state.difficulty === 'medium') state.difficulty = 'easy';
    if (changed && !state.over) showReadyPrompt();
    renderDifficulty();
    renderRoundControls();
    document.querySelectorAll('.seg').forEach((b) => {
      b.classList.toggle('active', b.dataset.input === mode);
      b.setAttribute('aria-checked', b.dataset.input === mode);
    });
    $('#live').hidden = mode !== 'camera';
    $('#moves').hidden = mode === 'camera';
    if (mode === 'buttons') {
      window.RPSVision.stop();
      $('#cam-status').textContent = 'Camera off';
      $('#cam-seen').textContent = '—';
      $('#live-go').disabled = true;
      return;
    }
    if (window.RPSVision.active) return;
    $('#cam-status').textContent = 'Starting camera and loading hand model…';
    try {
      const { width, height } = await window.RPSVision.start($('#cam-video'), $('#cam-overlay'));
      if (state.input !== 'camera') { window.RPSVision.stop(); return; }
      $('#cam').style.aspectRatio = `${width} / ${height}`;
      $('#cam-status').textContent = 'Live';
      renderRoundControls();
      if (!state.over) setResult('Press Play round. Show your move on “Shoot!”', '');
    } catch (err) {
      window.RPSVision.stop();
      $('#cam-status').textContent = 'Camera unavailable';
      setResult(`Camera error: ${err.message || err.name}. Using buttons instead.`, 'lose');
      setTimeout(() => { if (state.input === 'camera') setInput('buttons'); }, 2500);
    }
  }

  async function liveRound() {
    if (state.input !== 'camera' || !window.RPSVision.active || state.over || state.busy) return;
    clearTimeout(state.autoTimer);
    state.busy = true;
    $('#live-go').disabled = true;
    const round = ++state.roundToken;
    const cd = $('#countdown');
    showPendingDecision();

    for (const word of ['Rock…', 'Paper…', 'Scissors…']) {
      cd.textContent = word;
      setResult(word, '');
      shakeHands();
      await sleep(600);
      if (round !== state.roundToken) return;
    }
    cd.textContent = 'Shoot!';
    let seen;
    if (state.difficulty === 'hard') {
      seen = window.RPSVision.capture();
    } else {
      setResult('Shoot!', 'shoot');
      // Show the cue and give the player time to form the gesture.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, LIVE_GESTURE_DELAY_MS)));
      if (round !== state.roundToken) return;
      seen = await window.RPSVision.captureNextFrame();
      if (round !== state.roundToken) return;
    }
    setTimeout(() => { if (round === state.roundToken) cd.textContent = ''; }, 500);

    if (!seen) {
      state.busy = false;
      $('#live-go').disabled = false;
      $('#decision-status').textContent = 'Round skipped.';
      resetHands();
      setResult('Show a clear gesture on “Shoot!” and try again.', 'draw');
      scheduleAuto();
      return;
    }
    play(seen.move, { live: seen });
  }

  function scheduleAuto() {
    clearTimeout(state.autoTimer);
    if (state.over) return;
    if (state.timedPlaying) state.autoTimer = setTimeout(startButtonRound, BETWEEN_ROUNDS_MS);
    else if (state.input === 'camera' && $('#live-auto').checked) state.autoTimer = setTimeout(liveRound, BETWEEN_ROUNDS_MS);
  }

  function setResult(text, cls) {
    const el = $('#result');
    el.textContent = text;
    el.className = 'result ' + cls;
  }

  // ---------------------------------------------------------------- Rendering
  function renderRoundControls() {
    const waitingForMove = Boolean(state.timedRound);
    const disableMoves = state.over || (isTimedHard() && !waitingForMove);
    document.querySelectorAll('.move').forEach((b) => (b.disabled = disableMoves));
    $('#timed-go').disabled = state.over;
    $('#timed-go-label').textContent = state.timedPlaying ? 'Pause match' : 'Play match';
    $('#timed-bar').classList.toggle('draining', waitingForMove);
    $('#live-go').disabled = state.over || state.busy || !window.RPSVision.active;
  }

  function renderAll() {
    $('#score-h').textContent = state.score.h;
    $('#score-a').textContent = state.score.a;
    $('#score-d').textContent = state.score.d;
    const n = state.history.length;
    $('#round-info').textContent = state.over ? `Match over after ${n} rounds`
      : `Round ${n + 1}` + (state.target ? ` · first to ${state.target}` : '');
    renderRoundControls();
    renderMind();
    renderAnalytics();
  }

  function distBars(dist, highlight) {
    return MOVES.map((m) => `
      <div class="bar-row">
        <span>${EMOJI[m]} ${NAME[m]}${m === highlight ? ' ◀' : ''}</span>
        <div class="bar"><span style="width:${(dist[m] * 100).toFixed(1)}%"></span></div>
        <span class="pct">${pct(dist[m])}</span>
      </div>`).join('');
  }

  function renderMind() {
    const d = state.lastDecision;
    const last = state.history[state.history.length - 1];
    if (!d) {
      $('#mind-strategy').textContent = 'No rounds played yet. Make your first move!';
      $('#mind-dist').innerHTML = '';
      $('#mind-board').innerHTML = '';
      $('#recent').innerHTML = '';
      return;
    }
    if (last.timedOut) {
      $('#mind-strategy').textContent = 'The timer expired. The AI played Paper to beat your default Rock.';
      $('#mind-dist').innerHTML = '';
    } else if (last.difficulty === 'hard' && last.input === 'camera') {
      $('#mind-strategy').innerHTML =
        `The AI saw <strong>${NAME[last.h]}</strong> and played <strong>${NAME[last.a]}</strong> to beat it.`;
      $('#mind-dist').innerHTML = '';
    } else if (d.isRandom) {
      $('#mind-strategy').innerHTML = `Last round the AI played <strong>${d.label}</strong> → ${EMOJI[d.move]} ${NAME[d.move]}.`;
      $('#mind-dist').innerHTML = '';
    } else {
      const guessNote = d.rotation === 1 ? ' It suspected you would try to counter its counter, so it went one level deeper.'
        : d.rotation === 2 ? ' It suspected you were second-guessing it, so it went two levels deeper.' : '';
      const hit = last.h === d.predictedHuman ? '✅ Prediction was correct.' : '❌ Prediction was wrong.';
      $('#mind-strategy').innerHTML =
        `Strategy: <strong>${d.label}</strong><br>` +
        `<span class="small muted">${d.predictorDesc}</span><br>` +
        `It expected you to play <strong>${NAME[d.predictedHuman]}</strong> (${pct(d.confidence)}) and chose ${EMOJI[d.move]} ${NAME[d.move]}.${guessNote}<br>` +
        `<span class="small">${hit}</span>`;
      $('#mind-dist').innerHTML = `<div class="small muted">Predicted probability of your move:</div>` + distBars(d.dist, last.h);
    }
    $('#mind-board').innerHTML = d.leaderboard
      ? d.leaderboard.map((s) => `<li>${s.label}<span class="sc">${s.score.toFixed(2)}</span></li>`).join('') || '<li class="muted">Warming up…</li>'
      : '';
    $('#recent').innerHTML = state.history.slice(-24).reverse()
      .map((x) => `<span class="chip ${x.r > 0 ? 'w' : x.r < 0 ? 'l' : ''}" title="Round ${x.n}">${EMOJI[x.h]} vs ${EMOJI[x.a]}</span>`).join('');
  }

  function renderAnalytics() {
    const H = state.history;
    const n = H.length;
    $('#k-rounds').textContent = n;
    $('#k-aiwin').textContent = n ? pct(state.score.a / n) : '–';
    $('#k-hwin').textContent = n ? pct(state.score.h / n) : '–';
    const predicted = H.filter((x) => x.predicted);
    $('#k-pred').textContent = predicted.length ? pct(predicted.filter((x) => x.predicted === x.h).length / predicted.length) : '–';

    const counts = { R: 0, P: 0, S: 0 };
    H.forEach((x) => counts[x.h]++);
    const dist = n ? { R: counts.R / n, P: counts.P / n, S: counts.S / n } : { R: 0, P: 0, S: 0 };
    let ent = 0;
    MOVES.forEach((m) => { if (dist[m] > 0) ent -= dist[m] * Math.log2(dist[m]); });
    $('#k-entropy').textContent = n ? `${ent.toFixed(2)} / 1.58 bits` : '–';
    $('#move-dist').innerHTML = distBars(dist);

    // Transition matrix of human moves
    const T = { R: { R: 0, P: 0, S: 0 }, P: { R: 0, P: 0, S: 0 }, S: { R: 0, P: 0, S: 0 } };
    for (let i = 1; i < n; i++) T[H[i - 1].h][H[i].h]++;
    let html = '<tr><th>prev \\ next</th>' + MOVES.map((m) => `<th>${EMOJI[m]}</th>`).join('') + '</tr>';
    for (const p of MOVES) {
      const row = T[p], tot = row.R + row.P + row.S;
      html += `<tr><th>${EMOJI[p]} ${NAME[p]}</th>` + MOVES.map((m) => {
        const v = tot ? row[m] / tot : 0;
        return `<td style="background:color-mix(in srgb, var(--accent) ${Math.round(v * 70)}%, transparent)">${tot ? pct(v) : '–'}</td>`;
      }).join('') + '</tr>';
    }
    $('#transitions').innerHTML = html;

    $('#log').innerHTML = '<thead><tr><th>#</th><th>You</th><th>AI</th><th>Result</th><th>AI strategy</th><th>AI predicted</th></tr></thead><tbody>' +
      H.slice().reverse().map((x) => `<tr><td>${x.n}</td><td>${EMOJI[x.h]} ${NAME[x.h]}</td><td>${EMOJI[x.a]} ${NAME[x.a]}</td>` +
        `<td class="${x.r > 0 ? 'w' : x.r < 0 ? 'l' : ''}">${x.r > 0 ? 'You' : x.r < 0 ? 'AI' : 'Draw'}</td>` +
        `<td>${x.strategy}</td><td>${x.predicted ? `${NAME[x.predicted]} (${pct(x.confidence)})` : '—'}</td></tr>`).join('') + '</tbody>';

    if ($('#tab-analytics').classList.contains('active')) drawChart();
  }

  function drawChart() {
    const canvas = $('#chart');
    if (!canvas.offsetParent) return;
    const css = getComputedStyle(document.documentElement);
    const color = (v) => css.getPropertyValue(v).trim();
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, Hh = 260;
    canvas.width = W * dpr; canvas.height = Hh * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, Hh);

    const pad = { l: 40, r: 12, t: 10, b: 26 };
    const pw = W - pad.l - pad.r, ph = Hh - pad.t - pad.b;
    const H = state.history;
    const n = Math.max(H.length, 10);
    const x = (i) => pad.l + (i / n) * pw;
    const y = (v) => pad.t + (1 - v) * ph;

    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = color('--muted');
    ctx.strokeStyle = color('--border');
    ctx.lineWidth = 1;
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      ctx.beginPath(); ctx.moveTo(pad.l, y(v)); ctx.lineTo(W - pad.r, y(v)); ctx.stroke();
      ctx.fillText(`${v * 100}%`, 4, y(v) + 4);
    }
    ctx.fillText('round', W - pad.r - 30, Hh - 6);
    ctx.fillText(String(H.length), x(H.length) - 4, Hh - 8);

    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = color('--muted');
    ctx.beginPath(); ctx.moveTo(pad.l, y(1 / 3)); ctx.lineTo(W - pad.r, y(1 / 3)); ctx.stroke();
    ctx.setLineDash([]);

    const series = (pick, c) => {
      if (!H.length) return;
      let k = 0;
      ctx.strokeStyle = c; ctx.lineWidth = 2;
      ctx.beginPath();
      H.forEach((r, i) => {
        if (pick(r)) k++;
        const px = x(i + 1), py = y(k / (i + 1));
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      });
      ctx.stroke();
    };
    series((r) => r.r < 0, color('--ai'));
    series((r) => r.r > 0, color('--human'));
  }

  // ---------------------------------------------------------------- Exports
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportRounds() {
    const rows = [['round', 'human', 'ai', 'result', 'ai_agent', 'ai_strategy', 'ai_predicted_human', 'confidence', 'input', 'gesture_confidence', 'difficulty']];
    state.history.forEach((x) => rows.push([x.n, NAME[x.h], NAME[x.a], x.r > 0 ? 'human' : x.r < 0 ? 'ai' : 'draw',
      x.difficulty === 'hard' && x.input === 'camera' ? 'Hard counter' : AGENTS[x.difficulty === 'hard' ? HARD_AGENT : state.agentId].name,
      x.strategy, x.predicted ? NAME[x.predicted] : '', x.confidence != null ? x.confidence.toFixed(3) : '',
      x.input, x.gesture != null ? x.gesture.toFixed(3) : '', x.difficulty]));
    download('rps_rounds.csv', rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'));
  }

  // ---------------------------------------------------------------- Experiments
  let lastExperiment = null;

  async function runExperiments() {
    const rounds = Math.max(20, Math.min(2000, +$('#exp-rounds').value || 300));
    const runs = Math.max(1, Math.min(20, +$('#exp-runs').value || 3));
    const agentIds = Object.keys(AGENTS);
    $('#exp-run').disabled = true;
    $('#exp-export').disabled = true;
    $('#exp-run').textContent = 'Running…';
    const results = await runExperiment({
      agentIds, rounds, runs,
      onProgress: (p) => ($('#exp-bar').style.width = pct(p)),
    });
    lastExperiment = { results, agentIds, rounds, runs };

    let html = '<thead><tr><th>Simulated player</th>' + agentIds.map((id) => `<th>${AGENTS[id].name}</th>`).join('') + '</tr></thead><tbody>';
    const avg = Object.fromEntries(agentIds.map((id) => [id, 0]));
    for (const bot of BOTS) {
      html += `<tr><td>${bot.name}</td>`;
      for (const id of agentIds) {
        const c = results[bot.id][id];
        avg[id] += c.win / BOTS.length;
        html += cell(c.win, `Win ${pct(c.win)} · Draw ${pct(c.draw)} · Loss ${pct(c.loss)}`);
      }
      html += '</tr>';
    }
    html += '<tr><td><strong>Average</strong></td>' + agentIds.map((id) => cell(avg[id], 'Average AI win rate')).join('') + '</tr></tbody>';
    $('#exp-table').innerHTML = html;
    $('#exp-run').disabled = false;
    $('#exp-export').disabled = false;
    $('#exp-run').textContent = 'Run experiment';
  }

  function cell(v, title) {
    // Shade relative to the 33.3% random baseline.
    const strength = Math.max(0, Math.min(1, (v - 1 / 3) / (2 / 3)));
    return `<td title="${title}" style="background:color-mix(in srgb, var(--good) ${Math.round(strength * 75)}%, transparent)">${pct(v)}</td>`;
  }

  function exportExperiment() {
    if (!lastExperiment) return;
    const { results, agentIds, rounds, runs } = lastExperiment;
    const rows = [['player', 'agent', 'rounds', 'runs', 'ai_win', 'draw', 'ai_loss']];
    for (const bot of BOTS) for (const id of agentIds) {
      const c = results[bot.id][id];
      rows.push([bot.name, AGENTS[id].name, rounds, runs, c.win.toFixed(4), c.draw.toFixed(4), c.loss.toFixed(4)]);
    }
    download('rps_experiment.csv', rows.map((r) => r.map((c) => `"${c}"`).join(',')).join('\n'));
  }

  init();
})();
