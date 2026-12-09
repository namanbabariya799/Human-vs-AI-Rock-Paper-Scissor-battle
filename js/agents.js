/*
 * agents.js — AI opponents for Human–AI Rock-Paper-Scissors Battle
 *
 * Every agent follows the same two-step protocol each round:
 *   1. decide(history)  -> chooses the AI move BEFORE the human moves (commitment)
 *   2. update(humanMove) -> learns from what the human actually played
 *
 * A round in `history` is { h: humanMove, a: aiMove, r: result }
 * where moves are 'R' | 'P' | 'S' and r is +1 (human won), 0 (draw), -1 (AI won).
 */
(function (global) {
  'use strict';

  const MOVES = ['R', 'P', 'S'];
  const NAME = { R: 'Rock', P: 'Paper', S: 'Scissors' };
  const EMOJI = { R: '✊', P: '✋', S: '✌️' };

  // The move that beats m.
  const beats = (m) => ({ R: 'P', P: 'S', S: 'R' })[m];
  // Result from the human's perspective: +1 human wins, 0 draw, -1 AI wins.
  const outcome = (h, a) => (h === a ? 0 : beats(a) === h ? 1 : -1);
  const randomMove = () => MOVES[Math.floor(Math.random() * 3)];
  const resultLetter = (r) => (r > 0 ? 'W' : r < 0 ? 'L' : 'D');

  function normalize(c) {
    const s = c.R + c.P + c.S;
    return s > 0 ? { R: c.R / s, P: c.P / s, S: c.S / s } : null;
  }

  function argmax(dist) {
    let best = 'R';
    for (const m of MOVES) if (dist[m] > dist[best]) best = m;
    return best;
  }

  // Best response to a distribution q over the human's next move:
  // maximise the AI's expected payoff  E[a] = q(beaten by a) - q(beats a).
  function bestResponse(q) {
    let best = null, bestEv = -Infinity;
    for (const a of MOVES) {
      let ev = 0;
      for (const h of MOVES) ev += q[h] * -outcome(h, a);
      if (ev > bestEv + 1e-9 || (Math.abs(ev - bestEv) <= 1e-9 && Math.random() < 0.5)) {
        best = a; bestEv = ev;
      }
    }
    return best;
  }

  // Apply "beats" k times — used for second-guessing (Iocaine-style) rotations.
  function rotate(m, k) {
    for (let i = 0; i < k; i++) m = beats(m);
    return m;
  }

  /*
   * Generic context model: P(next human move | context).
   * ctx(H, i) returns the context available before round i (from H[0..i-1]),
   * or null when there is not enough history. Older observations decay.
   */
  function contextPredict(H, ctx, decay) {
    const n = H.length;
    const key = ctx(H, n);
    if (key === null) return null;
    const c = { R: 0, P: 0, S: 0 };
    let w = 1;
    for (let i = n - 1; i >= 1; i--) {
      if (ctx(H, i) === key) c[H[i].h] += w;
      w *= decay;
    }
    return normalize(c);
  }

  // ---------------------------------------------------------------- Predictors
  // Each predictor returns a probability distribution over the human's next move.
  const PREDICTORS = {
    frequency: {
      name: 'Frequency',
      desc: 'Counts how often you play each move (recent moves weigh more).',
      predict(H) {
        if (!H.length) return null;
        const c = { R: 0, P: 0, S: 0 };
        let w = 1;
        for (let i = H.length - 1; i >= 0; i--) { c[H[i].h] += w; w *= 0.95; }
        return normalize(c);
      },
    },
    markov1: {
      name: 'Markov-1',
      desc: 'What you play after each of your own moves (1st-order Markov chain).',
      predict: (H) => contextPredict(H, (H, i) => (i >= 1 ? H[i - 1].h : null), 0.97),
    },
    markov2: {
      name: 'Markov-2',
      desc: 'What you play after each pair of your moves (2nd-order Markov chain).',
      predict: (H) => contextPredict(H, (H, i) => (i >= 2 ? H[i - 2].h + H[i - 1].h : null), 0.98),
    },
    joint: {
      name: 'Reaction',
      desc: 'How you react to the previous round (your move + AI move).',
      predict: (H) => contextPredict(H, (H, i) => (i >= 1 ? H[i - 1].h + H[i - 1].a : null), 0.97),
    },
    wsls: {
      name: 'Win-Stay/Lose-Shift',
      desc: 'How your next move depends on whether you just won, lost or drew.',
      predict: (H) => contextPredict(H, (H, i) => (i >= 1 ? H[i - 1].h + resultLetter(H[i - 1].r) : null), 0.97),
    },
    history: {
      name: 'Pattern Matcher',
      desc: 'Finds the longest earlier repeat of the recent rounds and assumes history repeats.',
      predict(H) {
        const n = H.length;
        if (n < 2) return null;
        const s = H.map((x) => x.h + x.a).join('');
        for (let L = Math.min(8, n - 1); L >= 1; L--) {
          const suffix = s.slice(2 * (n - L));
          let from = 2 * (n - L) - 1;
          while (from >= 0) {
            const idx = s.lastIndexOf(suffix, from);
            if (idx < 0) break;
            if (idx % 2 === 0) {
              const next = H[idx / 2 + L].h;
              const p = Math.min(0.95, 0.5 + 0.08 * L);
              const q = { R: (1 - p) / 2, P: (1 - p) / 2, S: (1 - p) / 2 };
              q[next] = p;
              return q;
            }
            from = idx - 1;
          }
        }
        return null;
      },
    },
  };

  const ROTATION_LABEL = ['Direct counter', 'Second-guess', 'Triple-guess'];

  /*
   * Strategy-selection agent.
   * Each (predictor, rotation) pair is a "strategy". Every strategy keeps a decayed
   * score of how it WOULD have done in past rounds; the agent plays the best one.
   * If no strategy has a positive score it falls back to uniform random play,
   * which is the Nash equilibrium of RPS and cannot be exploited.
   */
  class Agent {
    constructor(predictorIds, opts = {}) {
      this.rotations = opts.rotations || [0];
      this.decay = opts.decay ?? 0.9;
      this.warmup = opts.warmup ?? 1;
      this.randomFallback = opts.randomFallback ?? false;
      this.strategies = [];
      for (const id of predictorIds) {
        for (const rot of this.rotations) {
          const p = PREDICTORS[id];
          this.strategies.push({
            id, rot, score: 0,
            label: this.rotations.length > 1 ? `${p.name} · ${ROTATION_LABEL[rot]}` : p.name,
          });
        }
      }
      this.predictorIds = predictorIds;
      this.pending = null;
    }

    decide(H, randomChance = 0) {
      const preds = {};
      for (const id of this.predictorIds) preds[id] = PREDICTORS[id].predict(H);

      const moves = this.strategies.map((s) => {
        const q = preds[s.id];
        return q ? rotate(bestResponse(q), s.rot) : null;
      });
      this.pending = moves;

      let best = -1;
      if (H.length >= this.warmup) {
        for (let i = 0; i < this.strategies.length; i++) {
          if (moves[i] === null) continue;
          const sc = this.strategies[i].score;
          if (best < 0 || sc > this.strategies[best].score ||
              (sc === this.strategies[best].score && Math.random() < 0.5)) best = i;
        }
      }

      const leaderboard = this.strategies
        .map((s, i) => ({ label: s.label, score: s.score, move: moves[i] }))
        .filter((s) => s.move !== null)
        .sort((x, y) => y.score - x.score)
        .slice(0, 5);

      let randomReason;
      if (best < 0) randomReason = 'gathering data';
      else if (this.randomFallback && this.strategies[best].score <= 0) randomReason = 'no strategy has an edge';
      else if (randomChance > 0 && Math.random() < randomChance) randomReason = 'Easy mode';
      if (randomReason) {
        return {
          move: randomMove(),
          label: `Random (${randomReason})`,
          isRandom: true, dist: null, predictedHuman: null, confidence: null, leaderboard,
        };
      }

      const s = this.strategies[best];
      const q = preds[s.id];
      const predictedHuman = argmax(q);
      return {
        move: moves[best],
        label: s.label,
        rotation: s.rot,
        predictorDesc: PREDICTORS[s.id].desc,
        isRandom: false,
        dist: q,
        predictedHuman,
        confidence: q[predictedHuman],
        leaderboard,
      };
    }

    update(humanMove) {
      if (!this.pending) return;
      this.strategies.forEach((s, i) => {
        const m = this.pending[i];
        s.score = s.score * this.decay + (m === null ? 0 : -outcome(humanMove, m));
      });
      this.pending = null;
    }
  }

  // ---------------------------------------------------------------- Agent catalogue
  const AGENTS = {
    random:    { name: 'Random (Nash baseline)', desc: 'Plays uniformly at random. Unbeatable in expectation, but also cannot exploit you.', make: () => new Agent([]) },
    frequency: { name: 'Frequency Counter', desc: PREDICTORS.frequency.desc, make: () => new Agent(['frequency']) },
    markov1:   { name: 'Markov-1 Chain', desc: PREDICTORS.markov1.desc, make: () => new Agent(['markov1']) },
    markov2:   { name: 'Markov-2 Chain', desc: PREDICTORS.markov2.desc, make: () => new Agent(['markov2']) },
    wsls:      { name: 'Outcome-Aware', desc: PREDICTORS.wsls.desc, make: () => new Agent(['wsls']) },
    history:   { name: 'Pattern Matcher', desc: PREDICTORS.history.desc, make: () => new Agent(['history']) },
    ensemble:  {
      name: 'Meta-Ensemble (strongest)',
      desc: 'Runs all 6 predictors × 3 second-guessing levels (18 strategies), plays whichever is currently winning, and falls back to random when none has an edge.',
      make: () => new Agent(Object.keys(PREDICTORS), { rotations: [0, 1, 2], decay: 0.97, warmup: 3, randomFallback: true }),
    },
  };

  global.RPS = {
    MOVES, NAME, EMOJI, beats, outcome, randomMove, AGENTS, PREDICTORS, Agent,
    createAgent: (id) => AGENTS[id].make(),
  };
})(window);
