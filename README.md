<h1 align="center">
  <img src="assets/logo.svg" alt="ラスイチ — 最後の1枚を、叫べ。" width="600">
</h1>

<p align="center">
  <img src="assets/demo.gif" alt="2台のスマホで遊ぶ様子。ドローカードが重なって大量に引かされ、最後はパパが「ラスイチ!」と宣言してあがる。どちらの画面でも同じ演出が同時に出る。" width="792">
</p>

> **[yukimemi.party](https://yukimemi.party) に引っ越しました。** 同じ部屋のままほかのゲームにも替えられます。続きは [yukimemi/party](https://github.com/yukimemi/party) で。このアプリは、前からある部屋の続きのためだけに残しています。

スマホを持ち寄って遊ぶ、色と数字のカードゲームの PWA。最後の1枚になったら「ラスイチ!」と叫ぶ。旧サイトの既存の部屋には、招待 QR コードを開くか、トップ画面で4桁の部屋番号を入力して参加できます。

- 2〜8人。足りない席は CPU が座る
- 効果音も BGM も、全員の端末で同じ瞬間に鳴る。「合奏」にすると1台ずつ違う楽器を担当する
- 音がずれて聞こえるときは「自動で合わせる」。1台のマイクで全員の音を聞き比べて直す
- 途中で切れても同じ席に戻れる。1分戻らないときは CPU が代わりに打つ
- 勝負は中断できる。アプリを閉じても、3日以内なら続きから遊べる

## ルール

場のカードと色か数字が同じカードを出し、先に手札をなくした人の勝ち。残った手札の点数が、あがった人に入る(数字はそのまま、記号は20点、色がえは50点)。

親がロビーで切り替える。

| 初期値 | ルール |
|---|---|
| オン | ラスイチ宣言、ドロー重ね、まとめ出し、引いてすぐ出し |
| オフ | +2と+4をまぜて重ねる、割り込み、7で交換・0で回す、出せるまで引く、チャレンジ、記号あがり禁止、最後まで勝負 |

持ち時間はなし・15秒・30秒。

## 遊ぶ

```sh
pnpm install
pnpm play      # ビルドして http://<PCのIP>:8787 で公開
```

同じ Wi-Fi のスマホから開ける。`http` では PWA のインストールと画面の消灯防止が効かないので、普段使いには公開する。

## 公開する

`main` に入ると GitHub Actions が https://rasuichi.yukimemi.party に公開する(以前の https://rasuichi.oshilink.workers.dev も使える)。リポジトリのシークレット `CLOUDFLARE_API_TOKEN` が必要。

Cloudflare Workers と Durable Objects で動く。手元から公開するなら:

```sh
pnpm exec wrangler login   # 初回だけ
pnpm release
```

## 開発

```sh
pnpm dev:worker   # 部屋サーバー
pnpm dev          # 画面 (/api は上に中継)
pnpm lint && pnpm build && pnpm test
```

| 場所 | 中身 |
|---|---|
| `src/game/` | ルール、合法手、CPU。画面とサーバーの両方が使う |
| `worker/room.ts` | 部屋の状態遷移。時刻と乱数は引数で受け取る |
| `worker/index.ts` | 通信、保存、アラーム |
| `src/net/` | 接続と時計合わせ |
| `src/audio/` | 合成音源、BGM、効果音 |
| `src/fx/` | 演出 |

部屋・通信・音の同期は [kakumei](https://github.com/yukimemi/kakumei) から移したもの。
