import type { RoomClient } from "../net/roomClient.ts";

export function SyncTools({
  client,
  busy,
  onTune,
}: {
  client: RoomClient;
  busy: boolean;
  onTune?: () => void;
}) {
  return (
    <>
      <div className="sync">
        <button type="button" className="btn btn-small" onClick={() => client.send({ t: "soundcheck" })}>
          🔔 音のずれをチェック
        </button>
        <button
          type="button"
          className="btn btn-small"
          disabled={busy}
          onClick={() => {
            void client.tune();
            onTune?.();
          }}
        >
          🎤 自動で合わせる
        </button>
      </div>
      <p className="hint">
        「ピッ」がそろって聞こえなければ、スマホを近くに集めて「自動で合わせる」。押したスマホのマイクで、みんなの音を聞き比べます。録音は送信しません。
      </p>
    </>
  );
}
