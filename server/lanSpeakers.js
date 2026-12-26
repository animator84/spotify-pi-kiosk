import multicastDns from "multicast-dns";

// Finds Spotify Connect speakers on the local Wi-Fi (they announce themselves
// over mDNS as _spotify-connect._tcp), then asks each one for its name.
// Spotify's Web API only lists speakers an account has already used, so this
// is how the player can say "Bedroom speaker is on your Wi-Fi, but this
// profile hasn't linked it yet".

const SERVICE = "_spotify-connect._tcp.local";
const DEFAULT_SCAN_MS = 2500;
const INFO_TIMEOUT_MS = 2000;
const CACHE_MS = 30000;

export function normalizeName(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function txtValue(data, key) {
  const items = Array.isArray(data) ? data : [data];
  for (const item of items) {
    const text = Buffer.isBuffer(item) ? item.toString("utf8") : String(item || "");
    const eq = text.indexOf("=");
    if (eq > 0 && text.slice(0, eq).toLowerCase() === key) return text.slice(eq + 1);
  }
  return "";
}

// Collects the speakers mentioned in mDNS answers. Exported for tests.
export function collectServices(packets) {
  const services = new Map(); // instance name -> { name, target, port, path }
  const hosts = new Map(); // host name -> IPv4 address
  for (const packet of packets) {
    const records = [...(packet.answers || []), ...(packet.additionals || [])];
    for (const r of records) {
      if (r.type === "PTR" && r.name === SERVICE && r.data) {
        if (!services.has(r.data)) services.set(r.data, { instance: r.data });
      }
    }
    for (const r of records) {
      if (r.type === "SRV" && r.name?.endsWith(`.${SERVICE}`)) {
        const s = services.get(r.name) || { instance: r.name };
        s.target = r.data?.target;
        s.port = r.data?.port;
        services.set(r.name, s);
      } else if (r.type === "TXT" && r.name?.endsWith(`.${SERVICE}`)) {
        const s = services.get(r.name) || { instance: r.name };
        s.path = txtValue(r.data, "cpath") || "/";
        services.set(r.name, s);
      } else if (r.type === "A" && r.data) {
        hosts.set(r.name, r.data);
      }
    }
  }
  const out = [];
  for (const s of services.values()) {
    const address = s.target ? hosts.get(s.target) : undefined;
    const label = s.instance.slice(0, -(SERVICE.length + 1)).replace(/\\032/g, " ").replace(/\\(.)/g, "$1");
    out.push({ instance: s.instance, label, address, port: s.port, path: s.path || "/" });
  }
  return out;
}

export class LanSpeakerFinder {
  constructor({ mdnsFactory = () => multicastDns(), fetchImpl = globalThis.fetch, scanMs = DEFAULT_SCAN_MS, now = () => Date.now() } = {}) {
    this.mdnsFactory = mdnsFactory;
    this.fetchImpl = fetchImpl;
    this.scanMs = scanMs;
    this.now = now;
    this.cache = null; // { at, speakers }
    this.pending = null;
  }

  // Speakers found on the network: [{ name, type, address }]. Cached briefly so
  // opening Play on twice doesn't flood the network.
  async find({ fresh = false } = {}) {
    if (!fresh && this.cache && this.now() - this.cache.at < CACHE_MS) return this.cache.speakers;
    if (!this.pending) {
      this.pending = this.scan()
        .then((speakers) => {
          this.cache = { at: this.now(), speakers };
          return speakers;
        })
        .finally(() => { this.pending = null; });
    }
    return this.pending;
  }

  async scan() {
    let mdns;
    try {
      mdns = this.mdnsFactory();
    } catch (_error) {
      return [];
    }
    const packets = [];
    const onResponse = (packet) => packets.push(packet);
    mdns.on("response", onResponse);
    mdns.on("error", () => {});
    try {
      mdns.query({ questions: [{ name: SERVICE, type: "PTR" }] });
      // Ask again halfway: some speakers miss the first query.
      await new Promise((resolve) => setTimeout(resolve, this.scanMs / 2));
      mdns.query({ questions: [{ name: SERVICE, type: "PTR" }] });
      await new Promise((resolve) => setTimeout(resolve, this.scanMs / 2));
    } catch (_error) {
      // A network without multicast just finds nothing.
    } finally {
      mdns.removeListener?.("response", onResponse);
      try { mdns.destroy(); } catch (_error) { /* already closed */ }
    }
    const services = collectServices(packets);
    const speakers = await Promise.all(services.map((s) => this.describe(s)));
    const seen = new Set();
    return speakers.filter((s) => {
      const key = normalizeName(s.name);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // Ask the speaker for its Spotify name (the name the Spotify app shows). Falls
  // back to the name it announced.
  async describe(service) {
    const base = { name: service.label, type: "Speaker", address: service.address || null };
    if (!service.address || !service.port || !this.fetchImpl) return base;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), INFO_TIMEOUT_MS);
    try {
      const path = service.path.startsWith("/") ? service.path : `/${service.path}`;
      const res = await this.fetchImpl(`http://${service.address}:${service.port}${path}?action=getInfo`, { signal: controller.signal });
      if (!res.ok) return base;
      const info = await res.json();
      return {
        name: String(info?.remoteName || service.label),
        type: String(info?.deviceType || "Speaker"),
        address: service.address
      };
    } catch (_error) {
      return base;
    } finally {
      clearTimeout(timer);
    }
  }
}

// Speakers on the network that this account can't see yet.
export function unlinkedSpeakers(lanSpeakers, accountDevices, { exclude = [] } = {}) {
  const known = new Set([...accountDevices.map((d) => normalizeName(d.name)), ...exclude.map(normalizeName)]);
  return lanSpeakers.filter((s) => !known.has(normalizeName(s.name)));
}
