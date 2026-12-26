# Spotify Turntable Kiosk

A touch-first Spotify remote for a small Raspberry Pi touchscreen. It shows a spinning record for whatever is playing and controls your Spotify Connect speaker over Wi-Fi (or your computer, or a phone: the controls follow the music). The Pi itself plays no audio.

This is a fork of [MostOriginalIGN/spotify-pi-kiosk](https://github.com/MostOriginalIGN/spotify-pi-kiosk), redesigned for a **5" touchscreen**, with family profiles, Chinese pinyin search, a device picker and a 3D-printable case, and updated for Spotify's 2026 Web API changes. See [What's different in this fork](#whats-different-in-this-fork).

![Now playing: spinning record with the album as the label, the cover across the background, big controls, a draggable progress bar and a volume bar](images/turntable.png)

<p align="center">
  <img src="images/library.png" width="49%" alt="Library with a side rail of square buttons: profile, Library, Search, Speaker and Playing" />
  <img src="images/device-picker.png" width="49%" alt="Play on: your devices, speakers found on your Wi-Fi that aren't linked yet, and Add Bluetooth speaker" />
</p>
<p align="center">
  <img src="images/lyrics-full.png" width="49%" alt="Full-screen lyrics with a bar for Close lyrics, back, pause, next and the progress bar" />
  <img src="images/search-pinyin.png" width="49%" alt="Full-screen search keyboard typing pinyin with Chinese suggestions" />
</p>

> [!WARNING]
> Built with AI, like the original. The server stores Spotify OAuth tokens and listens on localhost only.

## Hardware

Built and tested with (links marked 🔗 are affiliate links: buying through them supports this project at no extra cost to you):
- 🔗 [Raspberry Pi 3B+](https://s.click.aliexpress.com/e/_c3J6HRqz) (1 GB) running Raspberry Pi OS (64-bit, desktop). A 🔗 [Raspberry Pi 4](https://s.click.aliexpress.com/e/_c3IVMuoH) works too and is quicker; note it has micro-HDMI and USB-C ports, and the case was measured around the 3B+.
- 🔗 [5" 1024×600 HDMI capacitive touchscreen](https://s.click.aliexpress.com/e/_c4oh8tff) ("5inch LCD Display-D"), the one the case is made for. Touch goes over USB, so use a **data** cable, not a charge-only one.
  - No 3D printer? 🔗 [This 5" screen](https://s.click.aliexpress.com/e/_c3SNFDDx) is the recommended alternative.
- A Spotify Connect speaker on the same Wi-Fi (a Lenco PlayLink 6)
- Spotify Premium
- Optional: the 3D-printed [vintage-TV case](#case)

The UI is laid out at 800×480 CSS pixels. On a 1024×600 screen, Chromium is started with `--force-device-scale-factor=1.25` so everything keeps its proportions and stays sharp. `update.sh` sets this; for an 800×480 screen run `KIOSK_SCALE=1 ~/spotify-pi-kiosk/update.sh` once.

## Install on a Raspberry Pi

### 1. Set up the SD card with your Wi-Fi

The install below downloads the project, so the Pi needs to be online first. The easiest way is to give it your Wi-Fi details while you make the SD card, so it connects by itself the first time it starts.

1. On a computer, install [Raspberry Pi Imager](https://www.raspberrypi.com/software/) and put the SD card in.
2. Choose your **device** (e.g. Raspberry Pi 3), the **OS** (*Raspberry Pi OS (64-bit)*, the desktop version) and your **SD card**.
3. In the customisation steps, fill in:
   - **Hostname:** a name for the Pi, e.g. `kiosk`. You can then reach it as `kiosk.local`.
   - **Localisation:** your capital city. This also sets the Wi-Fi country, which Wi-Fi needs to work.
   - **User:** a username and password. You'll use these to log in.
   - **Wi-Fi:** your network name and password. Use the **same Wi-Fi as your speaker**.
   - **Remote access:** turn on **SSH** (with a password is fine). This lets you sign in to Spotify from your computer later.
4. Write the card, put it in the Pi and power it on. The first start takes a few minutes.

Already made the card without Wi-Fi? Plug a keyboard and mouse into the Pi once, click the Wi-Fi icon at the top right of the desktop and pick your network.

> On older versions of Imager, these settings are behind **Edit settings** when it asks *"Would you like to apply OS customisation settings?"*.

### 2. Install the player

On the Pi (in a terminal, or over SSH from your computer with `ssh <user>@kiosk.local`):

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
ssh -L 4928:127.0.0.1:4928 <user>@kiosk.local
# then open http://127.0.0.1:4928 on that computer and log in
```

Spotify makes you sign in again about every six months; repeat this step when it does.

**Chinese song titles** need a CJK font on the Pi:

```sh
sudo apt install -y fonts-wqy-microhei
```

### Family profiles

Several people can each use their own Spotify account on the same player, with their own playlists, recently played and recommendations. If you only use one account you can ignore this: your sign-in becomes the only profile, and the avatar button just leads to Shut down.

<p>
  <img src="images/profiles.png" width="49%" alt="Who's listening? Family profiles, each with their own Spotify account" />
  <img src="images/profile-add.png" width="49%" alt="Add a family member screen with three steps and a Waiting for a new sign-in card" />
</p>

**Add a family member**

1. **Allow their account.** Spotify apps in development mode only work for up to 5 people you list. In the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), open your app, go to **User Management**, and add their name and the email of their Spotify account.
2. **Open the sign-in page on a computer** on the same Wi-Fi:
   ```sh
   ssh -L 4928:127.0.0.1:4928 <user>@kiosk.local
   ```
   then open **http://127.0.0.1:4928/add** in a **private/incognito window** (so Spotify doesn't reuse your own login).
3. **They sign in** with their own Spotify account. Their name and picture appear on the player by themselves, and the computer shows "… was added". Adding someone doesn't switch the player to them.

On the player, the **Add** card on "Who's listening?" shows the same steps (with your Pi's user and address filled in) and waits for the new sign-in.

**Switch or remove**
- Tap the avatar at the top of the side rail, then tap a name. The library reloads for that person and a "Now listening as …" message appears.
- Hold a name for about a second to remove it. This only signs them out of the player; their Spotify account isn't touched.

**Shut down** is on the same screen (bottom right). It asks first, then tells you when it's safe to unplug.

**Good to know**
- Each person signs in again about every six months, when Spotify expires their sign-in. Repeat step 2–3 for them; their profile is updated, not duplicated.
- A Wi-Fi speaker only shows up for an account that has connected to it from a Spotify app. If a profile can't see it, the player says so and explains the fix: on a phone signed in as that person, play any song and pick the speaker once. Some speakers stay linked only to the last account that used them, so you may need to repeat this after switching back.
- Profiles are stored in `data/profiles.json` (readable only by the service user). An existing single-account `tokens.json` is moved into the first profile automatically.

### Updating

```sh
~/spotify-pi-kiosk/update.sh
```

### Bluetooth speakers (optional)

Normally the player is only a remote: your Wi-Fi speaker plays the music. To play through a **Bluetooth** speaker instead, the Pi has to play the music itself. Update first, then run the setup once on the Pi:

```sh
~/spotify-pi-kiosk/update.sh
~/spotify-pi-kiosk/deploy/setup-bluetooth.sh
```

It installs [Raspotify](https://github.com/dtcooper/raspotify) (so the Pi shows up in Spotify as a speaker, e.g. "spotifyremote player"), sends its sound to whichever Bluetooth speaker is connected, and adds **Add Bluetooth speaker** to the Play on screen. Reboot once afterwards.

Then:
1. **Link the Pi once from a phone:** open Spotify, tap the speaker icon and pick the Pi's player. It remembers that account. (Spotify doesn't accept the player's own sign-in for this, so a phone has to introduce it once. Another family member can do the same from their phone.)
2. On the player: **Speaker → Add Bluetooth speaker**, put the speaker in pairing mode (and disconnect it from your phone), tap it. You only pair once; it reconnects by itself.

- On a Raspberry Pi 3B+, Wi-Fi and Bluetooth share one radio. If the sound stutters, connect the Pi to your router's **5 GHz** Wi-Fi.
- Raspotify isn't made by Spotify. It needs Premium, and a Spotify update can occasionally break it until Raspotify catches up.

### Lean boot (optional)

```sh
~/spotify-pi-kiosk/deploy/lean-boot.sh lean      # straight into the player
~/spotify-pi-kiosk/deploy/lean-boot.sh desktop   # back to the desktop
sudo reboot
```

## Case

A 3D-printable vintage-TV case for the Pi and screen, with a wedge base that tilts the screen back 15°. The STL files, print settings, screw list and assembly steps are in [`case/`](case/).

![Vintage-TV case](case/images/front.png)

## What's different in this fork

**Now playing: the turntable**
- A vinyl record spinning at 33⅓ rpm, with the album cover as its label and a tonearm that swings on and off with play/pause.
- The cover fills the background, fading to near-black behind the controls. The accent colour and the ring around the record are taken from each cover.
- A big record beside a control column that is always on screen: search, library, device and shuffle (64 px), a 112 px play/pause button with wide back and next buttons below it, and the progress bar.
- **Lyrics.** When a song has lyrics on [LRCLIB](https://lrclib.net), a Lyrics button appears on the record. Tap it and the lyrics scroll in time with the song (tap a line to jump there); untimed lyrics show as a list to scroll. Tap it again for full-screen lyrics with play/pause, skip and the progress bar along the bottom; the screen stays bright while lyrics are showing. Lookups are cached on the Pi, and nothing is shown when a song isn't found.
- Drag or tap the progress bar to jump to any point in the song. It has a tall touch area, so it's easy to grab.
- Vertical volume bar: drag or tap it, or use the big + and − buttons. A drag sends one change when you lift your finger.
- **Plays wherever your music is.** The controls follow whichever device your account is playing on: your speaker, your computer or a phone. When nothing is playing, they go to the speaker you set up. The device's name is shown under the artist, and turns amber when it isn't your speaker.
- **Play on.** Tap **Speaker** in the side rail (or the device name under the artist) to see every Spotify Connect device and move the music to one with a tap. Speakers on your Wi-Fi that the current profile hasn't linked yet are listed too, with how to link them. With the optional [Bluetooth setup](#bluetooth-speakers-optional), you can pair Bluetooth speakers from the same screen.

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
- **Family profiles.** Up to five Spotify accounts on one player; tap the avatar at the top of the side rail to switch who's listening. See [Family profiles](#family-profiles).
- Shut down button on the "Who's listening?" screen, with a confirmation and a "safe to unplug" message.
- Demo mode covers all the new screens, so you can work on the UI without Spotify (`?demo`, `?demo=now`, `?demo=now&on=computer`).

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
| `SPOTIFY_BLUETOOTH_AUDIO` | `1` turns on Bluetooth speakers in Play on (set by `deploy/setup-bluetooth.sh`) |
| `KIOSK_CONNECT_NAME` | The Pi's own Spotify name (Raspotify's `LIBRESPOT_NAME`), set by the Bluetooth setup |

Raspotify support from the original project is still there (see `deploy/`). This fork is set up as a remote for a Wi-Fi speaker; `deploy/setup-bluetooth.sh` adds Raspotify for Bluetooth speakers.

## Credits and license

Original project by [MostOriginalIGN](https://github.com/MostOriginalIGN/spotify-pi-kiosk). Pinyin input uses [pinyin-ime](https://www.npmjs.com/package/pinyin-ime) and its Google Pinyin dictionary.

MIT. See [LICENSE](LICENSE).
