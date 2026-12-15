# JARVIS HUD

A hand-tracking HUD that runs in your browser. Your laptop camera follows your hand, and you control the screen with gestures, no mouse needed.

Built by Vikas Kapuganti.

![JARVIS HUD in demo mode](screenshot.jpg)

## What you can do

| Gesture | What happens |
|---|---|
| Pinch (thumb and index finger together) on a panel | Grab it and move it around |
| Let go while moving | The panel flies across the screen and bounces off the edges |
| Quick pinch on a panel | Open or close it |
| Quick pinch on the core | Change its shape: globe, reactor, lattice |
| Open palm over the core | Spin it with your hand |
| Pinch with both hands | Resize and turn the core |
| Make a fist, hold it, then open your hand | Fire a pulse that pushes the panels away |
| Fast sideways swipe with an open palm | Change the colour: arc blue, plasma green, solar gold |

## Powers

Powers are on when you start. Press P, or say "power up" and "power down" if you turned the voice switch on, to switch them on and off. With powers off, the gestures above still work.

| Power | Gesture | What happens |
|---|---|---|
| Ground smash | Slam a fist down fast | The floor cracks, a shockwave runs along it and the panels jump |
| Energy blast | Push an open palm toward the camera | A glowing orb flies out and knocks the panels back |
| Scatter | Snap your fingers | Sparks burst out and any open portals close |
| Force field | Pull two open hands apart | A hex shield stretches between your hands and bounces things off it |
| Portal | Point and draw a circle in the air | A spinning portal opens and pulls in nearby sparks |
| Levitate | Raise an open palm slowly | Debris rises off the floor and floats; lower your palm to drop it |
| Laser | Point one finger | A beam with a trail fires from your fingertip and pushes panels it hits |

How the gestures are kept apart: a fist held still charges the pulse, a fist slammed down is a smash. Two hands that pinch resize the core, two open hands make the force field. Swipe is paused while the force field is up.

The panels show live readings from your hand: speed, grip, how open your hand is, a motion graph, a radar of your fingertips, and a countdown to Avengers: Doomsday in India (17 Dec 2026).

Keys: H hides the hints, M turns sound off, F full screen, T changes colour, R puts the panels back and clears the powers, P turns powers on or off, V turns the voice switch on or off.

No camera? Press "Try without a camera". The mouse becomes your hand: click to pinch, right-click or hold Space for a fist, hold Shift for a second hand. On a phone, touch with one or two fingers. In this mode G does a ground smash, E an energy blast, S a scatter, and holding L fires the laser.

## Run it

- **On GitHub Pages:** in the repo, open Settings, then Pages, choose the main branch and the root folder, and save. The page opens at `https://<your-username>.github.io/jarvis-hud/`.
- **On your computer:** in this folder run `python3 -m http.server 8000` and open `http://localhost:8000`. Chrome on a laptop works best.

The camera only works on an https page or on localhost.

## Privacy

The video never leaves your device. Hand tracking runs inside the browser. Nothing is recorded, stored or uploaded. Only your chosen name is kept in your own browser so Jarvis can greet you.

The voice switch is off unless you tick it on the start screen. It uses the browser's speech service, and in Chrome that sends your voice to Google to turn it into text. If the browser has no speech service or you say no to the microphone, it turns itself off and everything else keeps working.

## How it works

- Hand tracking: Google MediaPipe Hand Landmarker (tasks-vision 1.4.0, loaded from jsDelivr) finds 21 points on each hand, up to two hands.
- `gestures.js` turns those points into pinch, fist, open palm, swipe, point, snap, push, slam and circle, with smoothing so it does not flicker.
- `app.js` draws the HUD on a canvas and moves the panels, with simple physics for throwing, plus the power effects.
- Sound effects are made in the browser with the Web Audio API, and the greeting uses the browser's own voice.

Fan project. Not affiliated with Marvel or Disney.
