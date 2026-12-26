import React, { useEffect, useState } from "react";
import { Bluetooth, ChevronLeft, Plus, RefreshCw, Wifi } from "lucide-react";
import { DeviceIcon } from "./turntable.jsx";

// "Play on": every Spotify Connect device the account can see. Tap one to
// move the music there. Below them: Spotify speakers found on the Wi-Fi that
// this profile hasn't linked yet (tap for how), and, when the player is set up
// for it, Bluetooth speakers that play through the kiosk.

const TYPE_LABEL = {
  computer: "Computer",
  smartphone: "Phone",
  tablet: "Tablet",
  speaker: "Speaker",
  tv: "TV",
  castaudio: "Cast speaker",
  castvideo: "Cast TV",
  avr: "Receiver",
  stb: "TV box",
  gameconsole: "Games console",
  automobile: "Car"
};

export function DevicePicker({
  devices,
  loading,
  busyId,
  onPick,
  onBack,
  nearby = [],
  kioskPending = null, // { name, speaker }: Bluetooth connected, but this player's Spotify isn't listed
  profileName = "",
  onCheckNearby,
  onRefresh,
  bluetooth = null // { enabled, scan(), pair(address), connect(address) } or null
}) {
  const [screen, setScreen] = useState({ name: "list" });
  const who = profileName || "this account";

  if (screen.name === "kiosk") {
    return (
      <LinkHelp
        speaker={{ name: kioskPending?.name || "this player" }}
        who={who}
        lead={`${kioskPending?.speaker || "Your Bluetooth speaker"} is connected to the player, but Spotify doesn't show the player for ${who === "this account" ? "this account" : who} yet. Link it once from a phone:`}
        onBack={() => setScreen({ name: "list" })}
        onCheck={async () => {
          await onCheckNearby?.();
          setScreen({ name: "list" });
        }}
      />
    );
  }
  if (screen.name === "link") {
    return (
      <LinkHelp
        speaker={screen.speaker}
        who={who}
        onBack={() => setScreen({ name: "list" })}
        onCheck={async () => {
          await onCheckNearby?.();
          setScreen({ name: "list" });
        }}
      />
    );
  }
  if (screen.name === "bluetooth" && bluetooth) {
    return (
      <BluetoothAdd
        bluetooth={bluetooth}
        onBack={() => setScreen({ name: "list" })}
        onDone={() => {
          const then = screen.then;
          setScreen({ name: "list" });
          onRefresh?.();
          // Came from tapping "This player": now that a speaker is connected,
          // move the music there too.
          if (then) onPick({ ...then, bluetooth: true });
        }}
      />
    );
  }

  const pick = (device) => {
    // The kiosk's own player needs a Bluetooth speaker to play through.
    if (device.kiosk && !device.bluetooth && bluetooth) {
      setScreen({ name: "bluetooth", then: device });
      return;
    }
    onPick(device);
  };

  return (
    <div className="profilesScreen devicePicker" role="dialog" aria-modal="true" aria-label="Play on">
      <h1>Play on</h1>
      <div className="deviceList">
        {loading && !devices.length ? <p className="deviceEmpty">Looking for devices…</p> : null}
        {!loading && !devices.length && !nearby.length ? (
          <p className="deviceEmpty">No devices found. Open Spotify on the speaker, computer or phone you want, then try again.</p>
        ) : null}
        {devices.map((device) => {
          const type = String(device.type || "").toLowerCase();
          const kind = TYPE_LABEL[type] || device.type || "Device";
          let name = device.name;
          let status = device.home ? `${kind} · this player's speaker` : kind;
          if (device.kiosk) {
            name = device.bluetooth || "This player";
            status = device.bluetooth ? "Bluetooth · plays through this player" : "Bluetooth · tap to connect a speaker";
          }
          if (device.is_active) status = "Playing now";
          if (busyId === device.id) status = "Moving the music here…";
          return (
            <button
              key={device.id}
              type="button"
              className={`deviceRow ${device.is_active ? "is-active" : ""}`}
              disabled={Boolean(busyId) || device.is_restricted}
              onClick={() => pick(device)}
            >
              <span className="deviceRowIcon">
                {device.kiosk ? <Bluetooth size={32} /> : <DeviceIcon type={device.type} size={34} />}
              </span>
              <span className="deviceRowText">
                <strong>{name}</strong>
                <span>{device.is_restricted ? `${kind} · can't be controlled from here` : status}</span>
              </span>
              {device.is_active ? <span className="deviceRowBars" aria-hidden="true"><i /><i /><i /></span> : null}
            </button>
          );
        })}
        {kioskPending ? (
          <button type="button" className="deviceRow is-found" onClick={() => setScreen({ name: "kiosk" })}>
            <span className="deviceRowIcon"><Bluetooth size={32} /></span>
            <span className="deviceRowText">
              <strong>{kioskPending.speaker}</strong>
              <span>Connected · tap to finish setting up</span>
            </span>
          </button>
        ) : null}
        {nearby.length ? (
          <>
            <p className="deviceSection"><Wifi size={16} /> Found on your Wi-Fi, not linked to {who} yet</p>
            {nearby.map((speaker) => (
              <button
                key={speaker.name}
                type="button"
                className="deviceRow is-found"
                onClick={() => setScreen({ name: "link", speaker })}
              >
                <span className="deviceRowIcon"><DeviceIcon type={speaker.type} size={34} /></span>
                <span className="deviceRowText">
                  <strong>{speaker.name}</strong>
                  <span>Tap to see how to link it</span>
                </span>
              </button>
            ))}
          </>
        ) : null}
      </div>
      <div className="profilesFooter">
        <button type="button" className="profilesBack" onClick={onBack}>
          <ChevronLeft size={26} /> Back
        </button>
        {bluetooth ? (
          <button type="button" className="deviceAdd" onClick={() => setScreen({ name: "bluetooth" })}>
            <Plus size={24} /> Add Bluetooth speaker
          </button>
        ) : (
          <>
            <span className="profilesHint">Not listed? Open Spotify on it first.</span>
            <span className="deviceFooterSpacer" />
          </>
        )}
      </div>
    </div>
  );
}

