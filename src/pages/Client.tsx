import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotification } from '../context/NotificationContext';
import { resolveClientAutoInstallModIds } from '../config/clientDefaults';
import { filterInstancesForMode, getOpenClientCreateOptions } from '../utils/instanceTypes';
import { installLuxClientMod, loadLuxModInfo } from '../utils/luxMod';
import { Button } from '../components/ui/button';
import { Play, Download, Loader2, RefreshCw, Puzzle, CheckCircle2, Square, Lock, Keyboard, MousePointerClick } from 'lucide-react';
import { getClientVersionArt, getClientDropName, groupClientVersions, useVersionArt } from '../utils/clientVersionArt';

const navigate = (view: string) => window.dispatchEvent(new CustomEvent('lux:navigate', { detail: { view } }));

const LAST_VERSION_KEY = 'lux.client.lastVersion';
const readLastVersion = () => {
    try {
        return window.localStorage.getItem(LAST_VERSION_KEY) || '';
    } catch {
        return '';
    }
};
const writeLastVersion = (version: string) => {
    try {
        window.localStorage.setItem(LAST_VERSION_KEY, version);
    } catch {
        /* only a convenience */
    }
};

function Client() {
    const { t } = useTranslation();
    const { addNotification } = useNotification();

    const [availableVersions, setAvailableVersions] = useState<string[]>([]);
    const [instances, setInstances] = useState<any[]>([]);
    const [selectedVersion, setSelectedVersion] = useState('');
    const [isLoadingVersions, setIsLoadingVersions] = useState(true);
    const [isBusy, setIsBusy] = useState(false);
    const [configuredModIds, setConfiguredModIds] = useState<string[]>([]);
    const [updates, setUpdates] = useState<Record<string, any>>({});
    const [isUpdating, setIsUpdating] = useState(false);
    const [installState, setInstallState] = useState({ active: false, instanceName: '', progress: 0 });
    const [running, setRunning] = useState<Record<string, string>>({});
    const [mods, setMods] = useState<any[]>([]);
    const [loadingMods, setLoadingMods] = useState(false);
    const launchAfterInstall = useRef('');

    const resolveConfiguredModIds = (settings: any) => {
        if (Array.isArray(settings?.openClientAutoInstallMods)) {
            return resolveClientAutoInstallModIds(settings.openClientAutoInstallMods);
        }
        return resolveClientAutoInstallModIds();
    };

    const loadVersions = async () => {
        setIsLoadingVersions(true);
        try {
            const [supportedRes, luxInfo] = await Promise.all([
                window.electronAPI.getSupportedGameVersions('Fabric'),
                loadLuxModInfo()
            ]);

            if (supportedRes?.success && Array.isArray(supportedRes.versions) && supportedRes.versions.length > 0) {
                const allFabricVersions = supportedRes.versions
                    .filter((version: any) => /^\d+\.\d+(\.\d+)?$/.test(version))
                    .map((version: any) => String(version));
                // The Lux Client mod is mandatory here, so once it is released only offer versions it exists for.
                const luxFabricVersions = luxInfo.released
                    ? allFabricVersions.filter((version: string) => luxInfo.versions.includes(version))
                    : [];
                const fabricVersions = luxFabricVersions.length > 0 ? luxFabricVersions : allFabricVersions.slice(0, 8);

                setAvailableVersions(fabricVersions);
                setSelectedVersion((prev) => {
                    if (prev && fabricVersions.includes(prev)) return prev;
                    const remembered = readLastVersion();
                    return remembered && fabricVersions.includes(remembered) ? remembered : fabricVersions[0] || '';
                });
                return;
            }

            const vanillaRes = await window.electronAPI.getVanillaVersions();
            if (vanillaRes?.success && Array.isArray(vanillaRes.versions)) {
                const releaseVersions = vanillaRes.versions
                    .filter((version: any) => version.type === 'release')
                    .map((version: any) => version.id)
                    .slice(0, 8);
                setAvailableVersions(releaseVersions);
                setSelectedVersion((prev) => (prev && releaseVersions.includes(prev) ? prev : releaseVersions[0] || ''));
            } else {
                setAvailableVersions([]);
                setSelectedVersion('');
            }
        } catch (error) {
            console.error('[Client] Failed to load versions:', error);
            addNotification(t('client_page.errors.load_versions', 'Could not load versions.'), 'error');
            setAvailableVersions([]);
            setSelectedVersion('');
        } finally {
            setIsLoadingVersions(false);
        }
    };

    const loadInstances = async () => {
        try {
            const list = await window.electronAPI.getInstances();
            setInstances(filterInstancesForMode(list, 'client'));
        } catch (error) {
            console.error('[Client] Failed to load instances:', error);
        }
    };

    const loadClientSettings = async () => {
        try {
            const settingsRes = await window.electronAPI.getSettings();
            if (settingsRes?.success) {
                setConfiguredModIds(resolveConfiguredModIds(settingsRes.settings));
            }
        } catch (error) {
            console.error('[Client] Failed to load settings:', error);
        }
    };

    const loadMods = async (instanceName: string) => {
        setLoadingMods(true);
        try {
            const res = await window.electronAPI.getMods(instanceName);
            setMods(res?.success && Array.isArray(res.mods) ? res.mods : []);
        } catch {
            setMods([]);
        } finally {
            setLoadingMods(false);
        }
    };

    const checkForUpdates = async (instanceName: string) => {
        try {
            const modsRes = await window.electronAPI.getMods(instanceName);
            if (!modsRes?.success || !Array.isArray(modsRes.mods)) {
                setUpdates({});
                return;
            }

            const contentToCheck = modsRes.mods
                .filter((mod: any) => mod.projectId)
                .map((mod: any) => ({
                    projectId: mod.projectId,
                    versionId: mod.versionId,
                    source: mod.source,
                    type: 'mod',
                    name: mod.name
                }));

            if (contentToCheck.length === 0) {
                setUpdates({});
                return;
            }

            const res = await window.electronAPI.checkUpdates(instanceName, contentToCheck);
            if (!res?.success || !Array.isArray(res.updates)) {
                setUpdates({});
                return;
            }

            const nextUpdates: Record<string, any> = {};
            res.updates.forEach((item: any) => {
                nextUpdates[item.projectId] = item;
            });
            setUpdates(nextUpdates);
        } catch (error) {
            console.error('[Client] Failed to check updates:', error);
            setUpdates({});
        }
    };

    const installConfiguredMods = async (instanceName: string, mcVersion: string) => {
        if (!configuredModIds.length) return;

        for (const projectId of configuredModIds) {
            try {
                const versionsRes = await window.electronAPI.getModVersions(projectId, ['fabric'], [mcVersion]);
                if (!versionsRes?.success || !Array.isArray(versionsRes.versions) || versionsRes.versions.length === 0) {
                    continue;
                }

                const targetVersion = versionsRes.versions[0];
                const file = targetVersion.files?.find((entry: any) => entry.primary) || targetVersion.files?.[0];
                if (!file) continue;

                await window.electronAPI.installMod({
                    instanceName,
                    projectId,
                    versionId: targetVersion.id,
                    filename: file.filename,
                    url: file.url,
                    projectType: 'mod'
                });
            } catch (error) {
                console.error(`[Client] Failed to auto-install mod ${projectId}:`, error);
            }
        }
    };

    // Lux Client is mandatory in the client: install it, update it, or put it back if it went missing.
    const ensureLuxMod = async (instanceName: string, mcVersion: string) => {
        try {
            const status = await window.electronAPI.getLuxModStatus(instanceName, { force: false });
            // No jar published for this version (yet): nothing to enforce.
            if (status?.success && !status.available) return true;
            const needsInstall = !status?.success || !status.installed || status.disabled || status.updateAvailable;
            if (!needsInstall) return true;

            const res = await installLuxClientMod(instanceName, mcVersion);
            if (res?.success) return true;

            // An update that failed still leaves a working Lux Client in place.
            if (status?.success && status.installed && !status.disabled) return true;

            addNotification(t('lux_mod.install_failed', 'Could not install Lux Client: {{error}}', { error: res?.error || 'unknown error' }), 'error');
            return false;
        } catch (error: any) {
            addNotification(t('lux_mod.install_failed', 'Could not install Lux Client: {{error}}', { error: error.message }), 'error');
            return false;
        }
    };

    const launch = async (instance: any) => {
        if (!instance) return;
        setIsBusy(true);
        try {
            const luxReady = await ensureLuxMod(instance.name, instance.version);
            if (!luxReady) return;

            const result = await window.electronAPI.launchGame(instance.name);
            if (result?.success) {
                setRunning((prev) => ({ ...prev, [instance.name]: 'launching' }));
            } else if (!result?.modIssues) {
                addNotification(t('client_page.errors.play', 'Could not start client: {{error}}', { error: result?.error || 'unknown error' }), 'error');
            }
        } catch (error: any) {
            addNotification(t('client_page.errors.play', 'Could not start client: {{error}}', { error: error.message }), 'error');
        } finally {
            setIsBusy(false);
        }
    };

    useEffect(() => {
        loadVersions();
        loadInstances();
        loadClientSettings();

        const removeStatusListener = window.electronAPI?.onInstanceStatus?.(({ instanceName, status }: any) => {
            if (status === 'launching' || status === 'running') {
                setRunning((prev) => ({ ...prev, [instanceName]: status }));
            } else if (status === 'stopped' || status === 'error' || status === 'deleted') {
                setRunning((prev) => {
                    const next = { ...prev };
                    delete next[instanceName];
                    return next;
                });
            }
            if (status === 'ready' || status === 'stopped' || status === 'deleted' || status === 'error') {
                loadInstances();
            }
        });

        const removeInstallListener = window.electronAPI?.onInstallProgress?.(({ instanceName, progress }: any) => {
            setInstallState((prev) => {
                if (!prev.instanceName || prev.instanceName !== instanceName) return prev;
                const nextProgress = typeof progress === 'number' ? progress : prev.progress;
                if (nextProgress >= 100) return { active: false, instanceName: '', progress: 100 };
                return { ...prev, active: true, progress: nextProgress };
            });
        });

        return () => {
            if (removeStatusListener) removeStatusListener();
            if (removeInstallListener) removeInstallListener();
        };
    }, []);

    const instanceByVersion = useMemo(() => {
        const map: Record<string, any> = {};
        for (const instance of instances) {
            if (String(instance?.loader || '').toLowerCase() !== 'fabric') continue;
            if (!map[instance.version]) map[instance.version] = instance;
        }
        return map;
    }, [instances]);

    const installedInstance = selectedVersion ? instanceByVersion[selectedVersion] || null : null;

    useEffect(() => {
        if (!installedInstance?.name) {
            setUpdates({});
            setMods([]);
            return;
        }
        checkForUpdates(installedInstance.name);
        loadMods(installedInstance.name);
    }, [installedInstance?.name]);

    // "Install & play": start the game as soon as the background install has finished.
    useEffect(() => {
        if (!launchAfterInstall.current || installState.active) return;
        const instance = instances.find((entry) => entry.name === launchAfterInstall.current);
        if (!instance) return;
        launchAfterInstall.current = '';
        void launch(instance);
    }, [installState.active, instances]);

    const ensureUniqueName = (baseName: string) => {
        const knownNames = new Set(instances.map((instance) => instance.name));
        if (!knownNames.has(baseName)) return baseName;
        let suffix = 2;
        let nextName = `${baseName} (${suffix})`;
        while (knownNames.has(nextName)) {
            suffix += 1;
            nextName = `${baseName} (${suffix})`;
        }
        return nextName;
    };

    const handleInstall = async (version = selectedVersion) => {
        if (!version || isBusy) return;
        const selectedVersion = version;

        setIsBusy(true);
        try {
            let loaderVersion = null;
            try {
                const loaderRes = await window.electronAPI.getLoaderVersions('fabric', selectedVersion);
                if (loaderRes?.success && Array.isArray(loaderRes.versions) && loaderRes.versions.length > 0) {
                    loaderVersion = loaderRes.versions[0].version;
                }
            } catch (error) {
                console.warn('[Client] Failed to resolve loader version, fallback to latest:', error);
            }

            const name = ensureUniqueName(`Client ${selectedVersion}`);
            const result = await window.electronAPI.createInstance(
                name,
                selectedVersion,
                'fabric',
                null,
                loaderVersion,
                getOpenClientCreateOptions()
            );

            if (result?.success) {
                const instanceName = result.instanceName || name;
                setInstallState({ active: true, instanceName, progress: 0 });
                await ensureLuxMod(instanceName, selectedVersion);
                await installConfiguredMods(instanceName, selectedVersion);
                launchAfterInstall.current = instanceName;
                await loadInstances();
            } else {
                addNotification(t('client_page.errors.install', 'Installation failed: {{error}}', { error: result?.error || 'unknown error' }), 'error');
            }
        } catch (error: any) {
            addNotification(t('client_page.errors.install', 'Installation failed: {{error}}', { error: error.message }), 'error');
        } finally {
            setIsBusy(false);
        }
    };

    const handleUpdateAll = async () => {
        if (!installedInstance || isUpdating) return;
        const updateList: any[] = Object.values(updates);
        if (updateList.length === 0) return;

        setIsUpdating(true);
        try {
            for (const updateData of updateList) {
                await window.electronAPI.updateFile({
                    instanceName: installedInstance.name,
                    projectType: updateData.type,
                    oldFileName: updateData.name,
                    newFileName: updateData.filename,
                    url: updateData.downloadUrl
                });
            }
            await checkForUpdates(installedInstance.name);
            await loadMods(installedInstance.name);
            addNotification(t('client_page.updated', 'Updates installed.'), 'success');
        } catch (error: any) {
            addNotification(t('client_page.errors.update', 'Update failed: {{error}}', { error: error.message }), 'error');
        } finally {
            setIsUpdating(false);
        }
    };

    const handleStop = async () => {
        if (!installedInstance) return;
        try {
            await window.electronAPI.killGame?.(installedInstance.name);
        } catch {
            /* the status listener resets the button either way */
        }
    };

    const isInstalling = installState.active;
    const updateCount = Object.keys(updates).length;
    const runState = installedInstance ? running[installedInstance.name] : undefined;
    const enabledMods = mods.filter((mod) => mod.enabled !== false);
    const groups = useMemo(() => groupClientVersions(availableVersions), [availableVersions]);
    const versionArt = useVersionArt();
    const [brokenArt, setBrokenArt] = useState<Record<string, boolean>>({});
    const artFor = (group: { key: string; versions: string[] }) => {
        const url = getClientVersionArt(group, versionArt);
        return url && !brokenArt[url] ? url : '';
    };
    const renderArt = (group: { key: string; versions: string[] }, className: string) => {
        const url = artFor(group);
        if (!url) {
            return <div className={`${className} bg-gradient-to-br from-primary/40 via-card to-background`} />;
        }
        return (
            <img
                src={url}
                alt=""
                draggable={false}
                onError={() => setBrokenArt((prev) => ({ ...prev, [url]: true }))}
                className={`${className} object-cover`}
            />
        );
    };
    const selectedGroup = groups.find((group) => group.versions.includes(selectedVersion)) || null;

    useEffect(() => {
        if (selectedVersion) writeLastVersion(selectedVersion);
    }, [selectedVersion]);

    // Remembers which patch (e.g. 26.1.1) was last picked inside a card that holds several.
    const patchByGroup = useRef<Record<string, string>>({});
    const versionForGroup = (group: { key: string; versions: string[] }) => {
        const remembered = patchByGroup.current[group.key];
        if (remembered && group.versions.includes(remembered)) return remembered;
        return group.versions.find((version) => instanceByVersion[version]) || group.versions[0];
    };

    const selectVersion = (version: string) => {
        if (isInstalling) return;
        const group = groups.find((entry) => entry.versions.includes(version));
        if (group) patchByGroup.current[group.key] = version;
        setSelectedVersion(version);
    };

    const playVersion = (version: string) => {
        if (!version || isBusy || isInstalling || isUpdating) return;
        const instance = instanceByVersion[version];
        if (instance && running[instance.name]) return;
        if (instance) void launch(instance);
        else void handleInstall(version);
    };

    const renderMainButton = () => {
        const base = 'h-14 px-8 text-base font-bold rounded-xl min-w-[230px] shadow-lg shadow-primary/20';
        if (isInstalling) {
            return (
                <Button disabled className={base}>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    {t('client_hub.installing', 'Installing {{progress}}%', { progress: Math.round(installState.progress) })}
                </Button>
            );
        }
        if (runState) {
            return (
                <Button variant="outline" onClick={handleStop} className={base}>
                    {runState === 'launching' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Square className="h-5 w-5" />}
                    {runState === 'launching' ? t('client_hub.starting', 'Starting...') : t('client_hub.stop', 'Stop game')}
                </Button>
            );
        }
        if (installedInstance) {
            return (
                <Button onClick={() => launch(installedInstance)} disabled={isBusy || isUpdating} className={base}>
                    {isBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="h-5 w-5 fill-current" />}
                    {t('client_hub.play', 'Play')}
                </Button>
            );
        }
        return (
            <Button onClick={() => handleInstall()} disabled={isBusy || !selectedVersion || isLoadingVersions} className={base}>
                {isBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
                {t('client_hub.install_and_play', 'Install & play')}
            </Button>
        );
    };

    const statusLine = () => {
        if (isInstalling) return t('client_hub.installing_hint', 'The game starts by itself when everything is downloaded.');
        if (installedInstance) return t('client_hub.ready', 'Ready, {{count}} mods included', { count: enabledMods.length });
        return t('client_hub.not_installed', 'Not installed yet. One click downloads everything you need.');
    };

    return (
        <div className="h-full flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                <div className="px-8 pt-10 pb-8 max-w-7xl mx-auto">
                    {/* headline */}
                    <div className="flex items-end justify-between gap-6 flex-wrap">
                        <div>
                            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.25em] text-primary">
                                <img src="./icon.png" alt="" className="h-5 w-5 object-contain" />
                                Lux Client
                            </div>
                            <h1 className="mt-3 text-5xl font-black tracking-tight text-foreground leading-[1.05]">
                                {t('client_hub.headline', 'Pick your version')}
                            </h1>
                            <p className="mt-3 text-base text-muted-foreground max-w-2xl">
                                {t('client_hub.subline', 'Every card is one Minecraft version with Lux Client built in. Click a card, then press Play.')}
                            </p>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <MousePointerClick className="h-4 w-4 text-primary" />
                            {t('client_hub.double_click_hint', 'Double-click a card to start right away')}
                        </div>
                    </div>

                    {/* version cards */}
                    <div className="mt-8 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5">
                        {isLoadingVersions && groups.length === 0
                            ? Array.from({ length: 6 }).map((_, index) => (
                                <div key={index} className="aspect-video rounded-2xl bg-muted/40 animate-pulse" />
                            ))
                            : groups.map((group, index) => {
                                const active = selectedGroup?.key === group.key;
                                const cardVersion = active ? selectedVersion : versionForGroup(group);
                                const installed = group.versions.some((version) => instanceByVersion[version]);
                                const groupRunning = group.versions.some((version) => instanceByVersion[version] && running[instanceByVersion[version].name]);
                                const dropName = getClientDropName(group.key);
                                return (
                                    <button
                                        key={group.key}
                                        type="button"
                                        data-version={group.key}
                                        onClick={() => selectVersion(cardVersion)}
                                        onDoubleClick={() => {
                                            selectVersion(cardVersion);
                                            playVersion(cardVersion);
                                        }}
                                        onKeyDown={(event) => {
                                            if (event.key === 'Enter') {
                                                event.preventDefault();
                                                selectVersion(cardVersion);
                                                playVersion(cardVersion);
                                            }
                                        }}
                                        className={`group relative aspect-video overflow-hidden rounded-2xl text-left outline-none transition-all duration-200 ${active
                                            ? 'ring-4 ring-primary shadow-2xl shadow-primary/25 -translate-y-0.5'
                                            : 'ring-1 ring-border hover:ring-primary/60 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-primary'}`}
                                    >
                                        {renderArt(group, 'absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-105')}
                                        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                                        <div className="absolute inset-0 bg-gradient-to-r from-black/40 to-transparent" />

                                        <div className="absolute top-3 right-3 flex gap-2">
                                            {index === 0 && (
                                                <span className="rounded-full bg-primary px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-primary-foreground">
                                                    {t('client_hub.newest', 'Newest')}
                                                </span>
                                            )}
                                            {groupRunning ? (
                                                <span className="rounded-full bg-emerald-500 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-white">
                                                    {t('client_hub.running', 'Running')}
                                                </span>
                                            ) : installed && (
                                                <span className="inline-flex items-center gap-1 rounded-full bg-black/55 backdrop-blur px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                                                    <CheckCircle2 className="h-3.5 w-3.5" /> {t('client_hub.installed', 'Installed')}
                                                </span>
                                            )}
                                        </div>

                                        <div className="absolute inset-x-0 bottom-0 p-5 flex items-end justify-between gap-3">
                                            <div className="min-w-0">
                                                <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">
                                                    {dropName || 'Minecraft'}
                                                </div>
                                                <div className="text-3xl font-black tracking-tight text-white drop-shadow-lg">
                                                    Lux {group.key}
                                                </div>
                                            </div>
                                            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition ${active
                                                ? 'bg-primary text-primary-foreground scale-100'
                                                : 'bg-white/15 text-white backdrop-blur scale-90 opacity-0 group-hover:opacity-100 group-hover:scale-100'}`}
                                            >
                                                <Play className="h-5 w-5 fill-current" />
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                    </div>

                    {!isLoadingVersions && groups.length === 0 && (
                        <p className="mt-6 text-sm text-muted-foreground">{t('client_page.no_versions', 'No versions available right now.')}</p>
                    )}

                    <div className="mt-8 flex items-center gap-3 rounded-xl border border-border bg-card/40 px-4 py-3 text-sm text-muted-foreground">
                        <Keyboard className="h-5 w-5 text-primary shrink-0" />
                        {t('client_hub.cosmetics_howto', 'In game press Right Shift and open Cosmetics, the shop is in there.')}
                    </div>
                </div>
            </div>

            {/* play bar */}
            <div className="border-t border-border bg-card/80 backdrop-blur">
                <div className="px-8 py-4 max-w-7xl mx-auto flex flex-wrap items-center gap-5">
                    {selectedGroup && renderArt(selectedGroup, 'h-14 w-24 rounded-lg ring-1 ring-border')}
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-3 flex-wrap">
                            <span className="text-xl font-extrabold text-foreground">
                                Lux Client {selectedVersion || '...'}
                            </span>
                            {selectedGroup && selectedGroup.versions.length > 1 && (
                                <div className="flex gap-1">
                                    {selectedGroup.versions.map((version) => (
                                        <button
                                            key={version}
                                            type="button"
                                            onClick={() => selectVersion(version)}
                                            disabled={isInstalling}
                                            className={`h-7 px-2.5 rounded-md text-xs font-semibold border transition ${version === selectedVersion
                                                ? 'bg-primary/15 text-primary border-primary/50'
                                                : 'border-border text-muted-foreground hover:text-foreground'}`}
                                        >
                                            {version}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                        <div className="mt-1 flex items-center gap-4 text-sm text-muted-foreground flex-wrap">
                            <span className="inline-flex items-center gap-1.5">
                                {installedInstance ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : null}
                                {statusLine()}
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-xs">
                                <Lock className="h-3.5 w-3.5" /> {t('client_hub.lux_always', 'Lux Client mod is always included')}
                            </span>
                        </div>
                        {isInstalling && (
                            <div className="mt-2 h-1.5 w-full max-w-md rounded-full bg-muted overflow-hidden">
                                <div className="h-full bg-primary transition-all" style={{ width: `${Math.max(3, Math.round(installState.progress))}%` }} />
                            </div>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        {installedInstance && updateCount > 0 && !runState && (
                            <Button variant="outline" onClick={handleUpdateAll} disabled={isUpdating || isBusy} className="h-14">
                                {isUpdating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                                {t('client_hub.updates', '{{count}} updates', { count: updateCount })}
                            </Button>
                        )}
                        <Button variant="outline" onClick={() => navigate('mods')} className="h-14" title={t('client_hub.manage_mods', 'Add mods')}>
                            <Puzzle className="h-4 w-4" /> {t('client_hub.mods_button', 'Mods')}
                        </Button>
                        {renderMainButton()}
                    </div>
                </div>
            </div>
        </div>
    );
}

export default Client;
