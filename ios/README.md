# AirDrums

Play drums in the air with real drumsticks. Your iPhone watches your body through the
camera, works out which drum you hit, and plays the sound through the speaker or headphones.

## Build and run

You need a Mac with **Xcode 15 or later** and an **iPhone running iOS 17 or later**.
The camera doesn't work in the Simulator, so you must use a real phone.

```bash
brew install xcodegen      # one-time
cd AirDrums
xcodegen generate          # creates AirDrums.xcodeproj from project.yml
open AirDrums.xcodeproj
```

In Xcode: select the **AirDrums** target → *Signing & Capabilities* → pick your Team
(a free Apple ID works). Change the bundle ID if Xcode asks. Plug in your phone and press Run.

## How to play

1. Put the phone in **landscape**, about 2–3 m away, at chest height, facing you
   (a tripod or a stack of books works). Your whole body, including your feet, should be in frame.
2. Sit on a chair or stool like you're at a kit.
3. Tap the **sliders button** (top right) → **Fit kit to me**. The drums arrange themselves around you.
4. Drag zones to move them and use the corner handle to resize. Tap ✓ when you're done.
5. Play. Hands hit the upper drums; a foot tap (heel up, heel down) inside the red **Kick** zone plays the bass drum.

Tips: use **wired or USB‑C headphones**, because Bluetooth adds 150–250 ms of delay.
Good, even lighting and clothes that stand out from the background help the tracking.
The coloured dots on your hands show where the app thinks your stick tips are.

## How it works

```
Camera (60 fps, 720p) ─▶ Vision body pose ─▶ Stroke detector ─▶ Zone lookup ─▶ AVAudioEngine
   CameraManager           PoseDetector        HitDetector        DrumKit        DrumAudioEngine
```

| Step | What it does |
|---|---|
| **Pose** | `VNDetectHumanBodyPoseRequest` finds 19 joints per frame. The **stick tip** is estimated by extending the elbow→wrist line past the wrist; feet use the ankle. |
| **Strokes** | For each limb it tracks downward speed in *torso lengths per second*, so the distance from the camera doesn't matter. A **hit** is a fast downward stroke that brakes hard or reverses (the bounce), travels far enough to rule out jitter, and isn't too soon after the last hit. Peak speed sets the volume. |
| **Zones** | The hit lands on the zone that holds the lowest point of the stroke. Hands can only play hand zones and feet only foot zones, so left/right labels never matter. |
| **Audio** | Every piece has 4 pre-attached player nodes with pre-rendered buffers, so a hit only schedules a buffer, straight from the video thread. Sounds are synthesized in `DrumSynth.swift` for now. |

The HUD (top left) shows the frame rate and how long Vision takes per frame. Watch these when tuning.

### Tuning knobs
- `HitDetector`: `handStartSpeed`, `footStartSpeed`, `handMinTravel`, `footMinTravel`, max speeds; plus the sensitivity slider in the app.
- `PoseDetector.stickExtension`: how far the stick tip sits past the wrist.
- `KitLayout.spots`: the default kit arrangement relative to your body.

## Known limits of this first version

- **Latency** is the big one. Camera exposure, Vision, detecting the bounce (at least 1 frame
  after impact) and audio output add up to roughly **60–100 ms**. Drummers start to notice
  delay at about 20–30 ms. It's usable for learning patterns, but it won't feel like a real kit yet.
- 2D only: the app can't tell a drum near you from one further away at the same screen spot.
- The stick tip is a guess from the forearm angle; flicking just the wrist is hard to see.
- The hi-hat is always closed (there's no pedal yet).

## Roadmap

**Phase 1 — MVP (this version)**
Camera + body pose, stroke detection, 8 zones you can edit, synthesized sounds, auto-fit kit.

**Phase 2 — Accuracy**
- Track the **real stick tips**: bright tape or a coloured cap on each tip, found with fast colour tracking (or a small custom Core ML model). This is the single biggest accuracy gain.
- A kit that follows you: store zones relative to your body, so leaning or shifting doesn't break it.
- Depth: try `VNDetectHumanBodyPose3DRequest` / LiDAR to separate near and far drums (crash vs ride, tom vs snare).
- Calibration: "hit each drum 3 times" to learn your personal zones and stroke speeds.

**Phase 3 — Latency**
- **Predictive triggering**: project the stick path forward and fire *at* the predicted impact, not after the bounce (saves 15–30 ms).
- **Hybrid mic + camera**: play on a practice pad or a pillow. The microphone hears the hit with near-zero delay (*when*), and the camera decides *which drum*. This is probably the best way to get pro-level feel.
- Lower the camera resolution and run the model on the Neural Engine; use 120 fps where the hardware allows.

**Phase 4 — Sound**
- Real recorded sample kits (rock, jazz, electronic) with several samples per velocity level.
- Open/closed hi-hat from the left-foot height, cymbal chokes, rimshots and ghost notes.
- Kit presets and left-handed layout.

**Phase 5 — Practice tools**
- Metronome, recording and playback, play-along with songs.
- Timing accuracy scoring (early/late per hit), lessons and rudiments.
- MIDI out, so you can drive GarageBand or a DAW.
