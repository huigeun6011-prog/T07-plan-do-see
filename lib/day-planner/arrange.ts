import type { DopingItem } from "../doping-items";
import { DAY_PLAN } from "../limits";
import { blockFillMetrics, isOpener, segmentTransitionMinutes, sumMeso, sumMinutes, topLevel, transitionMinutesFor } from "./metrics";
import { fillFreeChunks, joinPinnedFreeParts, orderedFreeGroups, packingParts, packOwn } from "./packing";
import { comparePinRanges, mustDoRank, type PinRange } from "./pin-ranges";
import { batchBoss, groupRuns } from "./runs";
import { activeItems, orderBlock, walkRuns } from "./simulate";
import type { Block, BlockLevel, CharacterRuns, MustDos, Packing, Plan, Run, Segment, SegmentPart, UnitRun } from "./types";

const { SWITCH_MINUTES } = DAY_PLAN;

export function finish(
  characters: CharacterRuns[], packings: Packing[][], items: readonly DopingItem[],
  ranges?: ReadonlyMap<string, PinRange>, mustDos?: MustDos, packFreeRuns = false,
): Plan {
  const required = activeItems(items);
  const ordered = characters.flatMap(({ characterId }, index) => {
    const packedParts = packings[index].flatMap(packingParts);
    const orderedFree = mustDos && packedParts.some((part) => part.some((run) => Object.hasOwn(mustDos, run.todoId)));
    const parts = orderedFree ? joinPinnedFreeParts(packedParts) : packedParts;
    const runs = parts.flat();
    if (!runs.length) return [];
    return [{
      characterId, parts, orderedFree, minutes: sumMinutes(runs), meso: sumMeso(runs), level: topLevel(runs.filter(isOpener)),
    }];
  }).sort((a, b) => comparePinRanges(ranges?.get(a.characterId), ranges?.get(b.characterId)) ||
    b.level - a.level || b.meso - a.meso);

  let minutes = 0;
  let transitionMinutes = 0;
  const warnings: Plan["warnings"] = [];
  const segments = ordered.map(({ characterId, parts, orderedFree, minutes: runMinutes, meso }, index): Segment => {
    if (index) minutes += SWITCH_MINUTES;
    const startMinute = minutes + transitionMinutes;
    minutes += runMinutes;
    let start = startMinute;
    const expires = required.map(() => -Infinity);
    const orderedParts: SegmentPart[] = [];
    const blocks: Block[] = [];
    const freeRuns: UnitRun[] = [];
    for (const part of parts) {
      if (!part.some(isOpener)) {
        const chunks = orderedFree ? orderedFreeGroups(part).map(({ runs }) => runs) :
          packFreeRuns ? fillFreeChunks(part) : [part];
        const previous = orderedParts.at(-1);
        if (!packFreeRuns && previous && !previous.block) previous.runs.push(...part);
        else for (const chunk of chunks) orderedParts.push({ runs: [...chunk] });
        freeRuns.push(...chunks.flat());
        start += sumMinutes(part);
        continue;
      }
      const runs = orderBlock(part, required, expires, start);
      if (mustDos) runs.sort((a, b) => mustDoRank(mustDos[a.todoId]) - mustDoRank(mustDos[b.todoId]));
      const duration = sumMinutes(runs);
      const metrics = blockFillMetrics(runs, duration);
      if (metrics.underfilled) warnings.push({ kind: "underfilled-block", characterId, fill: metrics.fill });
      walkRuns(runs, required, expires, start);
      start += duration;
      const blockTransitions = transitionMinutesFor(runs);
      const block: Block = {
        runs, level: topLevel(runs) as BlockLevel, minutes: duration,
        transitionMinutes: blockTransitions, slackMinutes: blockTransitions,
        ...metrics,
      };
      blocks.push(block);
      orderedParts.push({ runs, block });
    }
    const segmentTransitions = segmentTransitionMinutes(orderedParts);
    transitionMinutes += segmentTransitions;
    return {
      characterId, startMinute, minutes: runMinutes, transitionMinutes: segmentTransitions, slackMinutes: segmentTransitions,
      meso, blocks, freeRuns, parts: orderedParts,
    };
  });

  if (!segments.length) {
    const shortest = characters.flatMap(({ runs }) => runs).reduce<UnitRun | undefined>(
      (best, run) => !best || run.unitMinutes < best.unitMinutes ? run : best, undefined,
    );
    if (shortest) warnings.push({ kind: "shortest-run", title: shortest.title ?? shortest.todoId, minutes: shortest.unitMinutes });
  }
  return { segments, minutes, transitionMinutes, meso: segments.reduce((sum, segment) => sum + segment.meso, 0), warnings };
}

export function arrange(runs: readonly Run[], items: readonly DopingItem[]): Plan {
  const characters = groupRuns(runs.map(batchBoss));
  return finish(characters, characters.map(({ runs }) => [packOwn(runs)]), items);
}
