"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";

const MIN_FONT_PX = 10;

/**
 * Keeps a figure on one line: it renders at the size its CSS gives it, and
 * shrinks only when the text is wider than the space available. It grows back
 * when the space does.
 *
 * The parent must give it a definite width (e.g. `flex: 1; min-width: 0`).
 */
export function FitText({
  as: Tag = "strong",
  fit = true,
  className,
  style,
  children,
}: {
  as?: "strong" | "h2";
  /** Off while the slot holds a skeleton or an error rather than a figure. */
  fit?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  const baseFontSize = style?.fontSize;

  const refit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // Back to the designed size first, so the measurement is of that size.
    el.style.fontSize =
      baseFontSize == null ? "" : typeof baseFontSize === "number" ? `${baseFontSize}px` : baseFontSize;
    if (!fit || el.clientWidth === 0 || el.scrollWidth <= el.clientWidth) return;

    let size = Math.floor(parseFloat(getComputedStyle(el).fontSize) * (el.clientWidth / el.scrollWidth) * 2) / 2;
    size = Math.max(MIN_FONT_PX, size);
    el.style.fontSize = `${size}px`;
    // Rounding can leave it a hair too wide.
    while (el.scrollWidth > el.clientWidth && size > MIN_FONT_PX) {
      size = Math.max(MIN_FONT_PX, size - 0.5);
      el.style.fontSize = `${size}px`;
    }
  }, [baseFontSize, fit]);

  // Every render: the figure itself may have changed.
  useLayoutEffect(refit);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      // Our own font changes alter the height only; react to width alone.
      if (el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      refit();
    });
    observer.observe(el);
    let active = true;
    void document.fonts?.ready.then(() => {
      if (active) refit();
    });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [refit]);

  return (
    <Tag ref={ref} className={className} style={fit ? { ...style, whiteSpace: "nowrap" } : style}>
      {children}
    </Tag>
  );
}
