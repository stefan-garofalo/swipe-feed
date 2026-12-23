"use client";
// Notes / source lines with Markdown links and bare http(s) URLs as tappable external links (never X profiles).
// Pointer events stop here so a tap never starts a card swipe.
import { linkifyNotes } from "../model/notes-links";

/** Taps on a link inside a swipeable card open the link; they never start a drag or bubble into card handlers. */
const stopGesture = (event: React.SyntheticEvent) => {
  event.stopPropagation();
};

export const NotesText = ({
  className,
  testId,
  text,
}: {
  readonly className?: string;
  readonly testId?: string;
  readonly text: string;
}) => (
  <p className={className} data-testid={testId}>
    {linkifyNotes(text).map((segment, index) =>
      segment.kind === "text" ? (
        // Segments are positional: the same phrase can appear twice with different surrounding links.
        // oxlint-disable-next-line react/no-array-index-key -- stable within one Notes string
        <span key={index}>{segment.value}</span>
      ) : (
        <a
          className="underline underline-offset-3 hover:text-foreground"
          data-no-drag=""
          href={segment.href}
          // oxlint-disable-next-line react/no-array-index-key -- stable within one Notes string
          key={index}
          onClick={stopGesture}
          onPointerDown={stopGesture}
          rel="noopener noreferrer"
          target="_blank"
        >
          {segment.label}
        </a>
      ),
    )}
  </p>
);
