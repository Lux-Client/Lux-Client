import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Boxes, CheckCircle2, Layers, Loader2, Lock, Play, Settings2 } from 'lucide-react';
import { useNotification } from '../context/NotificationContext';
import { isIncludedClientMod } from '../config/clientDefaults';
import ModsForAllVersions from '../components/client/ModsForAllVersions';
import { Button } from '../components/ui/button';
import { getClientDropName, getClientVersionArt, groupClientVersions, useVersionArt } from '../utils/clientVersionArt';
import { isLuxModFileName } from '../utils/luxMod';
import {
    isPreparedInstance,
    loadClientVersions,
    mapClientInstancesByVersion,
    needsPreparing,
    prepareClientInstance,
    takeRequestedClientProfile,
    usePrepareProgress
} from '../utils/clientProfiles';

type Tab = 'profiles' | 'all';
type ModCounts = { included: number; own: number };

type Props = {
    runningInstances: Record<string, string>;
    renderInstance: (instance: any, onBack: () => void, onInstanceUpdate: (instance: any) => void) => React.ReactNode;
};

const countMods = (mods: any[]): ModCounts => {
    const others = mods.filter((mod) => !isLuxModFileName(mod.name));
    const included = others.filter((mod) => isIncludedClientMod(mod.projectId)).length;
    return { included, own: others.length - included };
};

