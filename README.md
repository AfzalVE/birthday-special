# Birthday Celebration

A synchronized birthday surprise for every laptop on the office network. Every laptop shows the same greetings and photo slideshow, with music that stays in sync. Then a cake with a real candle appears, and it goes out when the birthday person blows at the laptop in front of them.

## What you need

- **Node.js 18 or newer** on the laptop that runs the server (`node -v` to check).
- Every laptop on the **same network** (office Wi-Fi or LAN).
- **Internet access**, used for YouTube music, the fonts and the camera face model. If you upload the song instead, music works without internet. Fonts fall back, and detection becomes microphone-only.
- **Chrome or Edge** recommended on every laptop.

## Setup (once)

```bash
cd "Birthday Special"
npm install
npm test          # checks the blow detector and timeline logic
```

## Run it

**Run the server on the birthday laptop** (the one in front of him). This matters: browsers only allow the microphone and camera on a secure page, and `http://localhost` counts as secure.

```bash
# Windows PowerShell
$env:ADMIN_PIN="choose-a-pin"; npm start
# macOS / Linux
ADMIN_PIN=choose-a-pin npm start
```

The console prints three addresses:

| Who | Opens |
|---|---|
| Birthday laptop | `http://localhost:3000/?main` |
| Every other office laptop | `http://<the IP it prints>:3000/` |
| You (admin, from any device) | `http://<IP>:3000/admin`, then enter the PIN |

If Windows asks whether Node.js may use the network, allow **Private networks**, or other laptops will not connect.

Optional URL extras for display laptops: `?name=Reception` names the laptop in the admin list, and `?debug` on the birthday laptop shows live detector readings on screen.

## The day itself

1. **On every laptop**, open the URL, type a name, and click **Join**. That one click is what lets the browser play music; browsers block sound until someone clicks on the page. The laptop goes full screen and shows "Please stand by".
2. **On the birthday laptop**, click Join, then **Allow** microphone and camera. Nothing is recorded or sent anywhere; the audio is analysed in the browser to notice a blow.
3. **In the admin panel**, check the Laptops table. Every laptop should be listed, and the birthday laptop should show `Mic: ready` and `Camera: ready`.
4. Press **Start celebration**. About 2.5 seconds later every laptop starts together: the greetings, then the photos, then the cake.
5. When the cake appears, he blows and the candle goes out on **every** screen at the same time. Then the wish message appears, followed by the final greeting with confetti.
6. *(Optional)* When you're ready, press **Play video on all screens** in the admin panel's **Finale video** card. The video plays full screen, with sound and in sync, on every laptop, and the music fades out meanwhile. When it ends, every screen returns to the final greeting and the music comes back. **Stop video** cancels it early; Pause/Resume work on it too.

**Join without admin sync** (the second button under Join) skips all of this for one laptop: the show starts on that laptop straight away, on its own clock, and ignores the admin's Start, Pause, Stop and video buttons. It still uses the messages, photos and music from the admin panel. The laptop acts as its own birthday laptop: its microphone blows the candle out if allowed (localhost or the Chrome flag only). It never asks for the camera. If nobody blows, the candle goes out by itself 6 seconds after the cake appears. If a finale video is uploaded, a 6-second countdown appears with the final greeting, and then the video plays full screen, otherwise use the corner dot or the `B` key. Reload the page to leave solo mode.

If anything goes wrong with detection, press **Blow out candle** in the admin panel. On the birthday laptop itself, the barely visible dot in the bottom-right corner or the `B` key also works.

## Rehearse first (important)

Laptop microphones vary a lot, so do one rehearsal on the real birthday laptop, in the real room:

1. Admin: **Go to candle**. The first 1.5 seconds measure the room's normal noise, so stay quiet.
2. Watch the **Blow detection** meters in the admin panel while someone blows from where he will sit. Both bars should pass their red marks, and the "held" bar should fill.
3. Then talk loudly and clap near the laptop. The candle must **not** go out.
4. Adjust if needed:
   - Blow doesn't work: lower **Loudness needed** (the default is 22 dB above room level).
   - Talking triggers it: raise **Loudness needed** or **Noise-likeness needed**.
5. **Restart celebration** or **Back to standby** resets everything.

