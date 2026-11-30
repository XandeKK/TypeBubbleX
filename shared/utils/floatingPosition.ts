export interface RectBounds {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export type FloatingPlacement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';

export interface FloatingPopoverOptions {
  /** Desired popover width in CSS pixels. */
  width: number;
  /** Estimated or measured height of the popover content in CSS pixels. */
  preferredHeight: number;
  /** Maximum height for scrollable menus; defaults to available viewport height. */
  maxHeight?: number;
  /** Preferred side and horizontal alignment relative to the trigger. */
  preferredPlacement?: FloatingPlacement;
  /** Gap between the trigger edge and popover edge in pixels. */
  gap?: number;
  /** Minimum clearance from all four viewport edges in pixels. */
  margin?: number;
  /**
   * When true (scrollable dropdowns like FontCombobox), constrains maxHeight to the
   * chosen side's available space so the menu never covers the trigger input.
   * When false (fixed-height panels like ColorPicker), prefers flipping sides and
   * falls back to clamping within the viewport if neither side alone fits.
   */
  constrainHeightToSide?: boolean;
}

export interface ComputedFloatingPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  side: 'top' | 'bottom';
  placement: FloatingPlacement;
}

/**
 * Computes fixed viewport coordinates (`top`, `left`, `width`, `maxHeight`) for a floating
 * dropdown or popover anchored to `triggerRect`, guaranteeing the overlay stays fully inside
 * the application viewport without clipping at any screen edge.
 */
export function computeFloatingPopoverPosition(
  triggerRect: RectBounds,
  viewport: ViewportSize,
  options: FloatingPopoverOptions
): ComputedFloatingPosition {
  const margin = Math.max(0, options.margin ?? 10);
  const gap = Math.max(0, options.gap ?? 4);
  const preferredPlacement = options.preferredPlacement ?? 'bottom-start';
  const constrainHeightToSide = options.constrainHeightToSide ?? false;

  const vpWidth = Math.max(1, viewport.width);
  const vpHeight = Math.max(1, viewport.height);

  // Clamp width to fit inside the viewport with margins
  const maxAllowedWidth = Math.max(120, vpWidth - margin * 2);
  const width = Math.min(Math.max(120, options.width), maxAllowedWidth);

  // Horizontal alignment + edge clamping
  const alignEnd = preferredPlacement.endsWith('-end');
  const desiredLeft = alignEnd ? triggerRect.right - width : triggerRect.left;
  const maxLeft = Math.max(margin, vpWidth - margin - width);
  const left = Math.round(Math.max(margin, Math.min(desiredLeft, maxLeft)));

  // Vertical space above and below the trigger
  const spaceBelow = Math.max(0, vpHeight - triggerRect.bottom - gap - margin);
  const spaceAbove = Math.max(0, triggerRect.top - gap - margin);
  const preferTop = preferredPlacement.startsWith('top');
  const maxViewportHeight = Math.max(80, vpHeight - margin * 2);
  const requestedHeight = Math.max(80, options.preferredHeight);

  let side: 'top' | 'bottom';
  if (preferTop) {
    side =
      spaceAbove >= requestedHeight || spaceAbove >= spaceBelow ? 'top' : 'bottom';
  } else {
    side =
      spaceBelow >= requestedHeight || spaceBelow >= spaceAbove ? 'bottom' : 'top';
  }

  let top: number;
  let maxHeight: number;

  if (constrainHeightToSide) {
    const sideSpace = side === 'bottom' ? spaceBelow : spaceAbove;
    const cap = options.maxHeight ? Math.min(options.maxHeight, maxViewportHeight) : maxViewportHeight;
    // If side space is reasonably usable (>= 96px), keep the dropdown cleanly clear of the trigger.
    // Otherwise clamp inside viewport so it remains accessible even on very cramped screens.
    if (sideSpace >= 96) {
      maxHeight = Math.max(96, Math.min(cap, sideSpace));
      const renderedHeight = Math.min(requestedHeight, maxHeight);
      top =
        side === 'bottom'
          ? triggerRect.bottom + gap
          : triggerRect.top - gap - renderedHeight;
    } else {
      maxHeight = Math.min(cap, maxViewportHeight);
      const renderedHeight = Math.min(requestedHeight, maxHeight);
      top = Math.max(margin, vpHeight - margin - renderedHeight);
    }
    const renderedHeight = Math.min(requestedHeight, maxHeight);
    top = Math.round(
      Math.max(margin, Math.min(top, Math.max(margin, vpHeight - margin - renderedHeight)))
    );
  } else {
    const cap = options.maxHeight ? Math.min(options.maxHeight, maxViewportHeight) : maxViewportHeight;
    maxHeight = cap;
    const effectiveHeight = Math.min(requestedHeight, maxHeight);

    if (side === 'bottom' && spaceBelow >= effectiveHeight) {
      top = triggerRect.bottom + gap;
    } else if (side === 'top' && spaceAbove >= effectiveHeight) {
      top = triggerRect.top - gap - effectiveHeight;
    } else if (side === 'bottom') {
      top = Math.min(triggerRect.bottom + gap, vpHeight - margin - effectiveHeight);
    } else {
      top = Math.max(margin, triggerRect.top - gap - effectiveHeight);
    }

    top = Math.round(
      Math.max(margin, Math.min(top, Math.max(margin, vpHeight - margin - effectiveHeight)))
    );
  }

  const horizontalSuffix = alignEnd ? 'end' : 'start';
  const placement: FloatingPlacement = `${side}-${horizontalSuffix}`;

  return {
    top,
    left,
    width: Math.round(width),
    maxHeight: Math.round(maxHeight),
    side,
    placement,
  };
}
