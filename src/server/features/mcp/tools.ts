// The MCP tools the agent can call, with the JSON Schema of their arguments (answered by tools/list as is).

export const TOOLS = [
  {
    description:
      "List swipe-feed drafts with decision, caption, quote/retweet URL, scheduled slot and posted status. Optional filters: batch, status (undecided|pass|queued|scheduled|posting|posted|failed|edit), limit, offset.",
    inputSchema: {
      properties: {
        batch: { type: "string" },
        limit: { type: "number" },
        offset: { type: "number" },
        status: { type: "string" },
      },
      type: "object",
    },
    name: "list_items",
  },
  {
    description: "Read one item in full (fields, quote, decision, scheduled slot, request status).",
    inputSchema: {
      properties: { id: { description: "Item id", type: "string" } },
      required: ["id"],
      type: "object",
    },
    name: "get_item",
  },
  {
    description:
      "Partially update an item: caption (≤280 X-chars), alts, quote/quoteUrl (X post link), title, numbers, source, scheduled_at (ISO), or decision (pass|undo|posted|null). decision=posted needs tweetUrl (any x.com/<owner>/status/<id>).",
    inputSchema: {
      properties: {
        alts: { items: { type: "string" }, type: "array" },
        caption: { type: "string" },
        decision: { description: "'pass', 'undo', 'posted', or null" },
        id: { type: "string" },
        numbers: { type: "string" },
        quote: { description: "X post URL string, quote object, or null to clear" },
        quoteUrl: { type: "string" },
        scheduleAt: { type: "string" },
        scheduled_at: { description: "ISO timestamp to reschedule a queued post", type: "string" },
        source: { type: "string" },
        title: { type: "string" },
        tweetUrl: {
          description: "X status URL when decision is 'posted' (required for failed quotes)",
          type: "string",
        },
      },
      required: ["id"],
      type: "object",
    },
    name: "update_item",
  },
  {
    description: "Delete a draft or skipped item. Refuses posted or in-flight queued posts.",
    inputSchema: {
      properties: { id: { type: "string" } },
      required: ["id"],
      type: "object",
    },
    name: "delete_item",
  },
  {
    description:
      "List all queued/scheduled/posting posts in chronological order with Europe/Rome slot times and X status fields.",
    inputSchema: { properties: {}, type: "object" },
    name: "list_queue",
  },
  {
    description: "X account connection status (connected, username, dry run, media scope).",
    inputSchema: { properties: {}, type: "object" },
    name: "get_x_status",
  },
  {
    description:
      "List rejection reasons Stefan left on skipped drafts (reason text + item context). Filter by status: open (default), settled, or all.",
    inputSchema: {
      properties: {
        limit: { type: "number" },
        offset: { type: "number" },
        status: { description: "open | settled | all (default open)", type: "string" },
      },
      type: "object",
    },
    name: "list_rejections",
  },
  {
    description:
      "Mark rejection reasons settled after absorbing the feedback. Pass rejection ids and/or item ids; optional note describing what changed.",
    inputSchema: {
      properties: {
        ids: {
          description: "Rejection reason ids and/or item ids",
          items: { type: "string" },
          type: "array",
        },
        note: { description: "What the agent changed after reading the feedback", type: "string" },
      },
      required: ["ids"],
      type: "object",
    },
    name: "settle_rejections",
  },
  {
    description:
      "Edit (regeneration) and batch requests Stefan sent from the phone that are waiting for the agent, oldest first. Each edit includes card (note + numbered captions and other parts), planRequired, and reference image URLs. When planRequired is true, the next publish of that piece must include a changePlan (keep|edit|rewrite per part). Planning rule: praised or unmentioned parts stay word for word in the same position; wording complaints get the smallest edit; ambiguity resolves to keep.",
    inputSchema: { properties: {}, type: "object" },
    name: "list_pending",
  },
  {
    description:
      "Report progress on an edit or batch request: claimed | working | done | failed (with an optional result summary). Marking an edit request done puts the card back at the top of the swipe queue. Prefer publishing with a changePlan when planRequired; ack done alone lands without content changes.",
    inputSchema: {
      properties: {
        id: { type: "string" },
        result: { type: "string" },
        status: { description: "claimed | working | done | failed | queued", type: "string" },
      },
      required: ["id", "status"],
      type: "object",
    },
    name: "ack_request",
  },
] as const;

export const TOOL_NAMES = TOOLS.map((tool) => tool.name);
