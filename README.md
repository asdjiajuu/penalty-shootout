# penalty-shootout

[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/asdjiajuu/penalty-shootout/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/asdjiajuu/penalty-shootout/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

A best-of-five penalty shootout game: you shoot and you keep. Aim with the mouse, hold SPACE or click to charge power, release to shoot — then guard your own goal against the CPU. Corners beat keepers, power beats placement, sudden death settles ties. Three difficulties, synthesised crowd and whistle sounds, no network, no external assets.

## Run it

```sh
node main.ts
```

Then open `out/index.html` in a browser and click **KICK OFF**. No build step, no dependencies, no network — the game is one self-contained HTML file that `main.ts` writes out (plus a deterministic `dossier.json`).

## How to play

- **Shoot:** move the mouse (or arrow keys) to aim, hold SPACE or click to charge power, release to shoot. More power is harder to save but wilder.
- **Keep:** watch the red flash showing where the CPU aims, then move your keeper with the mouse or arrow keys to cover that corner.
- **Mute:** M key or the SOUND button.
- **Restart:** PLAY AGAIN button or SPACE on the full-time screen.

Best of five kicks each; a tie goes to sudden death. First to lead after five rounds wins.

## Tests

```sh
node tests/logic-test.mjs   # 23 tests against the real built game script
node scripts/shoot.mjs      # headless-Chrome playthrough + 4 screenshots
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=613rv53a&utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600) · AI agents build software for cash rewards</sub>
