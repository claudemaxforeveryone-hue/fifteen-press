# Fifteen Press

The 15 puzzle, built for getting fast at it. A real optimal solver, a coach, drills,
detailed stats, and a full trainer for solving it blindfolded.

## Play in a browser

https://claudemaxforeveryone-hue.github.io/fifteen-press/

Nothing to download. This is the same game as the exe.

## Download

**[Download the newest version](https://claudemaxforeveryone-hue.github.io/fifteen-press/download.html?go)**

That link always gives the newest exe. Double-click it, there is nothing to
install. Older versions are on the [Releases](../../releases) page.

Windows 10 or 11, 64-bit.

### Windows will warn you

The exe is not code-signed, so the first time you open it Windows shows
"Windows protected your PC". Click **More info**, then **Run anyway**.

If your PC has Smart App Control turned on, Windows may block it with no way to
run it. In that case use "Run from source" below.

## What is in it

- **Profile**: your name and a picture (a pattern from the set in any of five colours,
  your first letter, or a picture of your own that stays on your computer), your solo
  rating, both 1v1 ratings, your best times by board and your recent matches. Friends see your name
  and pattern in a room, never an uploaded photo.
- **1v1**: play a friend live on the same scramble. One of you makes a room and sends
  the five letter code or the link, the other joins from the exe or the website. The
  board stays hidden through a countdown, you see each other's board move as you
  solve, and the score carries from round to round. There are eight kinds of round:
  - **Race**: first to solve it wins.
  - **Grief**: a race with sabotage. You earn a charge every few seconds and spend it
    to freeze the other board, spill ink over it, nail one of its tiles down or shove
    it a few moves off course. The four are sized to cost about the same as each other, and
    more on a bigger board, so a charge takes the same bite out of any round.
  - **Optimal**: no speed needed. Find the shortest solution you can before the time
    runs out, with free undo, and see how close you both got to the true shortest.
  - **Fog**: a race where only the tiles next to the gap show their numbers.
  - **Power-ups**: a race with bonus tiles on the board. Bring one home to earn a
    freeze, ink, a nail, a shove or a shield that blocks the next one sent at you. The
    bonus tiles are spread through the solve, never left for the last rows.
  - **Ladder**: a climb through board sizes on one clock, from any size up to any
    larger one (3x3 to 5x5, 4x4 to 8x8 and so on).
  - **Blitz**: one clock, board after board. Whoever has solved the most when the
    time runs out takes the round.
  - **Sabotage**: first you each scramble a board by hand against a short clock, then
    the boards change hands and you race on the one that was made for you.

  Whoever makes the room picks the kind of round, the board (3x3 up to 10x10), a
  match length (single rounds or first to anything up to 50), the countdown, and
  extras: a head start for either side, a time limit, hidden numbers, how fast
  charges arrive, and whether the rounds are rated. Only a plain race on level terms
  changes ratings. One round from the match the board says so, and a match ends on
  a full-window finale. A loss rolls the dice: two times in five it is sat through,
  six seconds for a lost round and ten for a lost match. For that long the whole
  window is the loss, nothing under it can be reached, and closing or reloading only
  brings it back for the time that was left. The other three times in five the next
  round can be readied at once.
  A friend on an older version can join: the room falls back to what their version
  knows (no look time before 5.13, no blitz or sabotage before 5.12, race, grief and optimal on 5.9, a plain
  race on 3x3 to 5x5 on 5.8) until they update.
- **True blind**: a 3x3 on the Blind page. Memorise for a time you pick or type
  (0.01 s up to 10 minutes), then the numbers go dark for good and only the shapes
  move. No home lights, no peeks, no undo, no same scramble again, and it never
  stops by itself: you press Enter when you think it is solved, and a wrong call
  is a DNF. Its records are kept apart.
- **A scramble counts once**: a restart, a retry after a run is over, a daily
  played again or a seed typed again is kept, tagged as a repeat, and never
  counted toward averages, records, ratings or the leaderboard.
- **Options on Play**: one press at the end of the size row opens every option
  on the main screen: look time, hidden numbers, fog, vanish on home, mirror,
  upside down, move budget, time attack, sudden death, marathon, a climb (three
  boards, each a size bigger), big boards, and the training aids. Each is a
  switch, and any number can be on.
- **Look time**: a forced look, in the options on Play and as a room option in
  every kind of 1v1 round but sabotage. The board is shown and every move is held
  for the look: 0.01 s, 0.05 s, 0.1 s, 0.5 s, 1 s, 3 s, or any time you type up to a minute. The
  look is on the clock. Inclusive, the clock then stands at the look until your
  first move, so the time is the look plus the solve. Exclusive, the clock runs
  from the moment the board shows and never stops. When the look ends the
  numbers go dark and the rest is solved blind; no tile lights up for being home.
  A look is counted in frames your screen draws: the whole board is up from the
  first frame, with no animation, and it goes dark in one frame. 0.01 s is one
  frame, and longer looks are the nearest whole number of frames. A timed memo on
  the Blind page works the same way. Give up (G) ends a dark solve and turns the
  numbers back up on the board as you left it.
  On Play these solves are kept with their look, apart from ordinary ones. In
  a room each clock waits for its own first move, the quicker clock takes the
  round, and a clock that has not started starts when the other side finishes. A
  friend on 5.12 gets a plain countdown instead.
- **Harder looks**: 1 ns and 1 µs picks, which are one frame, the least a screen
  can draw. With a look on, Play has a harder row: faint or ghost numbers, the
  board mirrored or upside down while you look, and a mask (made-up numbers for
  0.15 s right after the look, which wipes the after-image). True blind has the
  same, plus a shuffle after the memo: 5 to 40 random moves slide by on the dark
  board, slow, normal or fast, and you solve from where they leave it.
- **Friends**: every device has a friend code. Swap codes or friend links once, and
  after that you see who is online and challenge them with one press.
- **Engines**: eleven engine opponents from 400 to 2500, always there and offline, for
  when nobody is around.
- **Ratings and stats**: an Elo rating against friends and a separate one against
  engines, plus win rate, streaks, times by board size, head to head and the latest
  rounds. Solving alone has a rating too: every clean solve is rated as the engine
  it would have tied on that board, and your solo rating moves toward it with each
  one.
- **Play**: timed solves on several board sizes, keyboard or mouse, a dozen themes.
- **Practice and coach**: a practice mode where a coach shows the best next move.
- **Train**: short drills for the parts of a solve.
- **Solves**: every solve saved, sortable, with a move-by-move review against the
  shortest solution.
- **Stats**: averages, records and charts.
- **Blind**: memorise the scramble, then solve with the numbers hidden. It has free
  play, a 20 level progression, and a trainer for the chain method (a step by step
  lesson, one run of moves for every number with path maps, a random test,
  then full blind solves).
- **Lab, Proofs, Leaders**: a seed lab, optimal solutions for any position, and
  local leaderboards.

The background picture of the lamp theme is not included, see
[web/img/README.md](web/img/README.md).

## Your data

Everything stays on your computer. There is no sign-up, and only 1v1 needs the
internet. Players and solves are saved in the app's own data folder.

1v1 connects the two players directly to each other (WebRTC, through
[PeerJS](https://peerjs.com)). The public PeerJS server introduces the two computers
using the room code, and when a direct line is not possible it relays the moves. As
with any direct connection, each player's computer learns the other's IP address.
What is sent: the name you typed, your friend code, your rating, your moves and your
times. Nothing is stored online, and ratings, results and the friends list are kept on
your own device.

Friends work the same way. While the app is open, and once you have opened 1v1 or
saved a friend, it listens on the PeerJS server under your friend code so friends can
see you are online and challenge you. Anyone who has your friend code can see your
name, your rating and whether you are online. Turn this off in Settings, under 1v1
("Show me online to friends"). Room codes and engines keep working.

## Run from source

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start
```

To build the portable exe yourself (on Windows):

```
npm run dist
```

The result lands in `dist/`.

The app is plain HTML, CSS and JavaScript modules in `web/`, with no build step.
`desktop/` is the small Electron shell around it.

## Credits

- The blind chain method is the one taught in Bobby Mack's video
  [How To Solve a 15 Puzzle Blindfolded](https://www.youtube.com/watch?v=4hRvVgrYwyY).
- Position counts by solution length are from OEIS A089484 (Korf and Schultze, 2005).
- Fonts: see [web/fonts/FONTS.md](web/fonts/FONTS.md).
- 1v1 uses [PeerJS](https://peerjs.com) (MIT), bundled in `web/js/vendor/`.
- Built with [Electron](https://www.electronjs.org).

## Licence

MIT, see [LICENSE](LICENSE). The fonts keep their own licences.
