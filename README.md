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
- **Stick tips:** by default the app guesses each tip from your forearm and the angle of your hand.
  For real stick tracking, wrap **bright neon tape** (green, pink or orange) around the last few cm of each stick,
  choose **Track coloured tape** in setup and tap a tip on the screen to teach it the colour.

### How it works
| File | What it does |
|---|---|
| `app.js` | Camera, MediaPipe Pose Landmarker 1.3.0, drawing, setup UI. |
| `detect.js` | `Slots` follows two sticks (and two feet) by predicted position, ignoring the pose model's left/right labels, which swap when arms cross. `StrokeTracker` finds hits: a fast downward stroke that brakes or bounces back, travels far enough to rule out jitter, and isn't an impossible jump. Speeds are in torso lengths per second. |
| `sticks.js` | Finds tape-coloured blobs near the hands in a small copy of the frame. |
| `kit.js` | Pieces, the standard layout and the "follow me" transform. |
| `audio.js` | Synthesized drum sounds with Web Audio. They still play with the silent switch on (Safari 17+). |

To run it locally: `python3 -m http.server` and open `http://localhost:8000`. The camera only works on
`localhost` or over https.