function LinkHelp({ speaker, who, lead, onBack, onCheck }) {
  const [checking, setChecking] = useState(false);
  return (
    <div className="profilesScreen devicePicker" role="dialog" aria-modal="true" aria-label={`Link ${speaker.name}`}>
      <h1>Link {speaker.name}</h1>
      <div className="deviceHelp">
        <p className="deviceHelpLead">
          {lead || <>It's on your Wi-Fi, but {who === "this account" ? "this Spotify account hasn't" : `${who} hasn't`} played on it from Spotify yet.
          Spotify only lets the player use speakers the account already knows.</>}
        </p>
        <ol>
          <li><b>1</b><span>On a phone or tablet signed in to Spotify as <strong>{who}</strong>, play any song.</span></li>
          <li><b>2</b><span>Tap the speaker icon in Spotify and pick <strong>{speaker.name}</strong>.</span></li>
          <li><b>3</b><span>Come back here and tap Check again: it moves up to the main list.</span></li>
        </ol>
      </div>
      <div className="profilesFooter">
        <button type="button" className="profilesBack" onClick={onBack}>
          <ChevronLeft size={26} /> Back
        </button>
        <button
          type="button"
          className="deviceAdd"
          disabled={checking}
          onClick={async () => {
            setChecking(true);
            try { await onCheck(); } finally { setChecking(false); }
          }}
        >
          <RefreshCw size={22} className={checking ? "is-spinning" : ""} /> {checking ? "Checking…" : "Check again"}
        </button>
      </div>
    </div>
  );
}

