import { describe, expect, it, vi } from "vitest";
import { Bluetooth, isAddress, parseDeviceList, parseInfo } from "./bluetooth.js";

const SPEAKER = "AA:BB:CC:DD:EE:01";
const MOUSE = "AA:BB:CC:DD:EE:02";

const infoText = ({ name, paired = false, connected = false, audio = true }) => `Device ${SPEAKER} (public)
\tName: ${name}
\tAlias: ${name}
\tClass: ${audio ? "0x00240414" : "0x00002580"}
\tIcon: ${audio ? "audio-card" : "input-mouse"}
\tPaired: ${paired ? "yes" : "no"}
\tTrusted: no
\tConnected: ${connected ? "yes" : "no"}
${audio ? "\tUUID: Audio Sink                (0000110b-0000-1000-8000-00805f9b34fb)" : ""}`;

// A fake bluetoothctl that keeps state, so pair/connect change what info says.
function fakeBluez() {
  const state = {
    [SPEAKER]: { name: "Kitchen boombox", paired: false, connected: false, audio: true },
    [MOUSE]: { name: "Mouse", paired: false, connected: false, audio: false }
  };
  const run = vi.fn(async (args) => {
    const cmd = args[0] === "--timeout" ? args[2] : args[0];
    const addr = args[args.length - 1];
    if (cmd === "devices") {
      const only = args[1] === "Connected" ? Object.entries(state).filter(([, d]) => d.connected) : Object.entries(state);
      return { code: 0, out: only.map(([a, d]) => `Device ${a} ${d.name}`).join("\n") };
    }
    if (cmd === "info") return state[addr] ? { code: 0, out: infoText(state[addr]) } : { code: 1, out: `Device ${addr} not available` };
    if (cmd === "scan") return { code: 0, out: "Discovery started" };
    if (cmd === "pair") { state[addr].paired = true; return { code: 0, out: "Pairing successful" }; }
    if (cmd === "connect") { state[addr].connected = true; return { code: 0, out: "Connection successful" }; }
    return { code: 0, out: "" };
  });
  return { run, state };
}

describe("parsing", () => {
  it("reads device lists and info", () => {
    expect(parseDeviceList(`Device ${SPEAKER} Kitchen boombox\nnoise\n`)).toEqual([{ address: SPEAKER, name: "Kitchen boombox" }]);
    expect(parseInfo(infoText({ name: "Kitchen boombox", paired: true }))).toEqual({ known: true, name: "Kitchen boombox", paired: true, connected: false, audio: true });
    expect(parseInfo(`Device ${SPEAKER} not available`).known).toBe(false);
    expect(parseInfo(infoText({ name: "Mouse", audio: false })).audio).toBe(false);
  });

  it("only accepts real addresses (nothing that could reach a shell)", () => {
    expect(isAddress(SPEAKER)).toBe(true);
    expect(isAddress("AA:BB:CC:DD:EE:01;id")).toBe(false);
    expect(isAddress([SPEAKER])).toBe(false);
  });
});