How detection works: a breath on a microphone is loud, sustained, noise-like sound. The detector needs all three at once: loudness well above the room's level, a noise-like spectrum (voices and music are harmonic, so they score low), and about half a second of steady blowing (claps and coughs are too short). While the camera sees pursed lips (MediaPipe face tracking), it accepts a slightly softer blow, and it bends the flame away from his face. While the detector is listening, the birthday laptop plays music at reduced volume so its own speakers don't interfere.

## Customising

Everything is in the admin panel and saved to `data/config.json`:

- **Greeting messages**: one per line. The last one gets the confetti.
- **Photos**: upload any number. They are resized to at most 2560 px in the browser before upload. Add captions, reorder with the arrows, and remove the placeholders.
- **Finale video**: upload one video (MP4 recommended, up to 2 GB) in the **Finale video** card. It only plays when you press **Play video on all screens**. Keep it reasonably sized (1080p, a few hundred MB at most): every laptop streams it from the server over the office Wi-Fi at the same moment. Laptops start buffering it as soon as they open the page, so upload it before the show.
- **Music**: either paste a YouTube link, or **upload a song file** from your computer (MP3, M4A, WAV, OGG, FLAC, up to 150 MB). An uploaded song replaces the YouTube link. It is served from your own server, so it needs no internet, can't be blocked by the video's owner, and stays in sync more tightly. **Remove** goes back to YouTube. "Start at" skips a long intro. Volume and **Mute all** apply to every laptop at once.
- **Candle and final messages.**

Change settings **before** you press Start. Changing messages or photos during a run shifts the timeline for everyone.

## Kiosk mode (optional, no clicking on each laptop)

Chrome can skip the Join click if it is started with autoplay allowed:

```text
chrome.exe --kiosk --autoplay-policy=no-user-gesture-required "http://<IP>:3000/?autojoin&name=Reception"
```

For the birthday laptop, add `--use-fake-ui-for-media-stream` to auto-allow the mic and camera, and open `http://localhost:3000/?main&autojoin`.

If the birthday laptop **cannot** run the server, the mic needs a secure origin. Start Chrome on it with:

```text
chrome.exe --unsafely-treat-insecure-origin-as-secure=http://<server-IP>:3000 --user-data-dir=C:\temp\bday "http://<server-IP>:3000/?main"
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| Admin shows `song blocks embedding` | The video's owner disabled embedding. Upload the song as a file instead, or pick another YouTube upload. |
| Admin shows `music file error` | That browser can't play the format. MP3 plays everywhere. |
| The video doesn't play on a laptop, or shows only black | Use MP4 (H.264): MOV/HEVC files from iPhones often don't play in Chrome. Convert with HandBrake, or export as MP4 "Most compatible". |
| Admin shows `blocked - needs a tap` | That laptop never got a click. Click the "Tap to enable sound" button on it, or use **Reload** in the admin panel and click Join again. |
| Mic shows `needs https/localhost` | The birthday laptop opened the IP address. Use `http://localhost:3000/?main` on the server laptop, or the Chrome flag above. |
| A laptop doesn't appear | Same network? Firewall allowed? Try opening `http://<IP>:3000/` in its browser. |
| Which laptop is which? | Press **Identify** in the admin panel. That laptop shows its name in large text. |
| The wrong laptop runs the candle | Use **Make birthday laptop** on the right row. |

Laptops that join late or lose Wi-Fi briefly catch up on their own. Every screen works out the current moment from a shared, network-corrected clock, so they jump straight to the right message, photo or cake state. Music is re-aligned whenever it drifts more than 0.6 s.

## Project layout

```text
server.js            Express + Socket.IO: show clock, config, uploads, device list
public/timeline.js   The show as a pure function of time (shared by server and browsers)
public/blow.js       Blow-detection signal processing (unit-tested)
public/display.js    Display screen: scenes, cake, music sync, mic/camera
public/admin.*       Admin panel
test/                Detector and timeline tests (npm test)
data/config.json     Your saved settings (created on first save)
public/uploads/      Your uploaded photos
```

Environment variables: `PORT` (default 3000) and `ADMIN_PIN` (default `birthday`; change it, because anyone on the network who knows the PIN can control the show).
