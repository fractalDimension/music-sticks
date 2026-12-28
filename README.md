# Music Sticks

A saber rhythm game for the Meta Quest 2 browser that also plays on a laptop with the mouse. Give it a
song file and it finds the beat, builds a level, and sends the blocks so that each arrives on its beat.

**Play:** https://fractaldimension.github.io/music-sticks/ (once GitHub Pages is on), or open `index.html`.

## Songs

"Add songs" takes music and video files. Only the sound is used. Songs and their levels stay in that
browser on that device; nothing is uploaded. Don't commit songs you have no right to share: this repository is public.

A YouTube link can't be used. YouTube's [developer policies](https://developers.google.com/youtube/terms/developer-policies)
bar downloading videos, separating their sound and playing them hidden, and its player gives a page no sound to analyse.

## Controls

| | Quest 2 | Laptop |
|---|---|---|
| Cut | Swing the saber of the block's colour the way the triangle points | Swipe the mouse through the block |
| Avoid pink bombs | Keep the sabers away | Keep the mouse away |
| Avoid pink walls | Lean or duck | Hold A or D to lean, S to duck |
| Choose | Point with a controller and pull its trigger; scroll the songs with a stick, or hold the trigger and drag | Click |
| Pause, continue | Push a stick in | P or Esc |
| Restart, main menu, other difficulty | Pause, then the button | Pause, then the button |

"You can fail a level" in the main menu is off at first. When it is on, misses, bombs
and walls use up energy, clean cuts bring it back, and the song stops when it is empty.

The level is made again at the start of each round from what the game heard in the song, so a new version changes
the levels of songs you already have, too. Saved are only the song, what was heard, and your best scores.

Levels are best for songs with a clear, steady beat. Songs that speed up and slow down work, less exactly.

## Files

- `moves.js`: the sequences of blocks that levels are chained from, and how arms can move. New ones go in its list.
- `beats.js`: finds the beat and makes levels. `LEVELS` holds everything a difficulty changes.
- `demo.js`: the included song, made of plain waves.
- `songs.js`: reading, remembering and playing songs. `player.time()` is the clock for everything.
- `sky.js`: the sky, stars and hills, which follow how intense the song is.
- `game.js`: the stage, blocks, sabers, menus and headset.
- `vendor/three.min.js`: three.js 0.188.0, bundled as a plain script. There is no build step.

When you change the version, change it in `game.js` and in `index.html`, so that browsers fetch the new files.

Run the tests with `npm test`. For trying things out, add `?auto=1` (laptop: plays by itself),
`?tilt=-20` (headset: tilts the blades, in degrees) or `?scale=1` (headset: smaller picture, if it stutters).
