import {
  DisplayInfo,
  PresentationLayoutMode,
  StartPresentationOptions,
} from '@shared/ipc/channels';

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PresentationWindowPlan {
  layoutMode: PresentationLayoutMode;
  audienceDisplayId: number | null;
  presenterDisplayId: number | null;
  openPresenter: boolean;
  audienceFullscreen: boolean;
  audienceBounds: WindowBounds;
  presenterBounds: WindowBounds;
}

/**
 * Pure deterministic display placement planner for Presentation Mode (SPEC.md §7.1).
 * - Multi-monitor (>= 2 displays) in 'auto': Audience goes fullscreen on secondary display,
 *   Presenter Tool opens on primary display (unless explicitly overridden by display IDs).
 * - Single-monitor (1 display) in 'auto': Audience opens fullscreen alone; user can still
 *   toggle Presenter Tool on demand or launch in 'dual-preview' side-by-side mode.
 * - 'dual-preview': Always opens BOTH Audience and Presenter windows. On 1 display they are
 *   placed cleanly side-by-side (Presenter left, Audience right) inside workArea.
 */
export function resolvePresentationWindowPlan(
  displays: DisplayInfo[],
  options: StartPresentationOptions = {},
): PresentationWindowPlan {
  const layoutMode: PresentationLayoutMode = options.layoutMode ?? 'auto';
  const primary =
    displays.find((d) => d.isPrimary) ??
    displays[0] ?? {
      id: 0,
      label: 'Primary Display',
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1,
      isPrimary: true,
    };

  const secondary = displays.find((d) => d.id !== primary.id) ?? null;
  const hasMultiple = displays.length >= 2 && secondary !== null;

  const findDisplay = (id?: number): DisplayInfo | null =>
    id !== undefined ? (displays.find((d) => d.id === id) ?? null) : null;

  let audienceDisplay: DisplayInfo;
  let presenterDisplay: DisplayInfo;

  if (hasMultiple) {
    const requestedAudience = findDisplay(options.audienceDisplayId);
    const requestedPresenter = findDisplay(options.presenterDisplayId);

    if (requestedAudience && requestedPresenter) {
      audienceDisplay = requestedAudience;
      presenterDisplay = requestedPresenter;
    } else if (requestedAudience) {
      audienceDisplay = requestedAudience;
      presenterDisplay =
        displays.find((d) => d.id !== audienceDisplay.id) ?? primary;
    } else if (requestedPresenter) {
      presenterDisplay = requestedPresenter;
      audienceDisplay =
        displays.find((d) => d.id !== presenterDisplay.id) ?? secondary;
    } else {
      // Standard dual-monitor default: Secondary = Audience projection, Primary = Presenter Tool
      audienceDisplay = secondary;
      presenterDisplay = primary;
    }
  } else {
    audienceDisplay = findDisplay(options.audienceDisplayId) ?? primary;
    presenterDisplay = findDisplay(options.presenterDisplayId) ?? primary;
  }

  const openPresenter =
    layoutMode === 'dual-preview'
      ? true
      : layoutMode === 'audience-only'
        ? false
        : hasMultiple;

  const sameDisplayDual =
    openPresenter && audienceDisplay.id === presenterDisplay.id;

  const audienceFullscreen =
    options.audienceFullscreen !== undefined
      ? options.audienceFullscreen
      : sameDisplayDual
        ? false
        : true;

  let audienceBounds: WindowBounds;
  let presenterBounds: WindowBounds;

  if (sameDisplayDual && !audienceFullscreen) {
    // Clean side-by-side split on a single monitor (Presenter left 54%, Audience right 46%)
    const wa = primary.workArea;
    const pad = 12;
    const gap = 10;
    const usableW = Math.max(800, wa.width - pad * 2 - gap);
    const usableH = Math.max(540, wa.height - pad * 2);
    const presenterW = Math.round(usableW * 0.54);
    const audienceW = usableW - presenterW;

    presenterBounds = {
      x: wa.x + pad,
      y: wa.y + pad,
      width: presenterW,
      height: usableH,
    };
    audienceBounds = {
      x: wa.x + pad + presenterW + gap,
      y: wa.y + pad,
      width: audienceW,
      height: usableH,
    };
  } else {
    audienceBounds = {
      x: audienceDisplay.bounds.x,
      y: audienceDisplay.bounds.y,
      width: audienceDisplay.bounds.width,
      height: audienceDisplay.bounds.height,
    };

    const pwa = presenterDisplay.workArea;
    const marginX = Math.min(28, Math.round(pwa.width * 0.02));
    const marginY = Math.min(24, Math.round(pwa.height * 0.02));
    presenterBounds = {
      x: pwa.x + marginX,
      y: pwa.y + marginY,
      width: Math.max(900, pwa.width - marginX * 2),
      height: Math.max(600, pwa.height - marginY * 2),
    };
  }

  return {
    layoutMode,
    audienceDisplayId: audienceDisplay.id,
    presenterDisplayId: openPresenter ? presenterDisplay.id : null,
    openPresenter,
    audienceFullscreen,
    audienceBounds,
    presenterBounds,
  };
}
