import { useMemo } from "react";
import { renderSVG } from "uqr";
import { type BgmMode, MAX_PLAYERS, type RoomView, TURN_LIMITS } from "../game/protocol.ts";
import { RULE_GROUPS } from "../game/rules.ts";
import type { RoomClient } from "../net/roomClient.ts";
import { SyncTools } from "./SyncTools.tsx";

const BGM_LABELS: Record<BgmMode, [string, string]> = {
  ensemble: ["合奏", "1台ずつ違う楽器を担当。集まると1曲になる"],
  unison: ["全員で", "全部のスマホから同じ曲を流す"],
  host: ["親だけ", "ホストのスマホだけでBGMを流す"],
};

export function Lobby({
  client,
  view,
  tuning,
}: {
  client: RoomClient;
  view: RoomView;
  tuning: boolean;
}) {
  const url = `${location.origin}/r/${view.code}`;
  const qr = useMemo(() => renderSVG(url, { border: 1 }), [url]);
  const isHost = view.host === view.you;
  const enough = view.players.length >= 2;

  return (
    <div className="lobby">
      <section className="invite">
        <div className="qr" role="img" aria-label="参加用QRコード" dangerouslySetInnerHTML={{ __html: qr }} />
        <div>
          <p className="label">部屋番号</p>
          <p className="room-code">{view.code}</p>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              if (navigator.share) navigator.share({ title: "ラスイチ", url }).catch(() => {});
              else void navigator.clipboard?.writeText(url);
            }}
          >
            招待リンクを送る
          </button>
        </div>
      </section>

      <section>
        <h2>
          メンバー{" "}
          <small>
            {view.players.length}/{MAX_PLAYERS}
          </small>
        </h2>
        <ul className="members">
          {view.players.map((p) => (
            <li key={p.id} data-offline={!p.bot && !p.connected}>
              <span className="member-face">{p.avatar}</span>
              <span className="member-name">{p.name}</span>
              {p.id === view.host && <span className="tag">親</span>}
              {p.bot && <span className="tag tag-cpu">CPU</span>}
              {isHost && p.id !== view.you && (
                <button
                  type="button"
                  className="remove"
                  aria-label={`${p.name}を外す`}
                  onClick={() => client.send({ t: "remove", id: p.id })}
                >
                  ×
                </button>
              )}
            </li>
          ))}
          {isHost && view.players.length < MAX_PLAYERS && (
            <li className="add">
              <button type="button" onClick={() => client.send({ t: "addBot" })}>
                ＋ CPU
              </button>
            </li>
          )}
        </ul>
      </section>

      <RulesPanel client={client} view={view} editable={isHost} />

      <section>
        <h2>BGM の鳴らし方</h2>
        <div className="segments">
          {(Object.keys(BGM_LABELS) as BgmMode[]).map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={view.bgmMode === mode}
              disabled={!isHost}
              onClick={() => client.send({ t: "settings", bgmMode: mode })}
            >
              {BGM_LABELS[mode][0]}
            </button>
          ))}
        </div>
        <p className="hint">{BGM_LABELS[view.bgmMode][1]}</p>
        <SyncTools client={client} busy={tuning} />
      </section>

      <div className="dock">
        {isHost ? (
          <button
            type="button"
            className="btn btn-go btn-wide"
            disabled={!enough}
            onClick={() => client.send({ t: "start" })}
          >
            {enough ? "勝負開始!" : "あと1人待っています"}
          </button>
        ) : (
          <p className="prompt">親が始めるのを待っています…</p>
        )}
      </div>
    </div>
  );
}

function RulesPanel({
  client,
  view,
  editable,
}: {
  client: RoomClient;
  view: RoomView;
  editable: boolean;
}) {
  const { rules, turnLimit } = view;
  return (
    <section>
      <h2>ルール {!editable && <small>親だけが変更できます</small>}</h2>
      {RULE_GROUPS.map((group) => (
        <fieldset key={group.title} className="rules" disabled={!editable}>
          <legend>{group.title}</legend>
          {group.rules.map(({ key, name, description, needs }) => {
            const available = needs?.(rules) ?? true;
            return (
              <label key={key} className="rule" data-available={available}>
                <span>
                  <b>{name}</b>
                  <small>{description}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="switch"
                  checked={rules[key] && available}
                  disabled={!available}
                  onChange={(e) => client.send({ t: "settings", rules: { [key]: e.target.checked } })}
                />
              </label>
            );
          })}
        </fieldset>
      ))}
      <div className="choice">
        <b>持ち時間</b>
        <div className="segments">
          {TURN_LIMITS.map((seconds) => (
            <button
              type="button"
              key={seconds}
              disabled={!editable}
              aria-pressed={turnLimit === seconds}
              onClick={() => client.send({ t: "settings", turnLimit: seconds })}
            >
              {seconds === 0 ? "なし" : `${seconds}秒`}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
