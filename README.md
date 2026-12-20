# AirDrums

Play drums in the air with real drumsticks. The phone camera tracks your arms and feet
and plays whichever drum you hit.

This repository has two versions:

| Folder | What it is |
|---|---|
| `/` (root) | **Web version** for quick testing. It runs in Safari on iPhone with nothing to install. Served by GitHub Pages. |
| `ios/` | **Native iOS app** (Swift, Apple Vision, AVAudioEngine). Lower delay; needs a Mac or a cloud build to install. See `ios/README.md`. |

## Web version

Open the GitHub Pages link on your phone in Safari and tap **Start drumming**.
For full screen, tap Share → **Add to Home Screen** and open it from there.

- **Tracking:** MediaPipe Pose Landmarker 1.3.0 (`lite` model by default, `full` in setup).
- **Hits:** a fast downward stroke of the stick tip (extended from your forearm) or foot that brakes
  or bounces back. It must travel a minimum distance, which filters out jitter.
  Speeds are measured in torso lengths per second, so how far you sit from the camera doesn't matter.
- **Sound:** drum sounds synthesized with Web Audio. They still play with the iPhone's silent switch on (Safari 17+).
- **Kit:** 8 zones (kick, snare, hi-hat, tom, floor tom, crash, ride, cowbell). Tap the gear → **Fit kit to me**,
  then drag and resize. Your layout and settings are saved in the browser.

Files: `index.html` (layout and styles), `app.js` (everything else).
To run it locally: `python3 -m http.server` and open `http://localhost:8000`. The camera only works on
`localhost` or over https.