function BluetoothAdd({ bluetooth, onBack, onDone }) {
  const [found, setFound] = useState([]);
  const [searching, setSearching] = useState(true);
  const [busy, setBusy] = useState(null); // address being paired/connected
  const [problem, setProblem] = useState("");

  const [round, setRound] = useState(0); // "Search again" bumps this
  useEffect(() => {
    let cancelled = false;
    const search = async () => {
      setProblem("");
      setSearching(true);
      try {
        const list = await bluetooth.scan();
        if (!cancelled) setFound(list || []);
      } catch (error) {
        if (!cancelled) setProblem(error.message);
      } finally {
        if (!cancelled) setSearching(false);
      }
    };
    search();
    return () => { cancelled = true; };
  }, [bluetooth, round]);

  const choose = async (speaker) => {
    setBusy(speaker.address);
    setProblem("");
    try {
      if (speaker.paired) await bluetooth.connect(speaker.address);
      else await bluetooth.pair(speaker.address);
      onDone(speaker);
    } catch (error) {
      setProblem(error.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="profilesScreen devicePicker" role="dialog" aria-modal="true" aria-label="Add Bluetooth speaker">
      <h1>Add Bluetooth speaker</h1>
      <p className="deviceBtTip">
        <Bluetooth size={18} /> {problem || "Put your speaker in pairing mode (hold its Bluetooth button until it flashes). Disconnect it from your phone first."}
      </p>
      <div className="deviceList">
        {found.map((speaker) => {
          const pairing = busy === speaker.address;
          let status = speaker.paired ? "Paired · tap to connect" : "Tap to pair";
          if (speaker.connected) status = "Connected";
          if (pairing) status = speaker.paired ? "Connecting…" : "Pairing…";
          return (
            <button
              key={speaker.address}
              type="button"
              className={`deviceRow ${pairing || speaker.connected ? "is-active" : ""}`}
              disabled={Boolean(busy)}
              onClick={() => (speaker.connected ? onDone(speaker) : choose(speaker))}
            >
              <span className="deviceRowIcon"><Bluetooth size={30} /></span>
              <span className="deviceRowText">
                <strong>{speaker.name}</strong>
                <span>{status}</span>
              </span>
              {pairing ? <span className="deviceSpin" aria-hidden="true" /> : null}
            </button>
          );
        })}
        {searching ? (
          <p className="deviceSearching"><span className="deviceSpin is-small" aria-hidden="true" /> {found.length ? "Still searching…" : "Searching…"}</p>
        ) : null}
        {!searching && !found.length && !problem ? (
          <p className="deviceEmpty">No speakers found. Check yours is flashing (pairing mode) and not connected to a phone, then go back and try again.</p>
        ) : null}
      </div>
      <div className="profilesFooter">
        <button type="button" className="profilesBack" onClick={onBack}>
          <ChevronLeft size={26} /> Back
        </button>
        {searching ? (
          <>
            <span className="profilesHint">Pair once; it reconnects by itself.</span>
            <span className="deviceFooterSpacer" />
          </>
        ) : (
          <button type="button" className="deviceAdd" disabled={Boolean(busy)} onClick={() => setRound((n) => n + 1)}>
            <RefreshCw size={22} /> Search again
          </button>
        )}
      </div>
    </div>
  );
}

export function demoDevices(player, homeName, { bluetooth = false } = {}) {
  const active = player?.device?.name;
  const list = [
    { id: "speaker", name: homeName || "Living-room speaker", type: "Speaker", home: true },
    { id: "pc", name: "Living-room PC", type: "Computer" },
    { id: "phone", name: "Mum's iPhone", type: "Smartphone" }
  ];
  if (bluetooth) list.push({ id: "kiosk", name: "Kiosk 01", type: "Speaker", kiosk: true, bluetooth: null });
  return list.map((d) => ({ ...d, is_active: d.name === active }));
}

export function demoNearby() {
  return [{ name: "Bedroom speaker", type: "Speaker" }];
}

// Pretend Bluetooth for the demo screens.
export function demoBluetooth() {
  const speakers = [
    { address: "AA:BB:CC:00:00:01", name: "Kitchen boombox", paired: false, connected: false },
    { address: "AA:BB:CC:00:00:02", name: "Mini speaker", paired: false, connected: false }
  ];
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  return {
    scan: async () => { await wait(800); return speakers.map((s) => ({ ...s })); },
    pair: async (address) => { await wait(900); const s = speakers.find((x) => x.address === address); Object.assign(s, { paired: true, connected: true }); return s; },
    connect: async (address) => { await wait(500); const s = speakers.find((x) => x.address === address); s.connected = true; return s; }
  };
}
