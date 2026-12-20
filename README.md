# AirDrums

Play drums in the air with real drumsticks. The phone camera tracks your arms and feet
and plays whichever drum you hit.

This repository has two versions:

| Folder | What it is |
|---|---|
| `/` (root) | **Web version** for quick testing. It runs in Safari on iPhone with nothing to install. Served by GitHub Pages. |
| `ios/` | **Native iOS app** (Swift, Apple Vision, AVAudioEngine). Lower delay; needs a Mac or a cloud build to install. See `ios/README.md`. |

## Web version

Open **https://mostafasr99.github.io/airdrums/** on your phone in Safari and tap **Start drumming**.
For full screen, tap Share → **Add to Home Screen** and open it from there.

### Playing
- **Standard right-handed kit** (left-handed in setup): crash, ride, hi-hat, two toms, snare, floor tom,
  cowbell, kick (right foot) and hi-hat pedal (left foot). Lifting the pedal foot while you hit the hi-hat
  plays it open; pressing the pedal plays a "chick" and chokes the open hi-hat.
- **The kit follows you.** Zones are stored relative to your body (hip center and torso length) and move
  with you, so leaning or moving the chair doesn't break the layout. Turn it off in setup to pin the kit to the screen.
- **Stick tips:** by default the strike point sits just past your knuckles, in the direction your hand points.
  For real stick tracking, wrap **bright neon tape** (green, pink or orange) around the last few cm of each stick,
  choose **Track coloured tape** in setup and tap a tip on the screen to teach it the colour.

- **Rock kit look and sound:** a drawn kit (wine-red shells, chrome, bronze cymbals, bass drum with pedals) that you
  aim at: a note plays only when a stick lands on that piece. Sounds are real recorded samples with five loudness
  layers each, with rock EQ and compression, a stereo spread and a little room reverb.
- **Tracking model:** Automatic starts with MediaPipe's accurate (full) pose model and switches to the fast (lite)
  one if body tracking can't keep 22 fps.
- **Built for fast drumming:** body tracking runs in a background worker (`pose-worker.js`), so it never blocks the
  page. Taped stick tips are tracked on every camera frame (up to 60 fps), independent of the body tracker. The
  camera runs at 640×360 under a lightweight overlay. Hit detection is tuned for maximum sensitivity: light smoothing,
  low speed and distance limits, a hit counts as soon as the stick brakes, and the same stick can hit again after 35 ms
  (doubles and rolls). Tracks tolerate dropped frames and big jumps between frames.
- **Show why notes are missed** (setup): labels each stroke that didn't play with the reason, and the corner panel
  counts played and missed strokes over the last 10 seconds. Use it to tune **Sensitivity** (now up to 4×).

### Drum samples
`sounds/` holds the "The Black Pearl" drum kit by Glen MacArthur (Pearl drums, Sabian and Paiste cymbals), taken from
the Hydrogen drum kit collection and licensed under the GNU GPL version 2 (`sounds/LICENSE-GPL-2.txt`). The files were
processed (EQ, compression, level matching) and converted to MP3.

### How it works
| File | What it does |
|---|---|
| `app.js` | Camera, frame loop, hit handling, drawing, setup UI. |
| `pose-worker.js` | MediaPipe Pose Landmarker 1.3.0 in a background worker (falls back to the page if unavailable). |
| `detect.js` | `Slots` follows two sticks (and two feet) by predicted position and by the elbow of the arm each belongs to, ignoring the pose model's left/right labels, which swap when arms cross. Taped tips are assigned one per arm, near that arm's hand. `StrokeTracker` finds hits: a fast downward stroke that brakes or bounces back, travels far enough to rule out jitter, and isn't an impossible jump. Speeds are in torso lengths per second. |
| `sticks.js` | Finds tape-coloured blobs near the hands in a small copy of the frame. |
| `kit.js` | Pieces, the standard layout and the "follow me" transform. |
| `drawkit.js` | Draws the rock kit into the hit areas. |
| `audio.js` | Plays the samples with Web Audio. They still play with the silent switch on (Safari 17+). |

To run it locally: `python3 -m http.server` and open `http://localhost:8000`. The camera only works on
`localhost` or over https.
