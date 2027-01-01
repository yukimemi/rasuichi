import { useEffect, useState } from "react";
import { unlockAudio } from "../audio/engine.ts";
import { AVATARS, type Denial, NAME_LENGTH } from "../game/protocol.ts";
import { setPrefs, usePrefs } from "../prefs.ts";

const FAREWELL: Partial<Record<Denial, string>> = {
  noRoom: "その部屋は見つかりませんでした。番号を確かめてください。",
  roomFull: "その部屋は満員です。",
  removed: "部屋から退出しました。",
};

/** Where new rooms are made now, for this game and all the others. */
const PARTY = "https://yukimemi.party/";

export function Home({
  invited,
  reason,
  onEnter,
}: {
  /** Room code from the link that opened the app, or the room last played in. */
  invited: string | null;
  reason: Denial | null;
  onEnter: (code: string) => void;
}) {
  const { name, avatar, lastRoom } = usePrefs();
  const [code, setCode] = useState(invited ?? "");
  const named = name.trim() !== "";
  const message = reason && FAREWELL[reason];

  const moved = invited === null && reason === null;
  useEffect(() => {
    if (moved) location.replace(PARTY);
  }, [moved]);
  if (moved) return null;

  return (
    <div className="home">
      <header>
        <p className="home-kicker">最後の1枚を、叫べ。</p>
        <h1 className="logo">ラスイチ</h1>
      </header>

      <label className="field">
        <span className="label">なまえ</span>
        <input
          value={name}
          maxLength={NAME_LENGTH}
          autoComplete="nickname"
          placeholder="8文字まで"
          onChange={(e) => setPrefs({ name: e.target.value })}
        />
      </label>
      <div className="avatars" role="radiogroup" aria-label="アイコン">
        {AVATARS.map((a) => (
          <button
            type="button"
            key={a}
            role="radio"
            aria-checked={a === avatar}
            onClick={() => setPrefs({ avatar: a })}
          >
            {a}
          </button>
        ))}
      </div>

      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}

      <form
        className="join"
        onSubmit={(e) => {
          e.preventDefault();
          unlockAudio();
          onEnter(code);
        }}
      >
        <input
          value={code}
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          placeholder="0000"
          aria-label="部屋番号"
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        />
        <button type="submit" className="btn" disabled={!named || code.length !== 4}>
          {code !== "" && code === lastRoom ? "この部屋に戻る" : "部屋に入る"}
        </button>
      </form>
      <a className="btn btn-go btn-wide moved" href={PARTY}>
        新しい部屋は yukimemi.party で
      </a>
      <p className="hint">このゲームは引っ越しました。ここでは、前からある部屋の続きだけ遊べます。</p>
      {!named && <p className="hint">なまえを入れると始められます</p>}
    </div>
  );
}
