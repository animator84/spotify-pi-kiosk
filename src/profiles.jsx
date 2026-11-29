import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, Plus, Power, UserRound } from "lucide-react";

// Family profiles: several Spotify accounts on one player. The rail shows who
// is listening; tapping it opens "Who's listening?", where you switch, add or
// remove people (and shut the player down).

const AVATAR_COLOURS = ["#F0A04B", "#7DD3FC", "#C4B5FD", "#86EFAC", "#FDA4AF", "#FCD34D"];
const HOLD_MS = 700;
const ADD_POLL_MS = 3000;

export function initials(name = "") {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return [...words[0]][0].toUpperCase();
  return ([...words[0]][0] + [...words[1]][0]).toUpperCase();
}

export function avatarColour(id = "") {
  let hash = 0;
  for (const char of String(id)) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return AVATAR_COLOURS[hash % AVATAR_COLOURS.length];
}

export function Avatar({ profile, size }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [profile?.image]);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  if (profile?.image && !broken) {
    return (
      <img
        className="avatar"
        style={style}
        src={profile.image}
        alt=""
        draggable="false"
        onError={() => setBroken(true)}
      />
    );
  }
  const text = initials(profile?.name);
  return (
    <div
      className="avatar"
      style={{
        ...style,
        background: avatarColour(profile?.id),
        fontSize: Math.round(size * (text.length > 1 ? 0.36 : 0.42))
      }}
      aria-hidden="true"
    >
      {text}
    </div>
  );
}

export function ProfileRailButton({ profile, onOpen }) {
  return (
    <button
      type="button"
      className="railButton railProfile"
      onClick={onOpen}
      aria-label={profile ? `Who is listening: ${profile.name}` : "Who is listening"}
    >
      {profile ? <Avatar profile={profile} size={48} /> : <UserRound size={34} />}
      <span className="railProfileName">{profile?.name || "Profiles"}</span>
    </button>
  );
}

function ProfileCard({ profile, onSelect, onHold }) {
  const timer = useRef(null);
  const held = useRef(false);
  const [holding, setHolding] = useState(false);

  const cancel = () => {
    clearTimeout(timer.current);
    setHolding(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <button
      type="button"
      className={`profileCard ${profile.active ? "is-active" : ""} ${holding ? "is-holding" : ""}`}
      aria-label={profile.active ? `${profile.name}, listening now` : profile.name}
      onPointerDown={() => {
        held.current = false;
        setHolding(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          held.current = true;
          setHolding(false);
          onHold(profile);
        }, HOLD_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => {
        if (held.current) return;
        onSelect(profile);
      }}
    >
      <span className="profileAvatarRing">
        <Avatar profile={profile} size={112} />
      </span>
      <span className="profileName">{profile.name}</span>
      <span className="profileStatus">{profile.active ? "Listening now" : " "}</span>
    </button>
  );
}

export function ProfilesScreen({ profiles, max, busyId, toast, onSelect, onAdd, onRemove, onBack, onPower }) {
  const [confirm, setConfirm] = useState(null);
  const canAdd = profiles.length < max;
  const many = profiles.length + (canAdd ? 1 : 0) > 4;

  return (
    <div className="profilesScreen" role="dialog" aria-modal="true" aria-label="Who's listening?">
      <h1>Who's listening?</h1>
      <div className={`profileGrid ${many ? "is-many" : ""}`}>
        {profiles.map((profile) => (
          <ProfileCard
            key={profile.id}
            profile={profile}
            onSelect={onSelect}
            onHold={setConfirm}
          />
        ))}
        {canAdd ? (
          <button type="button" className="profileCard profileAdd" onClick={onAdd} aria-label="Add a family member">
            <span className="profileAvatarRing">
              <span className="profileAddCircle"><Plus size={40} /></span>
            </span>
            <span className="profileName">Add</span>
            <span className="profileStatus">{" "}</span>
          </button>
        ) : null}
      </div>
      {busyId ? <p className="profilesBusy">Switching…</p> : null}
      <div className="profilesFooter">
        <button type="button" className="profilesBack" onClick={onBack}>
          <ChevronLeft size={26} /> Back
        </button>
        <span className="profilesHint">{profiles.length ? "Hold a name to remove it" : ""}</span>
        <button type="button" className="profilesPower" onClick={onPower}>
          <Power size={24} /> Shut down
        </button>
      </div>
      {toast ? <ProfileToast profile={toast.profile} text={toast.text} centred /> : null}

      {confirm ? (
        <div className="powerOverlay" role="dialog" aria-modal="true" aria-label="Remove profile">
          <Avatar profile={confirm} size={88} />
          <h2>Remove {confirm.name}?</h2>
          <p>
            They're signed out of this player. Their Spotify account and playlists aren't touched,
            and they can be added again any time.
          </p>
          <div className="powerActions">
            <button type="button" className="powerCancel" onClick={() => setConfirm(null)}>Cancel</button>
            <button
              type="button"
              className="powerConfirm"
              onClick={() => {
                const target = confirm;
                setConfirm(null);
                onRemove(target);
              }}
            >
              Remove
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AddProfileScreen({ max, sshHint, toast, onPoll, onCancel }) {
  useEffect(() => {
    const interval = setInterval(onPoll, ADD_POLL_MS);
    return () => clearInterval(interval);
  }, [onPoll]);

  const user = sshHint?.user || "pi";
  const address = sshHint?.address || "<player-ip>";

  return (
    <div className="profilesScreen addProfileScreen" role="dialog" aria-modal="true" aria-label="Add a family member">
      <h1>Add a family member</h1>
      <div className="addProfileBody">
        <ol className="addSteps">
          <li>
            <span className="addStepNumber">1</span>
            <div>
              <strong>Allow their account</strong>
              <p>In your Spotify developer app, open User Management and add their Spotify email.</p>
            </div>
          </li>
          <li>
            <span className="addStepNumber">2</span>
            <div>
              <strong>Open the sign-in page on a computer</strong>
              <p>
                On the same Wi-Fi run <code>ssh -L 4928:127.0.0.1:4928 {user}@{address}</code>, then
                open <code>127.0.0.1:4928/add</code> in a private window.
              </p>
            </div>
          </li>
          <li>
            <span className="addStepNumber">3</span>
            <div>
              <strong>They sign in with their own Spotify</strong>
              <p>Their name and picture appear here by themselves.</p>
            </div>
          </li>
        </ol>
        <div className="addWaiting" role="status">
          <span className="addSpinner" aria-hidden="true" />
          <strong>Waiting for a new sign-in…</strong>
          <span>Up to {max} accounts</span>
        </div>
      </div>
      <div className="profilesFooter">
        <button type="button" className="profilesBack" onClick={onCancel}>Cancel</button>
      </div>
      {toast ? <ProfileToast profile={toast.profile} text={toast.text} centred /> : null}
    </div>
  );
}

export function ProfileToast({ profile, text, centred = false }) {
  if (!profile) return null;
  return (
    <div className={`profileToast ${centred ? "is-centred" : ""}`} role="status">
      <Avatar profile={profile} size={36} />
      {text}
    </div>
  );
}

export function demoProfiles() {
  return [
    { id: "you", name: "You", image: null, active: true },
    { id: "child-1", name: "Child 1", image: null, active: false },
    { id: "child-2", name: "Child 2", image: null, active: false }
  ];
}
