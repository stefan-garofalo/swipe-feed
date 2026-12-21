"use client";
// The swipe feed. React renders this markup once; src/client/feed-app.ts then drives it directly (cards, sheets,
// swipes and live updates are imperative DOM work that must not re-render).
import { useEffect } from "react";
import { startFeed } from "@/client/feed-app";

const Cross = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
const Clock = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);
const Pencil = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d="M4 20h4L19 9l-4-4L4 16v4z" />
  </svg>
);
const Check = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24">
    <path d="M5 12.5l4.5 4.5L19 7" />
  </svg>
);
const text = {
  autoCapitalize: "sentences",
  autoComplete: "off",
  enterKeyHint: "enter" as const,
  spellCheck: true,
};

const Header = () => (
  <header>
    <h1>
      Feed
      <span id="n" />
      <span className="tag dry" hidden id="dry">
        DRY RUN
      </span>
    </h1>
    <button className="pill xpill" hidden id="bX" type="button">
      Connect X
    </button>
    <button className="pill" id="bBack" type="button">
      Back to grid
    </button>
    <button
      aria-label="Grid view"
      aria-pressed="false"
      className="ib"
      id="bView"
      title="Grid view"
      type="button"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <rect height="6.5" rx="1.2" width="6.5" x="4" y="4" />
        <rect height="6.5" rx="1.2" width="6.5" x="13.5" y="4" />
        <rect height="6.5" rx="1.2" width="6.5" x="4" y="13.5" />
        <rect height="6.5" rx="1.2" width="6.5" x="13.5" y="13.5" />
      </svg>
    </button>
    <button aria-label="Skipped" className="ib" id="bSkipped" type="button">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5" />
      </svg>
    </button>
    <button aria-label="Request a batch" className="ib" id="bBatch" type="button">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>
    <button aria-label="Activity" className="ib" id="bAct" type="button">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4 7h16M4 12h16M4 17h10" />
      </svg>
      <i className="dot" hidden id="actDot" />
    </button>
  </header>
);

const Stack = () => (
  <>
    <div id="warn" />
    <main id="stack">
      <div id="grid" />
      <div className="empty" id="empty">
        <b>All caught up</b>
        <span>Nothing new to review.</span>
        <button className="pill" id="bBatch2" type="button">
          Request a batch
        </button>
        <button className="pill" id="bSkipped2" type="button">
          View skipped
        </button>
      </div>
      <div className="hint" hidden id="hint">
        Swipe right to post · left to skip · up for later
        <span className="khint"> · or use the arrow keys (↓ edit)</span>
      </div>
    </main>
    <footer id="acts">
      <button aria-label="Skip" className="act no" id="fNo" title="Skip (←)" type="button">
        <Cross />
      </button>
      <button
        aria-label="Later"
        className="act lt"
        id="fLater"
        title="Send to back (↑)"
        type="button"
      >
        <Clock />
      </button>
      <button
        aria-label="Needs edits"
        className="act ed"
        id="fEd"
        title="Needs edits (↓)"
        type="button"
      >
        <Pencil />
      </button>
      <button aria-label="Post" className="act go" id="fGo" title="Post (→)" type="button">
        <Check />
      </button>
    </footer>
  </>
);

const PostSheet = () => (
  <section className="sheet" id="shPost">
    <div className="grab" />
    <h2>
      Post to X
      <button className="x" data-close="" type="button">
        Cancel
      </button>
    </h2>
    <textarea id="pCap" {...text} placeholder="Write the caption" rows={3} />
    <div className="count" id="pCount" />
    <div className="chips" id="pChips" />
    <div className="chiphint" hidden id="pChipHint">
      Tap an option to use it. Once you have typed, a tap adds it at the end.
    </div>
    <div className="pnotes" hidden id="pNotes" />
    <div className="qbox" id="pQBox">
      <label htmlFor="pQuote">Quote post</label>
      <input
        autoCapitalize="off"
        autoComplete="off"
        id="pQuote"
        inputMode="url"
        placeholder="Paste an X post link to quote it"
        spellCheck={false}
        type="url"
      />
      <div className="qprev" hidden id="pQPrev" />
    </div>
    <div className="seg" id="pWhen">
      <button className="on" data-w="auto" type="button">
        Schedule
      </button>
      <button data-w="at" type="button">
        Pick time
      </button>
      <button data-w="now" type="button">
        Now
      </button>
    </div>
    <div className="slot" id="pSlot" />
    <input hidden id="pAt" type="datetime-local" />
    <button className="primary" id="pGo" type="button">
      Schedule
    </button>
  </section>
);

const RequestSheets = () => (
  <>
    <section className="sheet" id="shEdit">
      <div className="grab" />
      <h2>
        What should change?
        <button className="x" data-close="" type="button">
          Cancel
        </button>
      </h2>
      <textarea
        id="eTxt"
        {...text}
        placeholder="e.g. make it a before/after diagram, shorter title, light background"
        rows={4}
      />
      <div className="refs" id="eRefs" />
      <button className="primary" id="eGo" type="button">
        Send back for regeneration
      </button>
    </section>
    <section className="sheet" id="shBatch">
      <div className="grab" />
      <h2>
        New batch
        <button className="x" data-close="" type="button">
          Cancel
        </button>
      </h2>
      <textarea
        id="bTxt"
        {...text}
        placeholder="What should the ideas be about? Leave blank to let your agent pick."
        rows={4}
      />
      <div className="refs" id="bRefs" />
      <div className="stepper">
        <span>Drafts</span>
        <button aria-label="Fewer" id="bMinus" type="button">
          −
        </button>
        <b id="bN">10</b>
        <button aria-label="More" id="bPlus" type="button">
          +
        </button>
      </div>
      <button className="primary" id="bGo" type="button">
        Send to your agent
      </button>
    </section>
  </>
);

