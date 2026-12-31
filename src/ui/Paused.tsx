import type { RoomView } from "../game/protocol.ts";
import type { RoomClient } from "../net/roomClient.ts";

export function Paused({ client, view, by }: { client: RoomClient; view: RoomView; by: string }) {
  const name = view.players.find((p) => p.id === by)?.name;
  return (
    <div className="paused" role="dialog" aria-label="中断中">
      <h2>中断中</h2>
      <p>{name ? `${name} が勝負を止めました` : "勝負を止めています"}</p>
      <button type="button" className="btn btn-go" onClick={() => client.send({ t: "resume" })}>
        続きから再開
      </button>
      {view.host === view.you && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (confirm("この勝負をなかったことにして、ロビーに戻りますか?")) client.send({ t: "lobby" });
          }}
        >
          勝負をやめてロビーに戻る
        </button>
      )}
      <p className="hint">
        アプリを閉じても大丈夫。3日以内なら、部屋番号 {view.code} で同じ席に戻れます。
      </p>
    </div>
  );
}
