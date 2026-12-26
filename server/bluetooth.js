import { spawn } from "node:child_process";

// Bluetooth speakers, through BlueZ's `bluetoothctl`. The kiosk plays the
// music itself (Raspotify / librespot) and the Pi's audio goes to whichever
// Bluetooth speaker is connected.

const ADDRESS = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i;
const AUDIO_UUIDS = ["0000110b", "0000110d", "0000111e"]; // Audio Sink, A2DP, Handsfree

export function isAddress(value) {
  return typeof value === "string" && ADDRESS.test(value);
}

// "Device AA:BB:CC:DD:EE:FF Kitchen boombox" lines -> [{ address, name }]
export function parseDeviceList(text) {
  const out = [];
  for (const line of String(text || "").split("\n")) {
    const m = line.match(/Device\s+([0-9A-F:]{17})\s+(.*)$/i);
    if (m) out.push({ address: m[1].toUpperCase(), name: m[2].trim() });
  }
  return out;
}

// `bluetoothctl info` output -> { name, paired, connected, audio }
export function parseInfo(text) {
  const t = String(text || "");
  const field = (key) => (t.match(new RegExp(`^\\s*${key}:\\s*(.+)$`, "mi")) || [])[1]?.trim() || "";
  const uuids = [...t.matchAll(/UUID:.*\(([0-9a-f-]+)\)/gi)].map((m) => m[1].toLowerCase());
  const icon = field("Icon");
  const klass = parseInt(field("Class") || "0", 16) || 0;
  const major = (klass >> 8) & 0x1f; // 1 computer, 2 phone, 4 audio/video, 5 keyboard/mouse, 6 imaging
  const looksAudio =
    /audio|headset|headphone|speaker/i.test(icon) ||
    uuids.some((u) => AUDIO_UUIDS.some((a) => u.startsWith(a))) ||
    major === 0x04;
  // Many speakers don't say what they are until paired, so only leave out
  // things that are clearly something else.
  const clearlyNot = /input|phone|computer|camera|printer|watch/i.test(icon) || [0x01, 0x02, 0x05, 0x06].includes(major);
  const audio = looksAudio || !clearlyNot;
  return {
    known: !/not available/i.test(t),
    name: field("Alias") || field("Name"),
    paired: /^yes$/i.test(field("Paired")),
    connected: /^yes$/i.test(field("Connected")),
    audio
  };
}

function defaultRun(args, { timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    let out = "";
    let child;
    try {
      child = spawn("bluetoothctl", args, { stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ code: -1, out: String(error.message) });
      return;
    }
    const timer = setTimeout(() => { try { child.kill("SIGTERM"); } catch (_e) { /* gone */ } }, timeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("error", (error) => { clearTimeout(timer); resolve({ code: -1, out: String(error.message) }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? -1, out }); });
  });
}

export class BluetoothError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export class Bluetooth {
  constructor({ run = defaultRun, scanSeconds = 10 } = {}) {
    this.run = run;
    this.scanSeconds = scanSeconds;
    this.scanning = null;
  }

  async info(address) {
    const { code, out } = await this.run(["info", address], { timeoutMs: 5000 });
    if (code === -1) throw new BluetoothError("Bluetooth isn't available on this player.", 503);
    return parseInfo(out);
  }

  // Look for classic-Bluetooth devices (speakers) for a few seconds. `scan
  // bredr` skips the Bluetooth LE noise; older BlueZ only knows `scan on`.
  async discover(seconds) {
    const opts = { timeoutMs: (seconds + 5) * 1000 };
    // A fresh Pi often has the Bluetooth radio switched off: searching then
    // finds nothing at all.
    const power = await this.run(["power", "on"], { timeoutMs: 8000 });
    if (power.code === -1) throw new BluetoothError("Bluetooth isn't available on this player.", 503);
    if (/not authorized|access denied/i.test(power.out)) {
      throw new BluetoothError("The player isn't allowed to use Bluetooth yet. Restart the Pi once (the setup added it to the bluetooth group).", 503);
    }
    if (/no default controller|not available/i.test(power.out)) {
      throw new BluetoothError("The Pi's Bluetooth is switched off. Run: sudo rfkill unblock bluetooth, then restart the Pi.", 503);
    }
    let result = await this.run(["--timeout", String(seconds), "scan", "bredr"], opts);
    if (result.code !== -1 && /invalid|usage|unknown/i.test(result.out)) {
      result = await this.run(["--timeout", String(seconds), "scan", "on"], opts);
    }
    if (result.code === -1) throw new BluetoothError("Bluetooth isn't available on this player.", 503);
    if (/failed to start discovery|notready|not ready/i.test(result.out)) {
      throw new BluetoothError("The Pi's Bluetooth didn't start searching. Restart the Pi and try again.", 503);
    }
    return result;
  }

