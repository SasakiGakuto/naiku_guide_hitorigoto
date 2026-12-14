import {config, type Spot} from './data';

export const explorationAreas = {
  'omotesando': ['M01', 'M07', 'M08'],
  'motoise-honden': ['M02', 'M03', 'M09', 'M10'],
  'himurogatake': ['M05', 'M11'],
  'amanoiwato': ['M06', 'M12', 'M13'],
} as const;

export type ExplorationAreaId = keyof typeof explorationAreas;
export const explorationSpotIds = Object.values(explorationAreas).flat() as string[];

export const initialExplorationArea: ExplorationAreaId = 'omotesando';

export const gpsAreaTargets: Record<Exclude<ExplorationAreaId, 'omotesando'>, { spotIds: string[]; radiusMeters: number }> = {
  'motoise-honden': { spotIds: ['M02', 'M03'], radiusMeters: config.sharedRadiusMeters },
  himurogatake: { spotIds: ['M05'], radiusMeters: config.individualRadii.M05 },
  amanoiwato: { spotIds: ['M06'], radiusMeters: config.individualRadii.M06 },
};

export const explorationIntroOptions = [
  { id: 'exploration-curiosity-a', text: 'この近くには、大きな杉や珍しい鳥居があるんだって。どんな姿をしてるのかなぁ' },
  { id: 'exploration-curiosity-b', text: 'この近くには、ちょっと変わったものがいろいろあるんだって。ぼく、見つけられるかなぁ' },
] as const;

export function chooseExplorationIntro(randomValue: number) {
  return explorationIntroOptions[randomValue < 0.5 ? 0 : 1];
}

export function getExplorationArea(spotId?: string): ExplorationAreaId | undefined {
  if (!spotId) return undefined;
  return (Object.entries(explorationAreas) as [ExplorationAreaId, readonly string[]][])
    .find(([, ids]) => ids.includes(spotId))?.[0];
}

export function getAreaSpotIds(areaId?: string): string[] {
  return areaId && areaId in explorationAreas
    ? [...explorationAreas[areaId as ExplorationAreaId]]
    : [];
}

export function nextUndiscoveredSpot(areaId: string, discoveredIds: string[], excludedIds: string[] = []) {
  return getAreaSpotIds(areaId).find(id => !excludedIds.includes(id) && !discoveredIds.includes(id));
}

export function chooseUndiscoveredSpot(areaId: string, discoveredIds: string[], randomValue = Math.random(), excludedIds: string[] = []) {
  const choices = getAreaSpotIds(areaId).filter(id => !excludedIds.includes(id) && !discoveredIds.includes(id));
  return choices[Math.min(choices.length - 1, Math.floor(randomValue * choices.length))];
}

export function discoveryQuestion(spot: Spot) {
  return spot.lines['疑問'] || spot.lines['好奇心'];
}

export function discoveryReaction(spot: Spot, matched: boolean, questionSpot?: Spot) {
  return matched
    ? `あっ、これだ！ぼく、${spot.name}が気になっていたんだ！`
    : `えっ、そっちが先なの？ぼく、${questionSpot?.name ?? 'こっち'}も気になってたのになぁ……`;
}

export function markSpotDiscovered(discoveredIds: string[], spotId: string) {
  if (!explorationSpotIds.includes(spotId) || discoveredIds.includes(spotId)) {
    return { discoveredIds, added: false };
  }
  return { discoveredIds: [...discoveredIds, spotId], added: true };
}

export function routeStopLabels(spotIds: string[], names: Record<string, string>) {
  return ['大江山口内宮駅（出発）', ...spotIds.map((id) => names[id] ?? id), '大江山口内宮駅（帰着）'];
}
