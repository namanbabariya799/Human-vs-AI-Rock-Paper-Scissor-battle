/*
 * simulate.js — scripted "human" bots and an offline experiment runner.
 * Used for the Experiments tab: every AI agent plays every bot for N rounds,
 * averaged over several runs, so agents can be compared quantitatively.
 */
(function (global) {
  'use strict';
  const { MOVES, beats, outcome, randomMove, createAgent } = global.RPS;

  // Each bot sees history from its own perspective: h = bot move, a = AI move.
  const BOTS = [
    { id: 'random', name: 'Uniform random', play: () => randomMove() },
    {
      id: 'biased', name: 'Rock-biased (50% R)',
      play: () => (Math.random() < 0.5 ? 'R' : Math.random() < 0.5 ? 'P' : 'S'),
    },
    { id: 'cycle', name: 'Cycler R→P→S', play: (H) => MOVES[H.length % 3] },
    { id: 'copy', name: "Copies AI's last move", play: (H) => (H.length ? H[H.length - 1].a : randomMove()) },
    { id: 'counter', name: "Beats AI's last move", play: (H) => (H.length ? beats(H[H.length - 1].a) : randomMove()) },
    {
      id: 'wsls', name: 'Win-stay / lose-shift',
      play(H) {
        if (!H.length) return randomMove();
        const last = H[H.length - 1];
        if (last.r > 0) return last.h;            // won: repeat
        if (last.r < 0) return beats(last.a);     // lost: switch to what beats the winner
        return randomMove();                       // draw: random
      },
    },
    {
      id: 'human', name: 'Human-like (noisy heuristics)',
      play(H) {
        // Models documented human biases: rock-first, avoiding long repeats
        // ("gambler's fallacy"), and a 60% win-stay/lose-shift tendency, plus noise.
        if (!H.length) return Math.random() < 0.4 ? 'R' : randomMove();
        if (Math.random() < 0.35) return randomMove();
        const last = H[H.length - 1];
        if (H.length >= 2 && H[H.length - 2].h === last.h) {
          const others = MOVES.filter((m) => m !== last.h);
          return others[Math.floor(Math.random() * 2)];
        }
        if (Math.random() < 0.6) return last.r > 0 ? last.h : beats(last.h);
        return randomMove();
      },
    },
  ];
  // Changes style every 50 rounds — tests how quickly an agent re-adapts.
  const byId = Object.fromEntries(BOTS.map((b) => [b.id, b]));
  const phases = ['cycle', 'counter', 'wsls', 'copy'];
  BOTS.push({
    id: 'switcher', name: 'Style-switcher (every 50 rounds)',
    play: (H) => byId[phases[Math.floor(H.length / 50) % phases.length]].play(H),
  });

  function playGame(agentId, bot, rounds) {
    const agent = createAgent(agentId);
    const H = [];
    let w = 0, d = 0, l = 0;
    for (let i = 0; i < rounds; i++) {
      const dec = agent.decide(H);
      const h = bot.play(H);
      agent.update(h);
      const r = outcome(h, dec.move);
      H.push({ h, a: dec.move, r });
      if (r < 0) w++; else if (r === 0) d++; else l++;
    }
    return { win: w / rounds, draw: d / rounds, loss: l / rounds };
  }

  // Runs the full agent × bot grid. Yields to the UI between cells so the page stays responsive.
  async function runExperiment({ agentIds, rounds, runs, onProgress }) {
    const results = {};
    const total = agentIds.length * BOTS.length;
    let done = 0;
    for (const bot of BOTS) {
      results[bot.id] = {};
      for (const agentId of agentIds) {
        let win = 0, draw = 0, loss = 0;
        for (let k = 0; k < runs; k++) {
          const g = playGame(agentId, bot, rounds);
          win += g.win; draw += g.draw; loss += g.loss;
        }
        results[bot.id][agentId] = { win: win / runs, draw: draw / runs, loss: loss / runs };
        done++;
        if (onProgress) onProgress(done / total);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    return results;
  }

  global.RPSSim = { BOTS, playGame, runExperiment };
})(window);
