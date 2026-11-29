import React from "react";
import { ChevronLeft } from "lucide-react";
import { DeviceIcon } from "./turntable.jsx";

// "Play on": every Spotify Connect device the account can see. Tap one to
// move the music there.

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

export function DevicePicker({ devices, loading, busyId, onPick, onBack }) {
  return (
    <div className="profilesScreen devicePicker" role="dialog" aria-modal="true" aria-label="Play on">
      <h1>Play on</h1>
      <div className="deviceList">
        {loading && !devices.length ? <p className="deviceEmpty">Looking for devices…</p> : null}
        {!loading && !devices.length ? (
          <p className="deviceEmpty">No devices found. Open Spotify on the speaker, computer or phone you want, then try again.</p>
        ) : null}
        {devices.map((device) => {
          const type = String(device.type || "").toLowerCase();
          const kind = TYPE_LABEL[type] || device.type || "Device";
          let status = device.home ? `${kind} · this player's speaker` : kind;
          if (device.is_active) status = "Playing now";
          if (busyId === device.id) status = "Moving the music here…";
          return (
            <button
              key={device.id}
              type="button"
              className={`deviceRow ${device.is_active ? "is-active" : ""}`}
              disabled={Boolean(busyId) || device.is_restricted}
              onClick={() => onPick(device)}
            >
              <span className="deviceRowIcon"><DeviceIcon type={device.type} size={34} /></span>
              <span className="deviceRowText">
                <strong>{device.name}</strong>
                <span>{device.is_restricted ? `${kind} · can't be controlled from here` : status}</span>
              </span>
              {device.is_active ? <span className="deviceRowBars" aria-hidden="true"><i /><i /><i /></span> : null}
            </button>
          );
        })}
      </div>
      <div className="profilesFooter">
        <button type="button" className="profilesBack" onClick={onBack}>
          <ChevronLeft size={26} /> Back
        </button>
        <span className="profilesHint">Not listed? Open Spotify on it first.</span>
        <span className="deviceFooterSpacer" />
      </div>
    </div>
  );
}

export function demoDevices(player, homeName) {
  const active = player?.device?.name;
  return [
    { id: "speaker", name: homeName || "Living-room speaker", type: "Speaker", home: true },
    { id: "pc", name: "Living-room PC", type: "Computer" },
    { id: "phone", name: "Mum's iPhone", type: "Smartphone" }
  ].map((d) => ({ ...d, is_active: d.name === active }));
}
