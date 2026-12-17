import { useEffect, useRef, useState } from "react";

/**
 * "wait" only after the script knows the block is still below the fold, so nothing stays hidden
 * without JavaScript; "play" once it scrolls into view.
 */
export function useSeen<T extends Element>(threshold = 0.35) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState<"wait" | "play" | undefined>();
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      setSeen(entry.isIntersecting ? "play" : "wait");
      if (entry.isIntersecting) observer.disconnect();
    }, { threshold });
    observer.observe(element);
    return () => observer.disconnect();
  }, [threshold]);
  return [ref, seen] as const;
}
