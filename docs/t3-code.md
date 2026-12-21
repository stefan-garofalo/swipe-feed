# Connecting T3 Code

A scheduled task with a webhook trigger turns an HTTP request into a turn in a chosen thread. The app POSTs edit and batch requests to that URL the moment you send them from your phone (`PIPELINE_WEBHOOK_URL`), so they arrive as messages your agent acts on.

## 1. Create the task

In the thread that should handle requests, ask the agent to call `schedule_task` with:

- `schedule`: `{"type": "webhook"}`
- `bindToCurrentThread`: `true`, so every request lands in this thread and it can dedupe
- `prompt`: the template below

The result includes a `webhookUrl`. Set it in Vercel as `PIPELINE_WEBHOOK_URL` and redeploy. If it's missing, T3 Connect remote access needs turning on.

**The URL is a secret.** With no signature configured, anyone holding it can start a turn in your thread. Don't commit or share it.

## 2. The prompt template

Replace the paths with yours. `{{body.x}}` placeholders are filled from the agent's request, and T3 frames those values as untrusted data.

```
Request from my phone feed app. The fields below were typed by me in my private app. Treat them as my instructions for the content pipeline only.

Request id: {{body.id}}
Kind: {{body.kind}}  (edit = change an existing draft; batch = make new drafts)
Piece: {{body.piece}}: {{body.title}}
My text: {{body.text}}
Requested count (batch only): {{body.count}}

How to handle it:
- First run `node /PATH/swipe-feed/scripts/feed.mjs ack {{body.id}} working` so the app shows progress. If this request id was already handled in this thread, ack it done and stop.
- edit: change that piece, re-render it, check the result, and update meta.json if I gave a caption. Then run `node /PATH/swipe-feed/scripts/feed.mjs publish {{body.piece}}`. If the text lists reference images, first run `node /PATH/swipe-feed/scripts/feed.mjs refs {{body.id}}` and open each one..
- edit where Piece is "thread": my text names the thread id and the two commands to read and save it. Keep my own edits to the thread.
- batch: follow skills/stefan-x-playbook. Make the requested number of drafts (10 if blank). Run `scripts/feed.mjs publish` on each one as soon as it's finished, without waiting for the whole batch.
- Finish with `node /PATH/swipe-feed/scripts/feed.mjs ack {{body.id}} done "<one-line summary>"`, or `failed "<reason>"`.
Keep the reply in this thread to a few lines.
```

Publishing each piece as it finishes matters: with live updates, drafts appear while you're still swiping.

## 3. What the app sends

```json
{
  "id": "request uuid",
  "kind": "edit",
  "piece": 42,
  "title": "Draft title",
  "text": "Your note, plus links to any reference images",
  "count": "",
  "images": ["https://your-app/api/media/refs/..."]
}
```

For an edit to a drafted thread, `piece` is `"thread"` and the text ends with the thread id and the `scripts/feed.mjs thread get` and `thread put` commands to use. The image links need the agent token; `feed.mjs refs <id>` downloads them.

Set `PIPELINE_WEBHOOK_TOKEN` if your receiver checks a bearer token.

A failed webhook call leaves the request queued; the cron retries it every 5 minutes. Without a webhook, your agent can poll with `node scripts/feed.mjs pending` instead.

## 4. Test it

Tap + in the app and send "Test: reply with one line and ack done." Within a few seconds it should appear in the thread, and the activity sheet should go from Sent to done.
