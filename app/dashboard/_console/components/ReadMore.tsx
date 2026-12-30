"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const LINE_HEIGHT = 1.5;

/**
 * Keeps a long table cell to a few lines, with "Read more" to open it.
 * The button only shows when the content really is taller than `lines`.
 */
export function ReadMore({ children, lines = 3 }: { children: ReactNode; lines?: number }) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const boxEl = box.current;
    const contentEl = content.current;
    if (!boxEl || !contentEl) return;
    const measure = () => {
      const limit = parseFloat(getComputedStyle(boxEl).fontSize) * LINE_HEIGHT * lines;
      setOverflows(contentEl.offsetHeight > limit + 2);
    };
    measure();
    // The column narrows and widens with the window, so the line count changes.
    const observer = new ResizeObserver(measure);
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [lines]);

  return (
    <div className="cpc-small" style={{ lineHeight: LINE_HEIGHT, overflowWrap: "anywhere" }}>
      <div ref={box} style={open ? undefined : { maxHeight: `${lines * LINE_HEIGHT}em`, overflow: "hidden" }}>
        <div ref={content}>{children}</div>
      </div>
      {overflows ? (
        <button type="button" className="cpc-link" style={{ marginTop: "0.25em" }} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? "Read less" : "Read more"}
        </button>
      ) : null}
    </div>
  );
}
