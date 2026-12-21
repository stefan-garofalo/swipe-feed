'use client';
// The swipe feed. React renders this markup once; src/client/feed-app.ts then drives it directly, exactly as the
// single-file app.html did (cards, sheets, swipes and live updates are imperative DOM work that must not re-render).
import { useEffect } from 'react';
import { startFeed } from '@/client/feed-app';

const X = () => <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>;
const Clock = () => <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>;
const Pencil = () => <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z" /></svg>;
const Check = () => <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7" /></svg>;
const tx = { autoComplete: 'off', autoCapitalize: 'sentences', spellCheck: true, enterKeyHint: 'enter' as const };

export default function FeedApp() {
  useEffect(() => startFeed(), []);
  return (
    <div className="app">
      <header>
        <h1>Feed<span id="n"></span><span id="dry" className="tag dry" hidden style={{ marginLeft: 8 }}>DRY RUN</span></h1>
        <button className="pill xpill" id="bX" hidden>Connect X</button>
        <button className="pill" id="bBack">Back to grid</button>
        <button className="ib" id="bView" aria-label="Grid view" aria-pressed="false" title="Grid view"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" /></svg></button>
        <button className="ib" id="bSkipped" aria-label="Skipped"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg></button>
        <button className="ib" id="bBatch" aria-label="Request a batch"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg></button>
        <button className="ib" id="bAct" aria-label="Activity"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h10" /></svg><i className="dot" id="actDot" hidden></i></button>
      </header>
      <div id="warn"></div>
      <main id="stack">
        <div id="grid"></div>
        <div className="empty" id="empty"><b>All caught up</b><span>Nothing new to review.</span><button className="pill" id="bBatch2">Request a batch</button><button className="pill" id="bSkipped2">View skipped</button></div>
        <div className="hint" id="hint" hidden>Swipe right to post · left to skip · up for later<span className="khint"> · or use the arrow keys (↓ edit)</span></div>
      </main>
      <footer id="acts">
        <button className="act no" id="fNo" aria-label="Skip" title="Skip (←)"><X /></button>
        <button className="act lt" id="fLater" aria-label="Later" title="Send to back (↑)"><Clock /></button>
        <button className="act ed" id="fEd" aria-label="Needs edits" title="Needs edits (↓)"><Pencil /></button>
        <button className="act go" id="fGo" aria-label="Post" title="Post (→)"><Check /></button>
      </footer>

      <div className="scrim" id="scrim"></div>
      <section className="sheet" id="shPost">
        <div className="grab"></div>
        <h2>Post to X<button className="x" data-close="">Cancel</button></h2>
        <textarea id="pCap" {...tx} rows={3} placeholder="Write the caption"></textarea>
        <div className="count" id="pCount"></div>
        <div className="chips" id="pChips"></div>
        <div className="chiphint" id="pChipHint" hidden>Tap an option to use it. Once you have typed, a tap adds it at the end.</div>
        <div className="pnotes" id="pNotes" hidden></div>
        <div className="qbox" id="pQBox"><label htmlFor="pQuote">Quote post</label><input type="url" id="pQuote" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="Paste an X post link to quote it" />
          <div className="qprev" id="pQPrev" hidden></div></div>
        <div className="seg" id="pWhen"><button data-w="auto" className="on">Schedule</button><button data-w="at">Pick time</button><button data-w="now">Now</button></div>
        <div className="slot" id="pSlot"></div>
        <input type="datetime-local" id="pAt" hidden />
        <button className="primary" id="pGo">Schedule</button>
      </section>
      <section className="sheet" id="shEdit">
        <div className="grab"></div>
        <h2>What should change?<button className="x" data-close="">Cancel</button></h2>
        <textarea id="eTxt" {...tx} rows={4} placeholder="e.g. make it a before/after diagram, shorter title, light background"></textarea>
        <div className="refs" id="eRefs"></div>
        <button className="primary" id="eGo">Send to your agent</button>
      </section>
      <section className="sheet" id="shBatch">
        <div className="grab"></div>
        <h2>New batch<button className="x" data-close="">Cancel</button></h2>
        <textarea id="bTxt" {...tx} rows={4} placeholder="What should the ideas be about? Leave blank to let your agent pick."></textarea>
        <div className="refs" id="bRefs"></div>
        <div className="stepper"><span>Drafts</span><button id="bMinus" aria-label="Fewer">−</button><b id="bN">10</b><button id="bPlus" aria-label="More">+</button></div>
        <button className="primary" id="bGo">Send to your agent</button>
      </section>
      <section className="sheet" id="shAct">
        <div className="grab"></div>
        <h2>Activity<button className="x" data-close="">Done</button></h2>
        <div className="holdrow"><span>Gap between posts<small id="hhWin">Hot hours</small></span><div className="holdctl" id="holdCtl"><button className="hb" id="holdMinus" aria-label="Shorter gap">−</button><b id="holdMin">2 h 30 min</b><button className="hb" id="holdPlus" aria-label="Longer gap">+</button></div></div>
        <div className="holdrow" id="pushRow"><span>Push notifications<small id="pushWho">Checking…</small></span><button className="holdsw" id="pushBtn" type="button">Off</button></div>
        <div className="holdrow" id="xRow"><span>X account<small id="xWho">Checking…</small></span><button className="holdsw" id="xBtn">Connect</button></div>
        <div className="list" id="actList"></div>
        <button className="signout" id="bSignOut">Sign out</button>
      </section>
      <section className="sheet" id="shSkip">
        <div className="grab"></div>
        <h2>Skipped<button className="x" data-close="">Done</button></h2>
        <div className="list" id="skipList"></div>
      </section>
      <section className="sheet" id="shReject">
        <div className="grab"></div>
        <h2 id="rejTitle">Why skip?<button className="x" id="rejClose">Skip</button></h2>
        <textarea id="rejTxt" {...tx} rows={3} placeholder="Optional — what was wrong with the idea, visual, or caption?"></textarea>
        <div className="rejacts"><button className="pill" id="rejSkip">Skip</button><button className="primary" id="rejSave">Save</button></div>
      </section>
      <div className="rejectbar" id="rejectBar" hidden>
        <div className="rejectbar-h"><span>Why skip? <em>optional</em></span><button type="button" id="rbX" aria-label="Dismiss">×</button></div>
        <textarea id="rbTxt" {...tx} rows={2} placeholder="Idea, visual, or caption — what was off?"></textarea>
        <div className="rejacts"><button className="pill" id="rbSkip">Skip</button><button className="primary" id="rbSave">Save</button></div>
      </div>
      <section className="sheet" id="shThread">
        <h2><input id="tTitle" aria-label="Thread name" autoComplete="off" /><span id="tSaved"></span><button className="x" id="tClose">Done</button></h2>
        <div id="tParts"></div>
        <div id="tFoot">
          <div className="seg" id="tWhen"><button data-w="auto" className="on">Schedule</button><button data-w="at">Pick time</button><button data-w="now">Now</button></div>
          <div className="slot" id="tSlot"></div>
          <input type="datetime-local" id="tAt" hidden />
          <button className="primary" id="tGo">Post thread</button>
        </div>
      </section>
      <section className="sheet" id="shPick">
        <div className="grab"></div>
        <h2>Add a piece<button className="x" id="pickClose">Cancel</button></h2>
        <div className="list" id="pickList"></div>
      </section>
      <section className="sheet" id="shMake">
        <div className="grab"></div>
        <h2>Make a thread<button className="x" id="makeClose">Cancel</button></h2>
        <p style={{ fontSize: 13.5, lineHeight: 1.4, color: 'var(--mu)', margin: '0 0 4px' }}>Pick the pieces. They stay in your feed as their own cards, and the thread gets its own captions.</p>
        <div className="list" id="makeList"></div>
        <div className="foot"><button className="primary" id="makeGo">Make thread</button></div>
      </section>
      <div className="toast" id="toast"><span id="toastT"></span><button id="toastU">Undo</button></div>
    </div>
  );
}