  // Every speaker BlueZ knows about (paired or just seen), audio devices only.
  async list() {
    const { code, out } = await this.run(["devices"], { timeoutMs: 5000 });
    if (code === -1) throw new BluetoothError("Bluetooth isn't available on this player.", 503);
    const devices = parseDeviceList(out);
    const detailed = await Promise.all(devices.map(async (d) => ({ ...d, ...(await this.info(d.address)) })));
    // Passing phones, watches and earbuds' Bluetooth LE beacons usually have no
    // name (BlueZ shows the address instead): leave those out.
    const unnamed = (d) => !d.name || /^([0-9A-F]{2}[-:]){5}[0-9A-F]{2}$/i.test(d.name);
    return detailed
      .filter((d) => d.paired || (d.audio && !unnamed(d)))
      .filter((d) => d.audio)
      .map((d) => ({ address: d.address, name: d.name || d.address, paired: d.paired, connected: d.connected }))
      .sort((a, b) => Number(b.connected) - Number(a.connected) || Number(b.paired) - Number(a.paired) || a.name.localeCompare(b.name));
  }

  // Look for nearby speakers for a few seconds, then list them.
  async scan() {
    if (!this.scanning) {
      this.scanning = this.discover(this.scanSeconds).finally(() => { this.scanning = null; });
    }
    await this.scanning;
    return this.list();
  }

  // Pair (once), trust (so it reconnects by itself) and connect.
  async pair(address) {
    if (!isAddress(address)) throw new BluetoothError("That isn't a Bluetooth address.", 400);
    let before = await this.info(address);
    // BlueZ forgets unpaired speakers ~30 s after a search ends; look again.
    if (!before.known) {
      await this.discover(5);
      before = await this.info(address);
    }
    if (!before.paired) {
      // No --timeout here: with it, bluetoothctl waits out the whole timeout
      // even when pairing succeeds at once. The kill timer covers hangs.
      const { out } = await this.run(["pair", address], { timeoutMs: 30000 });
      const after = await this.info(address);
      if (!after.paired) {
        throw new BluetoothError(
          /not available|not found/i.test(out)
            ? "The speaker went out of reach. Put it in pairing mode again and search."
            : "Pairing didn't work. Put the speaker in pairing mode (it usually flashes) and try again."
        );
      }
    }
    await this.run(["trust", address], { timeoutMs: 5000 });
    return this.connect(address);
  }

  async connect(address) {
    if (!isAddress(address)) throw new BluetoothError("That isn't a Bluetooth address.", 400);
    const now = await this.info(address);
    if (!now.connected) {
      await this.run(["connect", address], { timeoutMs: 20000 });
      const after = await this.info(address);
      if (!after.connected) throw new BluetoothError(`Couldn't connect to ${now.name || "the speaker"}. Check it's switched on and close by.`);
      return { address, name: after.name || now.name || address, paired: true, connected: true };
    }
    return { address, name: now.name || address, paired: now.paired, connected: true };
  }

  async forget(address) {
    if (!isAddress(address)) throw new BluetoothError("That isn't a Bluetooth address.", 400);
    const { code } = await this.run(["remove", address], { timeoutMs: 8000 });
    if (code === -1) throw new BluetoothError("Bluetooth isn't available on this player.", 503);
    if (code !== 0) throw new BluetoothError("Couldn't forget that speaker.");
    return { ok: true };
  }

  // The speaker the Pi is playing through right now, if any.
  async connectedSpeaker() {
    try {
      // One process for the list, then only the connected ones get looked at.
      const { code, out } = await this.run(["devices", "Connected"], { timeoutMs: 5000 });
      if (code !== 0) return null;
      for (const d of parseDeviceList(out)) {
        const info = await this.info(d.address);
        if (info.connected && info.audio) return { address: d.address, name: info.name || d.name, paired: info.paired, connected: true };
      }
      return null;
    } catch (_error) {
      return null;
    }
  }
}