describe("Bluetooth", () => {
  it("lists only speakers (not a mouse)", async () => {
    const { run } = fakeBluez();
    const bt = new Bluetooth({ run });
    expect(await bt.scan()).toEqual([{ address: SPEAKER, name: "Kitchen boombox", paired: false, connected: false }]);
  });

  it("pairs, trusts and connects", async () => {
    const { run } = fakeBluez();
    const bt = new Bluetooth({ run });
    expect(await bt.pair(SPEAKER)).toEqual({ address: SPEAKER, name: "Kitchen boombox", paired: true, connected: true });
    const cmds = run.mock.calls.map(([args]) => (args[0] === "--timeout" ? args[2] : args[0]));
    expect(cmds).toEqual(expect.arrayContaining(["pair", "trust", "connect"]));
    expect(cmds.indexOf("trust")).toBeGreaterThan(cmds.indexOf("pair"));
  });

  it("explains when pairing fails", async () => {
    const { run, state } = fakeBluez();
    run.mockImplementation(async (args) => {
      const cmd = args[0] === "--timeout" ? args[2] : args[0];
      if (cmd === "info") return { code: 0, out: infoText(state[SPEAKER]) };
      return { code: 1, out: "Failed to pair: org.bluez.Error.AuthenticationFailed" };
    });
    await expect(new Bluetooth({ run }).pair(SPEAKER)).rejects.toThrow(/pairing mode/);
  });

  it("says so when the Pi has no Bluetooth tools", async () => {
    const bt = new Bluetooth({ run: async () => ({ code: -1, out: "spawn bluetoothctl ENOENT" }) });
    await expect(bt.list()).rejects.toThrow(/isn't available/);
  });

  it("refuses bad addresses before running anything", async () => {
    const { run } = fakeBluez();
    await expect(new Bluetooth({ run }).pair("nope")).rejects.toThrow(/address/);
    expect(run).not.toHaveBeenCalled();
  });

  it("pairs without --timeout (it would wait out the whole timeout even on success)", async () => {
    const { run } = fakeBluez();
    await new Bluetooth({ run }).pair(SPEAKER);
    for (const [args] of run.mock.calls) {
      if (args.includes("pair") || args.includes("connect")) expect(args).not.toContain("--timeout");
    }
  });

  it("searches again when BlueZ has forgotten the speaker", async () => {
    const { run: base, state } = fakeBluez();
    const saved = state[SPEAKER];
    delete state[SPEAKER];
    const run = vi.fn(async (args) => {
      if (args.includes("scan")) state[SPEAKER] = saved; // the search finds it again
      return base(args);
    });
    expect((await new Bluetooth({ run }).pair(SPEAKER)).connected).toBe(true);
    expect(run.mock.calls.some(([args]) => args.includes("scan"))).toBe(true);
  });

  it("doesn't list a paired keyboard or phone as a speaker", async () => {
    const { run, state } = fakeBluez();
    state[MOUSE].paired = true;
    expect((await new Bluetooth({ run }).list()).map((d) => d.name)).toEqual(["Kitchen boombox"]);
  });

  it("reports missing Bluetooth tools on pair, connect and forget", async () => {
    const bt = new Bluetooth({ run: async () => ({ code: -1, out: "spawn bluetoothctl ENOENT" }) });
    await expect(bt.pair(SPEAKER)).rejects.toMatchObject({ status: 503 });
    await expect(bt.connect(SPEAKER)).rejects.toMatchObject({ status: 503 });
    await expect(bt.forget(SPEAKER)).rejects.toMatchObject({ status: 503 });
  });

  it("finds the connected speaker with one list command", async () => {
    const { run, state } = fakeBluez();
    state[SPEAKER].connected = true;
    expect((await new Bluetooth({ run }).connectedSpeaker()).name).toBe("Kitchen boombox");
    expect(run.mock.calls.filter(([args]) => args[0] === "devices")).toEqual([[["devices", "Connected"], expect.anything()]]);
  });

  it("switches the radio on before searching", async () => {
    const { run } = fakeBluez();
    await new Bluetooth({ run }).scan();
    const cmds = run.mock.calls.map(([args]) => args.join(" "));
    expect(cmds.findIndex((c) => c === "power on")).toBeLessThan(cmds.findIndex((c) => c.includes("scan")));
  });

  it("explains when the search can't start", async () => {
    const { run: base } = fakeBluez();
    const run = vi.fn(async (args) => (args.includes("scan") ? { code: 1, out: "Failed to start discovery: org.bluez.Error.NotReady" } : base(args)));
    await expect(new Bluetooth({ run }).scan()).rejects.toThrow(/didn't start searching/);
  });

  it("lists a speaker that hasn't said what it is yet, but not a phone", () => {
    expect(parseInfo(`Device ${SPEAKER} (public)\n\tName: Party speaker\n\tPaired: no\n\tConnected: no`).audio).toBe(true);
    expect(parseInfo(`Device ${SPEAKER} (public)\n\tName: Phone\n\tIcon: phone\n\tClass: 0x005a020c`).audio).toBe(false);
  });

  it("leaves out nameless passers-by", async () => {
    const { run: base, state } = fakeBluez();
    state["4A:11:22:33:44:55"] = { name: "4A-11-22-33-44-55", paired: false, connected: false, audio: true };
    const run = vi.fn(base);
    expect((await new Bluetooth({ run }).list()).map((d) => d.name)).toEqual(["Kitchen boombox"]);
  });
});
