import { useEffect, useState } from 'react';

// Background art for the version cards in the Client tab: Mojang's official update
// artwork, loaded at runtime from the official launcher patch notes (backend
// data:get-version-art). Only 1.8.9 has its own picture; offline the cards show a plain gradient.

// Name of the game drop each version belongs to; versions without an entry just show "Minecraft".
const DROP_NAMES: Record<string, string> = {
    '1.8.9': 'Bountiful Update',
    '1.20.1': 'Trails & Tales',
    '1.21.1': 'Tricky Trials',
    '1.21.8': 'Chase the Skies',
    '1.21.11': 'Mounts of Mayhem',
    '26.1': 'Tiny Takeover',
};

// Mojang has no artwork that old in the patch notes: a picture taken in the game with Lux Client.
const OWN_ART: Record<string, string> = {
    '1.8.9': './client-art/1.8.9.jpg',
};

export type ClientVersionGroup = { key: string; versions: string[] };
export type VersionArtMap = Record<string, { image: string; title?: string }>;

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

// Patch releases usually reuse the artwork of their drop, so fall back to the
// drop's first release (1.21.8 -> 1.21.6 -> 1.21).
export const getClientVersionArt = (group: ClientVersionGroup, art: VersionArtMap) => {
    for (const version of [...group.versions, group.key]) {
        if (art[version]?.image) return art[version].image;
    }
    if (OWN_ART[group.key]) return OWN_ART[group.key];
    const [major, minor] = group.key.split('.');
    const sameMinor = Object.keys(art)
        .filter((version) => version.split('.')[0] === major && version.split('.')[1] === minor)
        .sort(compareDesc)
        .filter((version) => compareDesc(version, group.key) >= 0);
    return sameMinor.length > 0 ? art[sameMinor[0]].image : '';
};

export const getClientDropName = (groupKey: string) => DROP_NAMES[groupKey] || '';

let artPromise: Promise<VersionArtMap> | null = null;
const loadVersionArt = () => {
    if (!artPromise) {
        artPromise = (async () => {
            try {
                const res = await window.electronAPI.getVersionArt?.();
                return res?.success && res.versions ? res.versions as VersionArtMap : {};
            } catch {
                return {};
            }
        })();
    }
    return artPromise;
};

export const useVersionArt = () => {
    const [art, setArt] = useState<VersionArtMap>({});
    useEffect(() => {
        let cancelled = false;
        loadVersionArt().then((next) => {
            if (!cancelled) setArt(next);
        });
        return () => {
            cancelled = true;
        };
    }, []);
    return art;
};
