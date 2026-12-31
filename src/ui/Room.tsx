import { useEffect, useState, useSyncExternalStore } from "react";
import { canSound, onAudioState } from "../audio/engine.ts";
import type { Banner } from "../fx/director.ts";
import { particles } from "../fx/particles.ts";
import type { Denial } from "../game/protocol.ts";
import type { RoomClient } from "../net/roomClient.ts";
import { AUDIO_OFFSET_LIMIT, setPrefs, usePrefs } from "../prefs.ts";
import { Lobby } from "./Lobby.tsx";
import { Paused } from "./Paused.tsx";
import { Result } from "./Result.tsx";
import { SyncTools } from "./SyncTools.tsx";
import { Table } from "./Table.tsx";

const NOTICES: Partial<Record<Denial, string>> = {
  notYourTurn: "まだあなたの番ではありません",
  tooLate: "ひと足遅かった!",
  roomFull: "この部屋は満員です",
  tooFew: "2人以上で始められます",
  notHost: "親だけが操作できます",
  paused: "中断中です",
  playing: "勝負を中断してから試してください",
  tuning: "いま音を合わせているところです",
};

export function Room({ client }: { client: RoomClient }) {
  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const { bgmVolume } = usePrefs();
  const [panel, setPanel] = useState(false);
  const { view, banner, notice, status, tuning } = snapshot;
  const online = status === "online";
  const audible = bgmVolume > 0;

  // A muted or sleeping phone hands its instrument to somebody else.
  const performing = useSyncExternalStore(onAudioState, canSound) && audible;
  useEffect(() => {
    if (online) client.send({ t: "sound", on: performing });
  }, [client, online, performing]);
  // Another tab of this browser is the same player; when it goes to sleep it
  // drops the part for this one too, so a tab still sounding claims it back.
  const dropped = view !== null && view.bgmMode !== "host" && view.orchestra.size === 0;
  useEffect(() => {
    if (online && performing && dropped) client.send({ t: "sound", on: true });
  }, [client, online, performing, dropped]);

  useWakeLock();

  const playing = view?.phase === "play";
  return (
    <div
      className="room"
      data-color={playing ? view.table?.color : undefined}
      data-pinch={playing && view.bgm.track === "pinch"}
    >
      <div className="rays" />
      <div id="stage" className="stage">
        <header className="bar">
          <span className="bar-code">#{client.code}</span>
          {!online && <span className="bar-status">再接続中…</span>}
          <span className="bar-gap" />
          {playing && !view.paused && (
            <button type="button" className="icon" aria-label="中断" onClick={() => client.send({ t: "pause" })}>
              ⏸
            </button>
          )}
          <button type="button" className="icon" aria-label="設定" onClick={() => setPanel(true)}>
            {audible ? "🔊" : "🔇"}
          </button>
        </header>
        <main>
          {!view ? (
            <p className="prompt">部屋に入っています…</p>
          ) : view.phase === "lobby" ? (
            <Lobby client={client} view={view} tuning={tuning?.live ?? false} />
          ) : view.phase === "result" ? (
            <Result client={client} view={view} />
          ) : (
            <Table client={client} snapshot={snapshot} />
          )}
        </main>
      </div>
      <div id="flights" className="flights" />
      <div id="flash" className="flash" />
      <ParticleCanvas />
      {banner && <BannerView key={banner.key} banner={banner} />}
      {view?.paused && <Paused client={client} view={view} by={view.paused.by} />}
      {notice && NOTICES[notice.reason] && (
        <p key={notice.key} className="toast" role="status">
          {NOTICES[notice.reason]}
        </p>
      )}
      {panel && (
        <Settings client={client} tuning={tuning?.live ?? false} onClose={() => setPanel(false)} />
      )}
      {tuning && (
        <p key={tuning.key} className="toast toast-wide" data-live={tuning.live} role="status">
          {tuning.text}
        </p>
      )}
    </div>
  );
}

function BannerView({ banner }: { banner: Banner }) {
  const { size, tone, text, sub, ms } = banner;
  return (
    <div className={`banner banner-${size} tone-${tone}`} style={{ animationDuration: `${ms}ms` }} role="status">
      <div className="banner-band" />
      <p className="banner-text" data-long={text.length > 4}>
        {[...text].map((char, i) => (
          <span key={i} style={{ animationDelay: `${i * 45}ms` }}>
            {char}
          </span>
        ))}
      </p>
      {sub && <p className="banner-sub">{sub}</p>}
    </div>
  );
}

function ParticleCanvas() {
  return <canvas className="particles" ref={(canvas) => (canvas ? particles.attach(canvas) : undefined)} />;
}

function Settings({
  client,
  tuning,
  onClose,
}: {
  client: RoomClient;
  tuning: boolean;
  onClose: () => void;
}) {
  const { bgmVolume, seVolume, audioOffset } = usePrefs();
  return (
    <dialog
      className="settings"
      ref={(el) => el?.showModal()}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <div>
        <h2>このスマホの音</h2>
        <Slider label="BGM" value={bgmVolume} min={0} max={1} step={0.05} show={`${Math.round(bgmVolume * 100)}%`} onChange={(v) => setPrefs({ bgmVolume: v })} />
        <Slider label="効果音" value={seVolume} min={0} max={1} step={0.05} show={`${Math.round(seVolume * 100)}%`} onChange={(v) => setPrefs({ seVolume: v })} />
        <Slider
          label="タイミング"
          value={audioOffset}
          min={-AUDIO_OFFSET_LIMIT}
          max={AUDIO_OFFSET_LIMIT}
          step={1}
          show={audioOffset === 0 ? "自動" : `${Math.abs(audioOffset)}ms ${audioOffset > 0 ? "早く" : "遅く"}`}
          onChange={(v) => setPrefs({ audioOffset: v })}
        />
        <p className="hint">ほかのスマホより遅れて聞こえたら右へ、先に鳴ったら左へ。</p>
        {/* The dialog sits above the progress message, so get out of its way. */}
        <SyncTools client={client} busy={tuning} onTune={onClose} />
        <form method="dialog" className="buttons">
          <button
            type="button"
            className="btn btn-pass"
            onClick={() => {
              if (confirm("部屋から出ますか?")) client.send({ t: "leave" });
            }}
          >
            部屋を出る
          </button>
          <button type="submit" className="btn btn-go">
            閉じる
          </button>
        </form>
      </div>
    </dialog>
  );
}

function Slider({
  label,
  show,
  onChange,
  ...range
}: {
  label: string;
  show: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="slider">
      <b>{label}</b>
      <input type="range" {...range} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{show}</output>
    </label>
  );
}

/** Keeps the screen on; the lock is dropped whenever the page is hidden. */
function useWakeLock() {
  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null;
    const acquire = () => {
      if (!document.hidden)
        navigator.wakeLock?.request("screen").then(
          (lock) => {
            sentinel = lock;
          },
          // Refused on low battery; the game works without it.
          () => {},
        );
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      document.removeEventListener("visibilitychange", acquire);
      void sentinel?.release();
    };
  }, []);
}
