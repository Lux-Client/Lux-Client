import { useEffect, useState } from 'react';
import { resolveClientAutoInstallModIds } from '../config/clientDefaults';
import { filterInstancesForMode, getOpenClientCreateOptions } from './instanceTypes';
import { ORNITHE_VERSIONS, installLuxClientMod, loadLuxModInfo } from './luxMod';

// The Client tab has one ready-made instance per Lux version. It is created with Lux Client and
// the performance mods as soon as someone opens it; the game itself (status "prepared" until
// then) is downloaded by the backend on the first start.

export const PREPARED_STATUS = 'prepared';
export const isPreparedInstance = (instance: any) => instance?.status === PREPARED_STATUS;

const MAX_VERSIONS_WITHOUT_LUX_LIST = 8;
const PARALLEL_DOWNLOADS = 4;

export const loadClientVersions = async (): Promise<string[]> => {
    const [supported, luxInfo] = await Promise.all([
        window.electronAPI.getSupportedGameVersions('Fabric').catch(() => null),
        loadLuxModInfo()
    ]);
    const fabricVersions: string[] = (supported?.success && Array.isArray(supported.versions) ? supported.versions : [])
        .map((version: unknown) => String(version))
        .filter((version: string) => /^\d+\.\d+(\.\d+)?$/.test(version));

    // Offline there is no Fabric list; the versions Lux Client exists for are still known.
    if (fabricVersions.length === 0) return luxInfo.versions;
    const withLux = [...fabricVersions, ...ORNITHE_VERSIONS].filter((version) => luxInfo.versions.includes(version));
    return withLux.length > 0 ? withLux : fabricVersions.slice(0, MAX_VERSIONS_WITHOUT_LUX_LIST);
};

export const mapClientInstancesByVersion = (instances: any): Record<string, any> => {
    const map: Record<string, any> = {};
    for (const instance of filterInstancesForMode(instances, 'client')) {
        if (String(instance?.loader || '').toLowerCase() !== 'fabric') continue;
        if (!map[instance.version]) map[instance.version] = instance;
    }
    return map;
};

const findClientInstance = async (version: string) => mapClientInstancesByVersion(await window.electronAPI.getInstances())[version] || null;

// ---- which profile the Mods page should open (set by the Mods button of the start page)

let requestedVersion = '';
export const requestClientProfile = (version: string) => { requestedVersion = version; };
export const takeRequestedClientProfile = () => {
    const version = requestedVersion;
    requestedVersion = '';
    return version;
};

// ---- preparing

export type PrepareProgress = { done: number; total: number };

let progressByVersion: Record<string, PrepareProgress> = {};
const listeners = new Set<(value: Record<string, PrepareProgress>) => void>();
const running = new Map<string, Promise<any>>();

const setProgress = (version: string, progress: PrepareProgress | null) => {
    progressByVersion = { ...progressByVersion };
    if (progress) progressByVersion[version] = progress;
    else delete progressByVersion[version];
    listeners.forEach((listener) => listener(progressByVersion));
};

export const usePrepareProgress = () => {
    const [value, setValue] = useState(progressByVersion);
    useEffect(() => {
        listeners.add(setValue);
        setValue(progressByVersion);
        return () => { listeners.delete(setValue); };
    }, []);
    return value;
};

// Set while mods are still being added, so a launcher that was closed in between carries on.
const unfinishedKey = (instanceName: string) => `lux.client.unfinished.${instanceName}`;
const isUnfinished = (instanceName: string) => {
    try {
        return window.localStorage.getItem(unfinishedKey(instanceName)) === '1';
    } catch {
        return false;
    }
};
const setUnfinished = (instanceName: string, value: boolean) => {
    try {
        if (value) window.localStorage.setItem(unfinishedKey(instanceName), '1');
        else window.localStorage.removeItem(unfinishedKey(instanceName));
    } catch {
        /* only needed after an interruption */
    }
};

