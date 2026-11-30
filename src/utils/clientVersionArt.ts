// Background art for the version cards in the Client tab.
// The pictures are our own pixel-art scenes (public/assets/client-versions),
// no Mojang key art. Drop a <version>.png there to give a version its own card.
const ART_KEYS = ['26.3', '26.2', '26.1', '1.21.11', '1.21.8', '1.21.1', '1.20.1'];

// Name of the game drop each version belongs to; versions without an entry just show "Minecraft".
const DROP_NAMES: Record<string, string> = {
    '1.20.1': 'Trails & Tales',
    '1.21.1': 'Tricky Trials',
    '1.21.8': 'Chase the Skies',
    '1.21.11': 'Mounts of Mayhem',
    '26.1': 'Tiny Takeover',
};

export type ClientVersionGroup = { key: string; versions: string[] };

const compareDesc = (left: string, right: string) => right.localeCompare(left, undefined, { numeric: true });

// Year-based versions (26.1, 26.1.1, 26.1.2) are patches of one drop and share a card;
// classic 1.x versions each get their own card.
export const getClientVersionGroupKey = (version: string) => {
    const match = /^(\d+)\.(\d+)(?:\.\d+)?$/.exec(version);
    if (match && Number(match[1]) >= 20) return `${match[1]}.${match[2]}`;
    return version;
};

export const groupClientVersions = (versions: string[]): ClientVersionGroup[] => {
    const map = new Map<string, string[]>();
    for (const version of versions) {
        const key = getClientVersionGroupKey(version);
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(version);
    }
    return [...map.entries()]
        .map(([key, list]) => ({ key, versions: [...list].sort(compareDesc) }))
        .sort((left, right) => compareDesc(left.key, right.key));
};

export const getClientVersionArt = (groupKey: string) => {
    if (ART_KEYS.includes(groupKey)) return `./assets/client-versions/${groupKey}.png`;
    // Unknown version: reuse a picture, picked stably from the version string.
    let hash = 0;
    for (const char of groupKey) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return `./assets/client-versions/${ART_KEYS[hash % ART_KEYS.length]}.png`;
};

export const getClientDropName = (groupKey: string) => DROP_NAMES[groupKey] || '';
