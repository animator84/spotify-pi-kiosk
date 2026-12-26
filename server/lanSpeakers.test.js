import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { LanSpeakerFinder, collectServices, unlinkedSpeakers } from "./lanSpeakers.js";

const SERVICE = "_spotify-connect._tcp.local";
const answerPacket = {
  answers: [{ type: "PTR", name: SERVICE, data: `Bedroom\\032speaker.${SERVICE}` }],
  additionals: [
    { type: "SRV", name: `Bedroom\\032speaker.${SERVICE}`, data: { target: "bedroom.local", port: 4070 } },
    { type: "TXT", name: `Bedroom\\032speaker.${SERVICE}`, data: [Buffer.from("VERSION=1.0"), Buffer.from("CPath=/zc")] },
    { type: "A", name: "bedroom.local", data: "192.168.1.40" }
  ]
};

function fakeMdns(packets) {
  const mdns = new EventEmitter();
  mdns.query = vi.fn(() => { for (const p of packets) setTimeout(() => mdns.emit("response", p), 1); });
  mdns.destroy = vi.fn();
  return mdns;
}

describe("collectServices", () => {
  it("reads name, address, port and path from mDNS answers", () => {
    expect(collectServices([answerPacket])).toEqual([
      { instance: `Bedroom\\032speaker.${SERVICE}`, label: "Bedroom speaker", address: "192.168.1.40", port: 4070, path: "/zc" }
    ]);
  });
});

describe("LanSpeakerFinder", () => {
  it("asks each speaker for its Spotify name", async () => {
    const fetchImpl = vi.fn(async (url) => {
      expect(url).toBe("http://192.168.1.40:4070/zc?action=getInfo");
      return { ok: true, json: async () => ({ remoteName: "Bedroom Speaker", deviceType: "SPEAKER" }) };
    });
    const finder = new LanSpeakerFinder({ mdnsFactory: () => fakeMdns([answerPacket]), fetchImpl, scanMs: 20 });
    expect(await finder.find()).toEqual([{ name: "Bedroom Speaker", type: "SPEAKER", address: "192.168.1.40" }]);
  });

  it("falls back to the announced name when the speaker doesn't answer", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("timeout"); });
    const finder = new LanSpeakerFinder({ mdnsFactory: () => fakeMdns([answerPacket, answerPacket]), fetchImpl, scanMs: 20 });
    expect(await finder.find()).toEqual([{ name: "Bedroom speaker", type: "Speaker", address: "192.168.1.40" }]);
  });

  it("finds nothing (instead of failing) when multicast isn't available", async () => {
    const finder = new LanSpeakerFinder({ mdnsFactory: () => { throw new Error("EADDRINUSE"); }, scanMs: 20 });
    expect(await finder.find()).toEqual([]);
  });

  it("reuses a recent scan", async () => {
    const factory = vi.fn(() => fakeMdns([answerPacket]));
    const finder = new LanSpeakerFinder({ mdnsFactory: factory, fetchImpl: null, scanMs: 20 });
    await finder.find();
    await finder.find();
    expect(factory).toHaveBeenCalledTimes(1);
    await finder.find({ fresh: true });
    expect(factory).toHaveBeenCalledTimes(2);
  });
});

describe("unlinkedSpeakers", () => {
  it("keeps only speakers the account can't see (and not the kiosk itself)", () => {
    const lan = [{ name: "Bedroom Speaker" }, { name: "Living-room speaker" }, { name: "Kiosk 01" }];
    const account = [{ name: "living-room  speaker" }];
    expect(unlinkedSpeakers(lan, account, { exclude: ["Kiosk 01"] })).toEqual([{ name: "Bedroom Speaker" }]);
  });
});
