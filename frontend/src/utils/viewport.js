import { useEffect, useState } from 'react';

export const MOBILE_BREAKPOINT = 820;
export const COMPACT_MOBILE_BREAKPOINT = 480;

function readViewportWidth() {
  if (typeof window === 'undefined') return 1280;
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 1280;
}

export function useViewport() {
  const [width, setWidth] = useState(readViewportWidth);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    function handleUpdate() {
      setWidth(readViewportWidth());
    }

    handleUpdate();
    window.addEventListener('resize', handleUpdate);
    window.addEventListener('orientationchange', handleUpdate);

    const mobileMql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`)
        : null;
    const compactMql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(`(max-width: ${COMPACT_MOBILE_BREAKPOINT}px)`)
        : null;

    mobileMql?.addEventListener?.('change', handleUpdate);
    compactMql?.addEventListener?.('change', handleUpdate);

    return () => {
      window.removeEventListener('resize', handleUpdate);
      window.removeEventListener('orientationchange', handleUpdate);
      mobileMql?.removeEventListener?.('change', handleUpdate);
      compactMql?.removeEventListener?.('change', handleUpdate);
    };
  }, []);

  return {
    width,
    isMobile: width <= MOBILE_BREAKPOINT,
    isCompactMobile: width <= COMPACT_MOBILE_BREAKPOINT
  };
}