const ActivitySheet = () => (
  <section className="sheet" id="shAct">
    <div className="grab" />
    <h2>
      Activity
      <button className="x" data-close="" type="button">
        Done
      </button>
    </h2>
    <div className="list" id="actList">
      <div className="holdrow">
        <span>
          Gap between posts
          <small id="hhWin">Hot hours</small>
        </span>
        <div className="holdctl" id="holdCtl">
          <button aria-label="Shorter gap" className="hb" id="holdMinus" type="button">
            −
          </button>
          <b id="holdMin">2 h 30 min</b>
          <button aria-label="Longer gap" className="hb" id="holdPlus" type="button">
            +
          </button>
        </div>
      </div>
      <div className="holdrow" id="pushRow">
        <span>
          Push notifications
          <small id="pushWho">Checking…</small>
        </span>
        <button className="holdsw" id="pushBtn" type="button">
          Off
        </button>
      </div>
      <div className="holdrow" id="xRow">
        <span>
          X account
          <small id="xWho">Checking…</small>
        </span>
        <button className="holdsw" id="xBtn" type="button">
          Connect
        </button>
      </div>
      <div id="actRows" />
      <button className="signout" id="bSignOut" type="button">
        Sign out
      </button>
    </div>
  </section>
);

const ListSheets = () => (
  <>
    <section className="sheet" id="shSkip">
      <div className="grab" />
      <h2>
        Skipped
        <button className="x" data-close="" type="button">
          Done
        </button>
      </h2>
      <div className="list" id="skipList" />
    </section>
    <section className="sheet" id="shDetail">
      <div className="grab" />
      <h2>
        <span id="dTitle">Details</span>
        <button className="x" id="dClose" type="button">
          Done
        </button>
      </h2>
      <div className="dt" id="dBody" />
      <div className="dacts" id="dActs" />
    </section>
    <section className="sheet" id="shReject">
      <div className="grab" />
      <h2 id="rejTitle">
        <span id="rejHead">Why skip?</span>
        <button className="x" id="rejClose" type="button">
          Skip
        </button>
      </h2>
      <textarea
        id="rejTxt"
        {...text}
        placeholder="Optional: what was wrong with the idea, visual, or caption?"
        rows={3}
      />
      <div className="rejacts">
        <button className="pill" id="rejSkip" type="button">
          Skip
        </button>
        <button className="primary" id="rejSave" type="button">
          Save
        </button>
      </div>
    </section>
    <div className="rejectbar" hidden id="rejectBar">
      <div className="rejectbar-h">
        <span>
          Why skip? <em>optional</em>
        </span>
        <button aria-label="Dismiss" id="rbX" type="button">
          ×
        </button>
      </div>
      <textarea
        id="rbTxt"
        {...text}
        placeholder="Idea, visual, or caption: what was off?"
        rows={2}
      />
      <div className="rejacts">
        <button className="pill" id="rbSkip" type="button">
          Not now
        </button>
        <button className="primary" id="rbSave" type="button">
          Save reason
        </button>
      </div>
    </div>
  </>
);

const ThreadSheets = () => (
  <>
    <section className="sheet" id="shThread">
      <h2>
        <input aria-label="Thread name" autoComplete="off" id="tTitle" />
        <span id="tSaved" />
        <button className="x" id="tClose" type="button">
          Done
        </button>
      </h2>
      <div id="tParts" />
      <div id="tFoot">
        <div className="seg" id="tWhen">
          <button className="on" data-w="auto" type="button">
            Schedule
          </button>
          <button data-w="at" type="button">
            Pick time
          </button>
          <button data-w="now" type="button">
            Now
          </button>
        </div>
        <div className="slot" id="tSlot" />
        <input hidden id="tAt" type="datetime-local" />
        <button className="primary" id="tGo" type="button">
          Post thread
        </button>
      </div>
    </section>
    <section className="sheet" id="shPick">
      <div className="grab" />
      <h2>
        Add a piece
        <button className="x" id="pickClose" type="button">
          Cancel
        </button>
      </h2>
      <div className="list" id="pickList" />
    </section>
    <section className="sheet" id="shMake">
      <div className="grab" />
      <h2>
        Make a thread
        <button className="x" id="makeClose" type="button">
          Cancel
        </button>
      </h2>
      <p className="chiphint">
        Pick the pieces. They stay in your feed as their own cards, and the thread gets its own
        captions.
      </p>
      <div className="list" id="makeList" />
      <div className="foot">
        <button className="primary" id="makeGo" type="button">
          Make thread
        </button>
      </div>
    </section>
  </>
);

const FeedApp = () => {
  useEffect(() => startFeed(), []);
  return (
    <div className="app">
      <Header />
      <Stack />
      <div className="scrim" id="scrim" />
      <PostSheet />
      <RequestSheets />
      <ActivitySheet />
      <ListSheets />
      <ThreadSheets />
      <div aria-live="polite" className="toast" id="toast">
        <span id="toastT" />
        <button id="toastU" type="button">
          Undo
        </button>
      </div>
    </div>
  );
};

export default FeedApp;
