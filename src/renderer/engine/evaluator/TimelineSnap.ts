import { SlivieProject } from '@shared/schema/project';

export interface TimelineSnapCandidate {
  time: number;
  kind: 'ap' | 'loopEdge' | 'playhead' | 'clipStart' | 'clipEnd' | 'boundary';
  label?: string;
}

export interface TimelineSnapResult {
  snappedTime: number;
  didSnap: boolean;
  matchedCandidate: TimelineSnapCandidate | null;
}

export function collectTimelineSnapCandidates(params: {
  project: SlivieProject;
  playheadTime?: number;
  excludeClipIds?: Set<string>;
  excludeApIds?: Set<string>;
  includePlayhead?: boolean;
}): TimelineSnapCandidate[] {
  const {
    project,
    playheadTime,
    excludeClipIds,
    excludeApIds,
    includePlayhead = true,
  } = params;

  const list: TimelineSnapCandidate[] = [
    { time: 0, kind: 'boundary', label: '00:00' },
    { time: project.settings.duration, kind: 'boundary', label: 'End' },
  ];

  if (includePlayhead && playheadTime !== undefined) {
    list.push({ time: playheadTime, kind: 'playhead', label: 'Playhead' });
  }

  for (const ap of project.actionPoints) {
    if (excludeApIds?.has(ap.id)) continue;
    list.push({ time: ap.time, kind: 'ap', label: ap.name });
    if (ap.loopRegion?.enabled) {
      list.push({
        time: ap.loopRegion.startTime,
        kind: 'loopEdge',
        label: `${ap.name} Loop In`,
      });
      list.push({
        time: ap.loopRegion.endTime,
        kind: 'loopEdge',
        label: `${ap.name} Loop Out`,
      });
    }
  }

  for (const clip of Object.values(project.clips)) {
    if (excludeClipIds?.has(clip.id)) continue;
    list.push({ time: clip.startTime, kind: 'clipStart' });
    list.push({ time: clip.startTime + clip.duration, kind: 'clipEnd' });
  }

  return list;
}

export function computeTimelineSnap(params: {
  rawTime: number;
  candidates: TimelineSnapCandidate[];
  thresholdSeconds: number;
  disableSnap?: boolean;
}): TimelineSnapResult {
  const { rawTime, candidates, thresholdSeconds, disableSnap = false } = params;
  if (disableSnap || thresholdSeconds <= 0) {
    return {
      snappedTime: rawTime,
      didSnap: false,
      matchedCandidate: null,
    };
  }

  let bestDist = Infinity;
  let best: TimelineSnapCandidate | null = null;

  // Prefer AP snap slightly when distances are near-identical
  for (const cand of candidates) {
    const dist = Math.abs(cand.time - rawTime);
    const priorityBonus = cand.kind === 'ap' ? 1e-4 : 0;
    if (dist <= thresholdSeconds && dist - priorityBonus < bestDist) {
      bestDist = dist - priorityBonus;
      best = cand;
    }
  }

  if (!best) {
    return {
      snappedTime: rawTime,
      didSnap: false,
      matchedCandidate: null,
    };
  }

  return {
    snappedTime: best.time,
    didSnap: true,
    matchedCandidate: best,
  };
}

/**
 * Finds the Action Point to which the playhead is currently snapped (within epsilonSeconds).
 * Used for SPEC.md §5.3 AP Snap Editing.
 */
export function findSnappedActionPoint(
  project: SlivieProject,
  playheadTime: number,
  epsilonSeconds = 0.025,
) {
  let bestAp = null;
  let bestDist = Infinity;
  for (const ap of project.actionPoints) {
    if (ap.time <= 0.05) continue;
    const dist = Math.abs(ap.time - playheadTime);
    if (dist <= epsilonSeconds && dist < bestDist) {
      bestDist = dist;
      bestAp = ap;
    }
  }
  return bestAp;
}
