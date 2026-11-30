import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotification } from '../context/NotificationContext';
import { resolveClientAutoInstallModIds } from '../config/clientDefaults';
import { filterInstancesForMode, getOpenClientCreateOptions } from '../utils/instanceTypes';
import { installLuxClientMod, loadLuxModInfo } from '../utils/luxMod';
import { Button } from '../components/ui/button';
import {
    Play,
    Download,
    Loader2,
    RefreshCw,
    Puzzle,
    Sparkles,
    Newspaper,
    FolderOpen,
    CheckCircle2,
    Keyboard,
    ChevronRight,
    Square,
} from 'lucide-react';

const navigate = (view: string) => window.dispatchEvent(new CustomEvent('lux:navigate', { detail: { view } }));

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
    const [news, setNews] = useState<any[]>([]);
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
                setSelectedVersion((prev) => (prev && fabricVersions.includes(prev) ? prev : fabricVersions[0] || ''));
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

    const loadNews = async () => {
        try {
            const res = await window.electronAPI.getNews?.();
            if (res?.success) setNews((res.news || []).slice(0, 3));
        } catch {
            setNews([]);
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
            const status = await window.electronAPI.getLuxModStatus(instanceName, { force: true });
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
            } else {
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
        loadNews();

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

    const handleInstall = async () => {
        if (!selectedVersion || isBusy) return;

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

    const renderMainButton = () => {
        const base = 'h-14 px-8 text-base font-bold rounded-xl min-w-[220px]';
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
            <Button onClick={handleInstall} disabled={isBusy || !selectedVersion || isLoadingVersions} className={base}>
                {isBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
                {t('client_hub.install_and_play', 'Install & play')}
            </Button>
        );
    };

    return (
        <div className="h-full overflow-y-auto custom-scrollbar">
            {/* hero */}
            <section className="relative overflow-hidden border-b border-border">
                <div className="absolute inset-0 bg-gradient-to-br from-primary/25 via-primary/5 to-transparent pointer-events-none" />
                <div className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-primary/20 blur-3xl pointer-events-none" />
                <div className="relative px-8 py-10 max-w-6xl mx-auto">
                    <div className="flex items-center gap-4">
                        <img src="./icon.png" alt="" className="h-14 w-14 object-contain drop-shadow-lg" />
                        <div>
                            <h1 className="text-3xl font-extrabold tracking-tight text-foreground">Lux Client</h1>
                            <p className="text-sm text-muted-foreground mt-1 max-w-xl">
                                {t('client_hub.tagline', 'Pick a version and play. Lux takes care of mods, updates and your cosmetics.')}
                            </p>
                        </div>
                    </div>

                    <div className="mt-8">
                        <div className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-2">
                            {t('client_hub.version', 'Minecraft version')}
                        </div>
                        {isLoadingVersions ? (
                            <div className="flex items-center gap-2 text-sm text-muted-foreground h-10">
                                <Loader2 className="h-4 w-4 animate-spin" /> {t('client_page.loading_versions', 'Loading versions...')}
                            </div>
                        ) : (
                            <div className="flex flex-wrap gap-2">
                                {availableVersions.map((version) => {
                                    const active = version === selectedVersion;
                                    const installed = Boolean(instanceByVersion[version]);
                                    return (
                                        <button
                                            key={version}
                                            type="button"
                                            onClick={() => setSelectedVersion(version)}
                                            disabled={isInstalling}
                                            className={`relative px-4 h-10 rounded-lg text-sm font-semibold border transition ${active
                                                ? 'bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/20'
                                                : 'bg-card/60 border-border text-foreground hover:border-primary/50'}`}
                                        >
                                            {version}
                                            {installed && (
                                                <span
                                                    title={t('client_hub.installed', 'Installed')}
                                                    className={`absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border-2 border-background ${active ? 'bg-foreground' : 'bg-emerald-400'}`}
                                                />
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <div className="mt-8 flex flex-wrap items-center gap-4">
                        {renderMainButton()}
                        <div className="text-sm text-muted-foreground">
                            {installedInstance ? (
                                <span className="inline-flex items-center gap-1.5">
                                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                                    {t('client_hub.ready', 'Ready, {{count}} mods included', { count: enabledMods.length })}
                                </span>
                            ) : isInstalling ? (
                                t('client_hub.installing_hint', 'The game starts by itself when everything is downloaded.')
                            ) : (
                                t('client_hub.not_installed', 'Not installed yet. One click downloads everything you need.')
                            )}
                        </div>
                        {installedInstance && updateCount > 0 && !runState && (
                            <Button variant="outline" onClick={handleUpdateAll} disabled={isUpdating || isBusy}>
                                {isUpdating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                                {t('client_hub.updates', '{{count}} updates', { count: updateCount })}
                            </Button>
                        )}
                    </div>
                    {isInstalling && (
                        <div className="mt-4 h-1.5 w-full max-w-md rounded-full bg-muted overflow-hidden">
                            <div className="h-full bg-primary transition-all" style={{ width: `${Math.max(3, Math.round(installState.progress))}%` }} />
                        </div>
                    )}
                </div>
            </section>

            {/* cards */}
            <div className="px-8 py-8 max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* mods */}
                <section className="rounded-2xl border border-border bg-card/40 p-5 flex flex-col">
                    <div className="flex items-center gap-2">
                        <Puzzle className="h-4 w-4 text-primary" />
                        <h2 className="text-sm font-semibold">{t('client_hub.mods_title', 'Included mods')}</h2>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                        {t('client_hub.mods_desc', 'Performance mods are already set up for you. Extra mods you add go into every client version.')}
                    </p>
                    <div className="mt-3 flex-1">
                        {!installedInstance ? (
                            <p className="text-xs text-muted-foreground">{t('client_hub.mods_after_install', 'Shows up after the first install.')}</p>
                        ) : loadingMods ? (
                            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                        ) : (
                            <div className="flex flex-wrap gap-1.5">
                                {enabledMods.slice(0, 14).map((mod) => (
                                    <span key={mod.name} className="inline-flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1 text-xs">
                                        {mod.icon && <img src={mod.icon} alt="" className="h-3.5 w-3.5 rounded-sm" />}
                                        <span className="truncate max-w-[140px]">{String(mod.title || mod.name).replace(/\.jar$/i, '')}</span>
                                    </span>
                                ))}
                                {enabledMods.length > 14 && (
                                    <span className="rounded-md bg-muted/50 px-2 py-1 text-xs text-muted-foreground">+{enabledMods.length - 14}</span>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="mt-4 flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => navigate('mods')}>
                            {t('client_hub.manage_mods', 'Add mods')} <ChevronRight className="h-4 w-4" />
                        </Button>
                        {installedInstance && (
                            <Button size="sm" variant="ghost" onClick={() => window.electronAPI.openInstanceFolder(installedInstance.name)}>
                                <FolderOpen className="h-4 w-4" /> {t('client_hub.open_folder', 'Folder')}
                            </Button>
                        )}
                    </div>
                </section>

                {/* cosmetics */}
                <section className="rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/15 to-card/40 p-5 flex flex-col">
                    <div className="flex items-center gap-2">
                        <Sparkles className="h-4 w-4 text-primary" />
                        <h2 className="text-sm font-semibold">{t('client_hub.cosmetics_title', 'Cosmetics & shop')}</h2>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                        {t('client_hub.cosmetics_desc', 'Wings, auras, shields, capes and emotes that other Lux players see too.')}
                    </p>
                    <div className="mt-4 flex-1 flex items-center">
                        <div className="flex items-center gap-3 rounded-xl bg-background/50 border border-border px-4 py-3">
                            <Keyboard className="h-5 w-5 text-primary shrink-0" />
                            <p className="text-sm">
                                {t('client_hub.cosmetics_howto', 'In game press Right Shift and open Cosmetics, the shop is in there.')}
                            </p>
                        </div>
                    </div>
                    <div className="mt-4 flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => navigate('skins')}>
                            {t('client_hub.skins', 'Change skin')} <ChevronRight className="h-4 w-4" />
                        </Button>
                    </div>
                </section>

                {/* news */}
                <section className="rounded-2xl border border-border bg-card/40 p-5 flex flex-col">
                    <div className="flex items-center gap-2">
                        <Newspaper className="h-4 w-4 text-primary" />
                        <h2 className="text-sm font-semibold">{t('client_hub.news_title', 'News')}</h2>
                    </div>
                    <div className="mt-3 space-y-2 flex-1">
                        {news.length === 0 ? (
                            <p className="text-xs text-muted-foreground">{t('common.no_news_available', 'No news available')}</p>
                        ) : news.map((item, index) => (
                            <button
                                key={`${item.title}-${index}`}
                                type="button"
                                onClick={() => item.link && window.electronAPI.openExternal(item.link)}
                                className="w-full text-left rounded-lg px-3 py-2 hover:bg-muted/40 transition"
                            >
                                <div className="text-sm font-medium line-clamp-1">{item.title}</div>
                                {item.description && <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{item.description}</div>}
                            </button>
                        ))}
                    </div>
                </section>
            </div>
        </div>
    );
}

export default Client;
