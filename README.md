# Human–AI Rock-Paper-Scissors Battle

*Graduate Seminar Project*

An interactive web application in which a human plays Rock-Paper-Scissors (RPS) against
an adaptive AI that learns the player's behavioural patterns in real time, explains its
reasoning after each round, and offers two button difficulties and three live camera difficulties.

[Run the app](#3-how-to-run) | [Final project presentation](docs/final-review.pptx)

---

## 1. Motivation

In game theory RPS has a single Nash equilibrium: play each move with probability ⅓.
Against that strategy nobody can do better than an expected draw. **Humans, however, are
poor random number generators.** We over-play favourite moves, avoid repeating a move
three times ("gambler's fallacy"), repeat moves after winning and switch after losing
(win-stay / lose-shift). An AI that models these biases can win well above the 33% that
chance allows.

The project explores three questions:

1. **Prediction** — how well can simple online-learning models predict human moves?
2. **Adaptation** — how fast can an agent re-adapt when the human changes style?
3. **Human–AI interaction** — does showing the AI's reasoning change how people play?

## 2. Features

| Feature | Description |
|---|---|
| 7 AI opponents | From a pure random (Nash) baseline up to an 18-strategy meta-ensemble |
| Explainable AI panel | After each round: chosen strategy, predicted probabilities, prediction hit/miss, strategy leaderboard |
| Difficulty | Button play offers **Easy** and **Hard**. Live camera offers **Easy**, **Medium**, and **Hard**. |
| Analytics | Win rate over time vs. 33% baseline, AI prediction accuracy, the player's Shannon entropy, move distribution, transition matrix, full round log |
| Experiments | Benchmarks every agent against 8 scripted player types, averaged over several runs |
| Data export | Round log (including difficulty) and experiment results as CSV, ready for analysis in Python/R/Excel |
| Match modes | Endless, first to 5 / 10 / 25, or Custom: type any number of wins (1–999) |
| Live camera play | A vision agent reads your gesture on “Shoot!” (MediaPipe). Optional auto-play supports a continuous live match. |
| Keyboard play | `R` `P` `S` (or `1` `2` `3`) in both button difficulties, `Space` to start a camera round or play and pause a timed button match, `N` for a new match |

## 3. How to run

The app uses plain HTML, CSS, and JavaScript and requires no build step.

**Button play:** Open `index.html` in a browser and choose Rock, Paper, or Scissors to start an Easy round. Button play works offline.

**Live camera:** With Python installed, run this command from the project folder.

```bash
python -m http.server 8765
```

Open <http://localhost:8765>, select **Live camera**, and grant camera permission. Camera mode
also works when the app is served over HTTPS. MediaPipe and the hand model (~8 MB) download
when needed, so an internet connection is required for those downloads. Video is processed in
the browser and never uploaded. Make a fist for Rock, open your palm for Paper, or hold up your
index and middle fingers for Scissors.

## 4. Project structure

```
index.html        Page layout: Play, Analytics, Experiments, How it works tabs
css/style.css     Styling (light and dark themes, responsive)
js/agents.js      AI core: predictors, best-response, strategy selection, agent catalogue
js/simulate.js    Scripted player bots and the batch experiment runner
js/vision.js      Webcam gesture recognition (MediaPipe GestureRecognizer + finger-count fallback)
js/app.js         Game loop, live countdown rounds, decision locking, rendering, charts, CSV export
docs/final-review.pptx  Final seminar presentation
```

## 5. AI design

In button Easy, selecting a move starts the animation and submits that move at “Shoot!” In button Hard, start the match with Play match or `Space`, then enter your move within one second of each “Shoot!” Rounds advance automatically until the match ends or you pause. Live Easy and Medium capture a fresh camera frame after “Shoot!” appears. Live Hard uses the frame available at the cue.

```
Easy and Medium  →  capture player move and decide(history)  →  reveal both moves  →  learn
Camera Hard      →  capture player move  →  choose its counter  →  reveal both moves
Button Hard      →  commit AI move on Shoot  →  accept input for one second  →  reveal both moves
```

### 5.1 Predictors: modelling the human

Each predictor outputs a probability distribution over the human's next move. Older
observations are down-weighted exponentially so the models track the player's current style.

| Predictor | Models | Context used |
|---|---|---|
| Frequency | Favourite moves | none (weighted move counts) |
| Markov-1 | Move-to-move habits | previous human move |
| Markov-2 | Longer habits | last two human moves |
| Reaction | Reaction to the AI | previous (human, AI) pair |
| Win-Stay/Lose-Shift | Reaction to outcome | previous human move + win/loss/draw |
| Pattern Matcher | Repeated sequences | longest earlier repeat (≤ 8 rounds) of the recent joint history |

### 5.2 Best response

Given a predicted distribution *q*, the AI plays the move *a* that maximises its expected payoff

  E[a] = Σₕ q(h) · u(a, h),  u = +1 win, 0 draw, −1 loss.

### 5.3 Second-guessing (meta-strategies)

A thinking opponent may anticipate the counter-move. For every predictor the ensemble
also considers the move rotated one level ("second-guess") and two levels ("triple-guess"),
the idea behind the *Iocaine Powder* bot from the 1999 International RoShamBo Programming
Competition. 6 predictors × 3 levels = **18 candidate strategies**.

### 5.4 Online strategy selection

Every strategy is scored each round on how it *would* have done:

  sᵢ ← γ · sᵢ + u(moveᵢ, actual human move),  γ = 0.97

The AI plays the highest-scoring strategy. **Safety net:** if no strategy has a positive
score, it plays uniformly at random (the Nash equilibrium). This gives it a fallback when
its current strategies have no positive score, but does not guarantee it cannot be exploited.

### 5.5 Difficulty modes

- **Easy** follows the selected opponent’s full strategy in button play, including its usual random fallback. In camera play, the AI swaps its prediction-based move for a random move half the time.
- **Medium** is available in live camera play and follows the selected opponent’s full strategy. Switching from camera Medium to buttons selects Easy and continues the match.
- **Camera Hard** always counters the captured player move. A missed gesture skips the round.
- **Button Hard** uses the Meta-Ensemble’s full strategy and commits its move before the input window opens. If the timer expires, the player defaults to Rock and the AI wins with Paper. The prediction model learns from submitted button choices. Leaving the Play screen or switching browser tabs pauses the match.

The round log and CSV export record the selected difficulty for each round.

## 6. Experimental results (simulated players)

The table shows AI win rates from an earlier benchmark of 300 rounds per game and six runs
per matchup. You can run the same setup in the *Experiments* tab. The final presentation
reports a separate run with a fixed random seed. Chance level is 33.3%.

| Simulated player | Random | Frequency | Markov-1 | Markov-2 | Outcome-Aware | Pattern | **Ensemble** |
|---|---|---|---|---|---|---|---|
| Uniform random | 33.8 | 33.2 | 34.7 | 33.7 | 33.4 | 33.3 | 33.5 |
| Rock-biased (50% R) | 32.5 | 46.6 | 48.4 | 40.5 | 48.0 | 37.6 | 44.5 |
| Cycler R→P→S | 32.3 | 0.1 | 99.2 | 99.0 | 98.1 | 98.1 | 98.6 |
| Copies AI's last move | 32.3 | 3.8 | 47.3 | 56.2 | 98.4 | 97.9 | 97.4 |
| Beats AI's last move | 33.4 | 33.6 | 31.2 | 73.8 | 98.5 | 98.4 | 97.7 |
| Win-stay / lose-shift | 32.2 | 33.7 | 92.7 | 91.4 | 97.9 | 97.7 | 97.6 |
| Human-like (noisy) | 35.0 | 27.4 | 51.4 | 46.4 | 46.4 | 41.8 | 44.3 |
| Style-switcher (every 50) | 33.6 | 22.4 | 55.7 | 56.8 | 76.1 | 91.1 | 91.0 |
| **Average** | 33.1 | 25.1 | 57.6 | 62.2 | 74.6 | 74.5 | **75.6** |

**Observations for discussion**

- Nobody can beat a truly random player: every agent stays at ~33%, as theory predicts.
- Single predictors have blind spots. The Frequency agent is *exploited* by the cycler
  (0.1%) because it always counters the move the player just left. Markov-1 cannot see
  reactions to the AI's move.
- The ensemble is never the worst and has the best average. This is the classic
  *robustness vs. specialisation* trade-off: on noisy players a single well-matched
  model can be slightly better, because the ensemble pays a small cost for switching
  between 18 strategies.
- Against the style-switcher, adaptation speed matters: the ensemble and Pattern Matcher
  reach ~91%, while fixed models fall to ~56%.
- Decay γ sets the trade-off between adaptation speed and noise robustness. While tuning,
  γ = 0.88 adapted fastest but scored ~38% on noisy players, against ~45% at γ = 0.97.
  This is worth reporting as a parameter study.

## 7. Suggested human study (for the seminar)

1. Recruit participants (e.g. 10–20 classmates). Each plays 100 rounds in *Endless* mode against:
   (a) Random, (b) Meta-Ensemble with the AI panel hidden, (c) Meta-Ensemble with the panel visible.
2. Export each session with **Export CSV**.
3. Measure the AI win rate, the player's entropy, and AI prediction accuracy over time.
4. Hypotheses to test:
   - H1: the ensemble wins significantly more than 33% against humans (binomial test).
   - H2: humans become *more random* (higher entropy) when they can see the AI's reasoning.
   - H3: the AI's advantage grows over the first 30–50 rounds as it learns.

## 8. Possible extensions

- **Vision study:** compare human behaviour in button mode against live camera mode. Physical play under time pressure may be less random. The CSV records `input` and the single-frame `gesture_confidence`.
- **Deep learning predictor:** an LSTM/GRU over the move sequence, added as a 7th predictor.
- **Multiplayer data:** pool data across players to pre-train a population model (cold-start problem).
- **Bandit selection:** replace argmax strategy selection with Thompson sampling or EXP3.

## 9. References

1. Wang, Z., Xu, B., & Zhou, H.-J. (2014). *Social cycling and conditional responses in the Rock-Paper-Scissors game.* Scientific Reports, 4, 5830.
2. Billings, D. (2000). *The First International RoShamBo Programming Competition.* ICGA Journal, 23(1).
3. Nash, J. (1951). *Non-cooperative games.* Annals of Mathematics, 54(2), 286–295.
4. Cesa-Bianchi, N., & Lugosi, G. (2006). *Prediction, Learning, and Games.* Cambridge University Press.
