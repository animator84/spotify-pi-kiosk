# Spotify Turntable Kiosk

A touch-first Spotify remote for a small Raspberry Pi touchscreen. It shows a spinning record for whatever is playing and controls a Spotify Connect speaker over Wi-Fi; the Pi itself plays no audio.

This is a fork of [MostOriginalIGN/spotify-pi-kiosk](https://github.com/MostOriginalIGN/spotify-pi-kiosk), redesigned for a **5" touchscreen** and updated for Spotify's 2026 Web API changes. See [What's different in this fork](#whats-different-in-this-fork).

![Now playing: spinning record with the album as the label, the cover across the background, big controls and a volume bar](images/turntable.png)

<p align="center">
  <img src="images/search-pinyin.png" width="49%" alt="Full-screen search keyboard typing pinyin with Chinese suggestions" />
  <img src="images/search-autocomplete.png" width="49%" alt="Search keyboard with autocomplete suggestions" />
</p>
<p align="center">
  <img src="images/library.png" width="49%" alt="Library with large labelled side buttons" />
  <img src="images/playlist.png" width="49%" alt="Playlist page listing every song as a large row" />
</p>

> [!WARNING]
> Built with AI, like the original. The server stores Spotify OAuth tokens and listens on localhost only.

## What's different in this fork

**Now playing: the turntable**
- A vinyl record spinning at 33⅓ rpm, with the album cover as its label and a tonearm that swings on and off with play/pause.
- The cover fills the background, fading to near-black behind the controls. The accent colour and the ring around the record are taken from each cover.
- A big record beside a narrow control column that is always on screen: search, library and shuffle (64 px), a 112 px play/pause button with wide back and next buttons below it, and the progress bar.
- Vertical volume bar: drag or tap it, or use the big + and − buttons. A drag sends one change when you lift your finger.

**Search**
- Full-screen keyboard with big keys (about 70×87 px each), no Shift key, and a 123/ABC toggle.
- **中 / EN key for Hanyu Pinyin input.** Type `zhoujielun` and choose 周杰伦 from the candidate strip. The dictionary (Google Pinyin, via [pinyin-ime](https://www.npmjs.com/package/pinyin-ime)) is only loaded the first time 中 is used.
- Autocomplete strip with recent searches and Spotify artist and song suggestions.
- Hold backspace to keep deleting, first by character and then by word.

**Everywhere else**
- Large, labelled side buttons, and songs shown as big rows with art and a play button.
- Playlist and album pages list every song. Tap one to play the playlist or album from that song.
- Every press shows a colour flash.
- The screen dims by 70% after a minute idle while playing, and goes black after a minute when paused. The first tap only wakes it, so it never presses a button by accident.
- Shut down button (⏻) in the side rail, with a confirmation and a "safe to unplug" message.
- Demo mode covers all the new screens, so you can work on the UI without Spotify (`?demo`, `?demo=now`).

**Spotify 2026 API changes handled**
- Search requests at most 10 results (the new cap).
- Playlist songs read from the new `items`/`item` fields, with paging. Spotify now only shares the songs of playlists you own or collaborate on; for others, the page says so and Play still works.
- Artist pages still load without the removed "top tracks".
- Far fewer requests: the "liked" check is gone, polling slows down when the screen is dimmed or black, the home screen is cached for 10 minutes, and context names fetch only the name.
- Rate limits are respected: after a `429`, nothing is sent to Spotify until `Retry-After` has passed, and background checks don't pop up errors on an idle screen.

**Pi tooling**
- `update.sh`: pull, copy into `/opt/spotify-kiosk` (keeping `.env` and your sign-in), build next to the running version, swap, and restart. A failed build leaves the screen working.
- The pinyin dictionary is served as a static file rather than bundled, so the build fits in a Pi 3B+'s memory.
- Optional lean boot (`deploy/lean-boot.sh lean`): boot straight into the player with [cage](https://github.com/cage-kiosk/cage) instead of the full desktop.

## Hardware

Built and tested with:
- Raspberry Pi 3B+ (1 GB) running Raspberry Pi OS (64-bit, desktop)
- 5" 1024×600 HDMI capacitive touchscreen. Touch goes over USB, so use a **data** cable, not a charge-only one.

The UI is laid out at 800×480 CSS pixels. On a 1024×600 screen, Chromium is started with `--force-device-scale-factor=1.25` so everything keeps its proportions and stays sharp. `update.sh` sets this; for an 800×480 screen run `KIOSK_SCALE=1 ~/spotify-pi-kiosk/update.sh` once.
- A Spotify Connect speaker on the same Wi-Fi (a Lenco PlayLink 6)
- Spotify Premium

## Install on a Raspberry Pi

```sh
git clone https://github.com/animator84/spotify-pi-kiosk.git
cd spotify-pi-kiosk
bash deploy/install-pi.sh
```

The installer asks for your Spotify app's Client ID and Secret, and the **exact name of your speaker** as it appears in the Spotify app (`SPOTIFY_DEVICE_NAME`). In your [Spotify Developer app](https://developer.spotify.com/dashboard), add this redirect URI:

```
http://127.0.0.1:4928/api/auth/callback
```

**Signing in without a keyboard on the Pi.** From another computer on the same network, forward the port over SSH and sign in there:

```sh
ssh -L 4928:127.0.0.1:4928 <user>@<pi-address>
# then open http://127.0.0.1:4928 on that computer and log in
```

Spotify makes you sign in again about every six months; repeat this step when it does.

**Chinese song titles** need a CJK font on the Pi:

```sh
sudo apt install -y fonts-wqy-microhei
```

### Updating

```sh
~/spotify-pi-kiosk/update.sh
```

### Case

A 3D-printable vintage-TV case is in [`case/`](case/).

![Vintage-TV case](case/images/front.png)

### Lean boot (optional)

```sh
~/spotify-pi-kiosk/deploy/lean-boot.sh lean      # straight into the player
~/spotify-pi-kiosk/deploy/lean-boot.sh desktop   # back to the desktop
sudo reboot
```

## Develop on a computer

```sh
cp .env.example .env    # add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET
npm install
npm run dev
```

Open http://127.0.0.1:5173 in a window sized 800×480. To work without Spotify credentials (and without using any of your API allowance), use `http://127.0.0.1:5173/?demo` for the library or `?demo=now` for the turntable.

## Config

See `.env.example`.

| Variable | Notes |
|----------|--------|
| `HOST` | Default `127.0.0.1` (local only) |
| `PORT` | Default `4928` |
| `SPOTIFY_DEVICE_NAME` | The speaker to play on, as shown in the Spotify app |
| `DEVICE_HINT_ENABLED` | `0` hides the "open Spotify on your phone" overlay |
| `DEVICE_HINT_INTERVAL_MS` | Default `300000` (5 min) |
| `SPOTIFY_SYNC_CONNECT_TOKEN` | Set to `1` for librespot/Raspotify token file sync |
| `SPOTIFY_CONNECT_TOKEN_PATH` | Where to write the token (set by the installer when Raspotify is enabled) |

Raspotify support from the original project is still there (see `deploy/`), but this fork is set up as a remote for a Wi-Fi speaker.

## Credits and license

Original project by [MostOriginalIGN](https://github.com/MostOriginalIGN/spotify-pi-kiosk). Pinyin input uses [pinyin-ime](https://www.npmjs.com/package/pinyin-ime) and its Google Pinyin dictionary.

MIT. See [LICENSE](LICENSE).