// The Mods page of the Client tab: one ready-made instance per Lux version. Opening one shows
// the normal instance page, so mods, packs, worlds and settings work like in the launcher.
function ClientMods({ runningInstances, renderInstance }: Props) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    const [tab, setTab] = useState<Tab>('profiles');
    const [versions, setVersions] = useState<string[]>([]);
    const [loading, setLoading] = useState(true);
    const [instances, setInstances] = useState<Record<string, any>>({});
    const [counts, setCounts] = useState<Record<string, ModCounts>>({});
    const [openVersion, setOpenVersion] = useState(takeRequestedClientProfile);
    const [pickedVersion, setPickedVersion] = useState<Record<string, string>>({});
    const [starting, setStarting] = useState('');
    const [brokenArt, setBrokenArt] = useState<Record<string, boolean>>({});
    const progress = usePrepareProgress();
    const art = useVersionArt();
    const groups = useMemo(() => groupClientVersions(versions), [versions]);

    const loadInstances = async () => {
        try {
            const map = mapClientInstancesByVersion(await window.electronAPI.getInstances());
            setInstances(map);
            const entries = await Promise.all(Object.entries(map).map(async ([version, instance]) => {
                const response = await window.electronAPI.getMods(instance.name).catch(() => null);
                return [version, countMods(response?.success && Array.isArray(response.mods) ? response.mods : [])] as const;
            }));
            setCounts(Object.fromEntries(entries));
        } catch (error) {
            console.error('[ClientMods] Could not load the client instances:', error);
        }
    };

    const prepare = async (version: string) => {
        try {
            return await prepareClientInstance(version);
        } catch (error: any) {
            addNotification(t('client_profiles.prepare_failed', 'Could not set up this version: {{error}}', { error: error.message }), 'error');
            return null;
        } finally {
            await loadInstances();
        }
    };

    useEffect(() => {
        void Promise.all([loadClientVersions().then(setVersions).catch(() => {}), loadInstances()]).finally(() => setLoading(false));

        return window.electronAPI.onInstanceStatus?.(({ status }: any) => {
            if (['stopped', 'ready', 'deleted', 'error', 'running'].includes(status)) void loadInstances();
        });
    }, []);

    // Opening a version that has no instance yet sets it up; a failed attempt goes back to the list.
    useEffect(() => {
        if (!openVersion || loading || !needsPreparing(instances[openVersion])) return;
        void prepare(openVersion).then((instance) => {
            if (!instance) setOpenVersion('');
        });
    }, [openVersion, loading]);

    const play = async (version: string) => {
        if (starting) return;
        setStarting(version);
        try {
            const existing = instances[version];
            const instance = needsPreparing(existing) ? await prepare(version) : existing;
            if (!instance) return;
            const result = await window.electronAPI.launchGame(instance.name);
            if (!result?.success && !result?.modIssues) {
                addNotification(t('client_page.errors.play', 'Could not start client: {{error}}', { error: result?.error || 'unknown error' }), 'error');
            }
        } catch (error: any) {
            addNotification(t('client_page.errors.play', 'Could not start client: {{error}}', { error: error.message }), 'error');
        } finally {
            setStarting('');
        }
    };

    const closeProfile = () => {
        setOpenVersion('');
        void loadInstances();
    };

    if (openVersion) {
        const instance = instances[openVersion];
        const preparing = progress[openVersion];
        if (instance && !preparing) {
            return <>{renderInstance(instance, closeProfile, (updated) => setInstances((prev) => ({ ...prev, [openVersion]: updated })))}</>;
        }
        return (
            <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
                <img src="./icon.png" alt="" className="h-16 w-16 object-contain" />
                <h2 className="text-2xl font-extrabold text-foreground">Lux Client {openVersion}</h2>
                <p className="text-sm text-muted-foreground">{t('client_profiles.preparing', 'Lux Client and the performance mods are being added...')}</p>
                <div className="h-1.5 w-72 overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary transition-all" style={{ width: `${preparing ? Math.max(4, Math.round((preparing.done / preparing.total) * 100)) : 4}%` }} />
                </div>
                <Button variant="ghost" onClick={closeProfile}>{t('client_profiles.back', 'All versions')}</Button>
            </div>
        );
    }

    const versionForGroup = (group: { key: string; versions: string[] }) => pickedVersion[group.key]
        || group.versions.find((version) => instances[version] && !isPreparedInstance(instances[version]))
        || group.versions.find((version) => instances[version])
        || group.versions[0];

    const renderCard = (group: { key: string; versions: string[] }) => {
        const version = versionForGroup(group);
        const instance = instances[version];
        const count = counts[version];
        const status = instance ? runningInstances[instance.name] : undefined;
        const busy = starting === version || Boolean(progress[version]) || status === 'launching' || status === 'installing';
        const downloaded = instance && !isPreparedInstance(instance);
        const image = getClientVersionArt(group, art);

        return (
            <article key={group.key} data-profile={group.key} className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card/60 transition-colors hover:border-primary/50">
                <button type="button" onClick={() => setOpenVersion(version)} className="group relative block h-32 overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
                    {image && !brokenArt[image]
                        ? <img src={image} alt="" draggable={false} onError={() => setBrokenArt((prev) => ({ ...prev, [image]: true }))} className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
                        : <div className="absolute inset-0 bg-gradient-to-br from-primary/40 via-card to-background" />}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
                    {downloaded && (
                        <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 backdrop-blur">
                            <CheckCircle2 className="h-3.5 w-3.5" />{status === 'running' ? t('client_hub.running', 'Running') : t('client_hub.installed', 'Installed')}
                        </span>
                    )}
                    <div className="absolute bottom-3 left-4">
                        <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/70">{getClientDropName(group.key) || 'Minecraft'}</div>
                        <div className="text-2xl font-black tracking-tight text-white">Lux {version}</div>
                    </div>
                </button>

                <div className="flex flex-1 flex-col gap-2 p-4">
                    {group.versions.length > 1 && (
                        <div className="flex gap-1">
                            {group.versions.map((entry) => (
                                <button key={entry} type="button" onClick={() => setPickedVersion((prev) => ({ ...prev, [group.key]: entry }))}
                                    className={`h-6 rounded-md border px-2 text-[11px] font-semibold ${entry === version ? 'border-primary/50 bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}>
                                    {entry}
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="flex items-center gap-2 text-sm text-foreground">
                        <Lock className="h-4 w-4 shrink-0 text-primary" />{t('client_profiles.lux_inside', 'Lux Client, always on')}
                    </div>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Layers className="h-4 w-4 shrink-0" />
                        {count
                            ? t('client_profiles.included_count', '{{count}} mods included', { count: count.included })
                            : t('client_profiles.performance_inside', 'Performance mods included')}
                    </div>
                    {count && count.own > 0 && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Boxes className="h-4 w-4 shrink-0" />{t('client_profiles.own_count', '{{count}} added by you', { count: count.own })}
                        </div>
                    )}
                    <div className="mt-auto flex gap-2 pt-2">
                        <Button className="flex-1" onClick={() => setOpenVersion(version)}>
                            <Settings2 className="h-4 w-4" />{t('client_profiles.open', 'Edit mods')}
                        </Button>
                        <Button variant="outline" size="icon" disabled={busy || Boolean(starting) || status === 'running'} onClick={() => play(version)}
                            title={downloaded ? t('client_hub.play', 'Play') : t('client_hub.install_and_play', 'Install & play')}
                            aria-label={downloaded ? t('client_hub.play', 'Play') : t('client_hub.install_and_play', 'Install & play')}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
                        </Button>
                    </div>
                </div>
            </article>
        );
    };

    const tabButton = (id: Tab, label: string) => (
        <button type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${tab === id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
            {label}
        </button>
    );

    return (
        <div className="h-full overflow-y-auto custom-scrollbar">
            <div className="mx-auto max-w-7xl px-8 pb-10 pt-10">
                <div className="flex flex-wrap items-end justify-between gap-6">
                    <div>
                        <h1 className="text-4xl font-black tracking-tight text-foreground">
                            {tab === 'profiles' ? t('client_profiles.headline', 'Your client instances') : t('client_profiles.tab_all', 'Mods for all versions')}
                        </h1>
                        <p className="mt-2 max-w-2xl text-base text-muted-foreground">
                            {tab === 'profiles'
                                ? t('client_profiles.subline', 'Every version is ready to go, with Lux Client and performance mods inside. Open one to add mods or switch them off.')
                                : t('client_profiles.subline_all', 'Mods you add here go into every client version at once.')}
                        </p>
                    </div>
                    <div role="tablist" className="flex gap-1 rounded-xl border border-border bg-muted/50 p-1">
                        {tabButton('profiles', t('client_profiles.tab_profiles', 'Instances'))}
                        {tabButton('all', t('client_profiles.tab_all', 'Mods for all versions'))}
                    </div>
                </div>

                <div className="mt-8">
                    {tab === 'all' ? <ModsForAllVersions /> : (
                        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                            {loading && groups.length === 0
                                ? Array.from({ length: 7 }).map((_, index) => <div key={index} className="h-72 animate-pulse rounded-2xl bg-muted/40" />)
                                : groups.map(renderCard)}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default ClientMods;
