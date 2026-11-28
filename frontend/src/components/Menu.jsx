import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon.jsx';

const MENU_ESTIMATED_HEIGHT = 280;
const MENU_ESTIMATED_WIDTH = 224;

/**
 * Lightweight dropdown menu ("⋯") rendered with fixed positioning so it is never
 * clipped by scrollable containers. Supports keyboard navigation (ArrowUp/Down/Home/End/Escape).
 */
export function Menu({
  label = 'Mais ações',
  items,
  align = 'right',
  triggerClassName = '',
  triggerContent
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportH = window.innerHeight || 800;
    const viewportW = window.innerWidth || 1200;
    const measuredW = popoverRef.current?.offsetWidth || MENU_ESTIMATED_WIDTH;
    const measuredH = popoverRef.current?.offsetHeight || MENU_ESTIMATED_HEIGHT;
    const openUpwards =
      rect.bottom + measuredH > viewportH && rect.top > viewportH - rect.bottom;
    const next = {};
    if (openUpwards) {
      next.bottom = Math.min(
        Math.max(8, viewportH - rect.top + 6),
        Math.max(8, viewportH - 64)
      );
    } else {
      next.top = Math.min(
        Math.max(8, rect.bottom + 6),
        Math.max(8, viewportH - measuredH - 8)
      );
    }

    if (align === 'right') {
      const rightOffset = Math.max(8, viewportW - rect.right);
      next.right = Math.min(rightOffset, Math.max(8, viewportW - measuredW - 8));
    } else {
      next.left = Math.min(Math.max(8, rect.left), Math.max(8, viewportW - measuredW - 8));
    }
    setPosition(next);
  }, [open, align]);

  useEffect(() => {
    if (!open) return undefined;
    function handlePointer(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    }
    function handleKey(e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    function handleViewportChange() {
      setOpen(false);
    }
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer, { passive: true });
    document.addEventListener('keydown', handleKey, true);
    window.addEventListener('resize', handleViewportChange);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
      document.removeEventListener('keydown', handleKey, true);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [open]);

  function focusMenuItemByDelta(delta) {
    if (!popoverRef.current) return;
    const enabled = Array.from(
      popoverRef.current.querySelectorAll('button[role="menuitem"]:not(:disabled)')
    );
    if (!enabled.length) return;
    const currentIdx = enabled.indexOf(document.activeElement);
    let nextIdx;
    if (delta === 'first') nextIdx = 0;
    else if (delta === 'last') nextIdx = enabled.length - 1;
    else if (currentIdx < 0) nextIdx = delta > 0 ? 0 : enabled.length - 1;
    else nextIdx = (currentIdx + delta + enabled.length) % enabled.length;
    enabled[nextIdx]?.focus();
  }

  function handleMenuKeyDown(e) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setOpen(true);
        requestAnimationFrame(() => focusMenuItemByDelta(e.key === 'ArrowDown' ? 'first' : 'last'));
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusMenuItemByDelta(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusMenuItemByDelta(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusMenuItemByDelta('first');
    } else if (e.key === 'End') {
      e.preventDefault();
      focusMenuItemByDelta('last');
    }
  }

  const visibleItems = (items || []).filter(Boolean);

  return (
    <div
      className="menu"
      ref={rootRef}
      data-menu-open={open || undefined}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={handleMenuKeyDown}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`icon-btn menu-trigger ${open ? 'is-open' : ''} ${triggerClassName}`.trim()}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {triggerContent ?? <Icon name="more" size={16} />}
      </button>
      {open && (
        <div
          ref={popoverRef}
          className="menu-popover"
          role="menu"
          aria-label={label}
          style={position || { visibility: 'hidden' }}
        >
          {visibleItems.map((item, idx) =>
            item.separator ? (
              <div key={`sep-${idx}`} className="menu-separator" role="separator" />
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className={`menu-item ${item.danger ? 'danger' : ''}`.trim()}
                disabled={item.disabled}
                title={item.title}
                onClick={() => {
                  setOpen(false);
                  item.onClick?.();
                }}
              >
                {item.icon && <Icon name={item.icon} size={15} />}
                <span>{item.label}</span>
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