export const needsPreparing = (instance: any) => !instance || isUnfinished(instance.name);

// false = could not be loaded (try again later), true = installed or not available for this version.
const installClientMod = async (instanceName: string, projectId: string, version: string, allIds: string[]) => {
    try {
        const response = await window.electronAPI.getModVersions(projectId, ['fabric'], [version]);
        // 404: the project was taken off Modrinth, trying again would never help.
        if (!response?.success) return /\b404\b/.test(String(response?.error || ''));
        const target = Array.isArray(response.versions) ? response.versions[0] : null;
        const file = target?.files?.find((entry: any) => entry.primary) || target?.files?.[0];
        if (!file) return true;
        const result = await window.electronAPI.installMod({
            instanceName,
            projectId,
            versionId: target.id,
            filename: file.filename,
            url: file.url,
            projectType: 'mod',
            skipDependencies: allIds
        });
        // The installer reports a download it gave up on as skipped, with the error next to it.
        return Boolean(result?.success && !result.error);
    } catch (error) {
        console.error(`[Client] Could not add mod ${projectId}:`, error);
        return false;
    }
};

const createClientInstance = async (version: string) => {
    let loaderVersion = null;
    try {
        const response = await window.electronAPI.getLoaderVersions('fabric', version);
        if (response?.success && Array.isArray(response.versions)) loaderVersion = response.versions[0]?.version || null;
    } catch {
        /* the installer picks the newest one itself */
    }
    const result = await window.electronAPI.createInstance(`Client ${version}`, version, 'fabric', null, loaderVersion, {
        ...getOpenClientCreateOptions(),
        deferGameInstall: true
    });
    if (!result?.success) throw new Error(result?.error || 'unknown error');
    const instanceName = result.instanceName || `Client ${version}`;
    setUnfinished(instanceName, true);
    return instanceName;
};

const prepare = async (version: string) => {
    const existing = await findClientInstance(version);
    if (existing && !needsPreparing(existing)) return existing;

    const settings = await window.electronAPI.getSettings().catch(() => null);
    const extraIds = settings?.success ? settings.settings?.openClientAutoInstallMods : [];
    const modIds = resolveClientAutoInstallModIds(Array.isArray(extraIds) ? extraIds : []);
    const total = modIds.length + 1;
    let done = 0;
    let complete = true;
    const step = () => setProgress(version, { done: ++done, total });
    setProgress(version, { done, total });

    const instanceName = existing?.name || await createClientInstance(version);

    const lux = await installLuxClientMod(instanceName, version);
    if (!lux?.success) {
        complete = false;
        console.warn('[Client] Lux Client could not be added yet, the start tries again:', lux?.error);
    }
    step();

    // Carrying on after an interruption: what is there already keeps its version.
    const present = existing ? await window.electronAPI.getMods(instanceName).catch(() => null) : null;
    const presentIds = new Set((present?.success ? present.mods || [] : []).map((mod: any) => mod.projectId));
    const queue = modIds.filter((projectId) => !presentIds.has(projectId));
    done += modIds.length - queue.length;
    await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, async () => {
        for (let projectId = queue.shift(); projectId; projectId = queue.shift()) {
            if (!await installClientMod(instanceName, projectId, version, modIds)) complete = false;
            step();
        }
    }));

    // The newest Sodium and the newest Iris do not always run together.
    await window.electronAPI.alignClientMods(instanceName).catch(() => null);

    if (complete) setUnfinished(instanceName, false);
    return await findClientInstance(version) || { name: instanceName, version, loader: 'fabric', status: PREPARED_STATUS };
};

// Returns the ready-made instance of a version and creates it first if it is not there yet.
export const prepareClientInstance = (version: string): Promise<any> => {
    const active = running.get(version);
    if (active) return active;
    const work = prepare(version).finally(() => {
        running.delete(version);
        setProgress(version, null);
    });
    running.set(version, work);
    return work;
};
