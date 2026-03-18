# WebMCP Claude Bridge (PoC / 検証用)

> **注意**: これは WebMCP + Claude Code 連携の技術検証（Proof of Concept）プロジェクトです。本番利用を想定したものではありません。

[WebMCP](https://github.com/nicolo-ribaudo/webmcp) で公開されたブラウザ上のツールを、ローカルの [Claude Code](https://claude.ai/code) (`claude -p`) 経由で自然言語で操作する検証用ブリッジです。

## 構成

```
webmcp-claude-bridge/
├── bridge/              # Go API サーバー（ワンバイナリ）
│   └── main.go
├── chrome-extension/    # Chrome 拡張（Model Context Tool Inspector fork）
│   ├── manifest.json
│   ├── sidebar.js       # Gemini → Claude Bridge に差し替え済み
│   ├── sidebar.html
│   ├── content.js
│   ├── background.js
│   └── styles.css
└── README.md
```

## 仕組み

```
ブラウザ (WebMCP ツール)
    ↕ Chrome Extension (サイドパネル)
    ↓ ユーザーが自然言語で指示
    ↓ get-form-structure でフォーム構造を自動取得
    ↓ POST http://localhost:9111/prompt
Go Bridge Server
    ↓ claude -p --model haiku "プロンプト"
Claude Code
    ↓ JSON レスポンス {"tool": "fill-form", "args": {...}}
    ↓ Chrome Extension がツール実行
ブラウザ (フォーム自動入力)
```

## セットアップ

### 前提条件

- [Claude Code](https://claude.ai/code) がインストール済み（`claude` コマンドが使える）
- Go 1.21+
- Chrome 146+ で `chrome://flags#webmcp-for-testing` を有効化

### 1. Bridge サーバーのビルドと起動

```bash
cd bridge
go build -o webmcp-claude-bridge .

# デフォルト (haiku)
./webmcp-claude-bridge

# モデル指定
./webmcp-claude-bridge -model sonnet

# ポート変更
./webmcp-claude-bridge -port 8888 -model haiku
```

### 2. Chrome 拡張のインストール

1. `chrome://extensions` を開く
2. 「デベロッパーモード」を ON
3. 「パッケージ化されていない拡張機能を読み込む」をクリック
4. `chrome-extension/` ディレクトリを選択

### 3. 使い方

1. WebMCP ツールが登録されたページを開く
2. Chrome のサイドパネル（拡張機能アイコンクリック）を開く
3. 「User Prompt」に自然言語で指示を入力
4. 「Send to Claude」ボタンを押す

#### 例

```
変動金利で金利重視、銀行はとくになしで入力して
```

## API

### POST /prompt

```bash
curl -s http://localhost:9111/prompt \
  -H "Content-Type: application/json" \
  -d '{"prompt": "1+1は？", "model": "haiku"}'
```

**Request:**
```json
{
  "prompt": "プロンプト文字列",
  "model": "haiku"  // optional: リクエストごとにモデル指定可能
}
```

**Response:**
```json
{
  "result": "Claude の回答"
}
```

### GET /health

```json
{"status": "ok", "model": "haiku"}
```

## Web サイト側の実装例

WebMCP ツールをサイトに追加する最小例：

```javascript
if ('modelContext' in navigator) {
  // ツール1: フォーム構造を返す
  navigator.modelContext.registerTool({
    name: 'get-form-structure',
    description: 'フォームのフィールドと選択肢の一覧を返す',
    inputSchema: { type: 'object', properties: {} },
    execute() {
      return {
        content: [{ type: 'text', text: JSON.stringify({
          fields: [
            { name: 'email', label: 'メールアドレス', type: 'text', required: true },
            { name: 'plan', label: 'プラン', type: 'select', options: [
              { id: 1, name: 'Free' },
              { id: 2, name: 'Pro' },
            ]},
          ]
        }) }]
      };
    }
  });

  // ツール2: フォームに値を入力する
  navigator.modelContext.registerTool({
    name: 'fill-form',
    description: 'フォームに値を入力する',
    inputSchema: {
      type: 'object',
      properties: {
        email: { type: 'string' },
        plan: { type: 'number' },
      }
    },
    execute(params) {
      // フォームの値を更新するロジック
      return { content: [{ type: 'text', text: '入力完了' }] };
    }
  });
}
```

## License

Bridge server and extension modifications: MIT
Original Model Context Tool Inspector: Apache-2.0 (Google LLC)
