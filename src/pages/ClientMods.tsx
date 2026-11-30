import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotification } from '../context/NotificationContext';
import {
    DEFAULT_OPEN_CLIENT_MOD_IDS,
    sanitizeClientCustomAutoInstallModIds
} from '../config/clientDefaults';
import { filterInstancesForMode } from '../utils/instanceTypes';
import { isLuxModFileName } from '../utils/luxMod';
import { getSourceTags } from '../utils/sourceTags';
import ProjectContextMenu from '../components/ProjectContextMenu';
import { Button } from '../components/ui/button';
import {
    Search,
    Plus,
    Check,
    Lock,
    Trash2,
    Loader2,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Sparkles,
    Layers,
    Download,
    Info,
} from 'lucide-react';

type InstalledItem = {
    key: string;
    projectId: string | null;
    title: string;
    icon?: string;
    fileName: string;
    instanceFiles: { instanceName: string; fileName: string }[];
};

type ProjectInfo = { title?: string; icon?: string };

const PLACEHOLDER_ICON = 'https://cdn.modrinth.com/placeholder.svg';
const compareVersionsDesc = (left: string, right: string) => right.localeCompare(left, undefined, { numeric: true, sensitivity: 'base' });
const formatDownloads = (value: number) => {
    if (!value) return '';
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
    if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
    return String(value);
};

function ClientMods() {
    const { t } = useTranslation();
    const { addNotification } = useNotification();

    // search
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<any[]>([]);
    const [loadingSearch, setLoadingSearch] = useState(false);
    const [sortMethod, setSortMethod] = useState('relevance');
    const [offset, setOffset] = useState(0);
    const [totalHits, setTotalHits] = useState(0);
    const limit = 20;

    // the list of extra mods (saved in settings as openClientAutoInstallMods)
    const [customAutoInstallMods, setCustomAutoInstallMods] = useState<string[]>([]);
    const [projectInfo, setProjectInfo] = useState<Record<string, ProjectInfo>>({});
    const [showDefaults, setShowDefaults] = useState(false);

    // installed client versions and what is in them
    const [instancesByVersion, setInstancesByVersion] = useState<Record<string, any[]>>({});
    const [versions, setVersions] = useState<string[]>([]);
    const [installedModsByVersion, setInstalledModsByVersion] = useState<Record<string, InstalledItem[]>>({});
    const [loadingInstalled, setLoadingInstalled] = useState(true);

    const [busy, setBusy] = useState<Record<string, boolean>>({});
    const [onlyMenuFor, setOnlyMenuFor] = useState('');

    const setItemBusy = (key: string, value: boolean) => setBusy((prev) => {
        const next = { ...prev };
        if (value) next[key] = true;
        else delete next[key];
        return next;
    });

    const hydrateProjects = async (projectIds: string[]) => {
        const missing = [...new Set(projectIds.filter(Boolean))].filter((id) => !projectInfo[id]?.title);
        if (missing.length === 0) return;
        const found: Record<string, ProjectInfo> = {};
        await Promise.all(missing.map(async (projectId) => {
            try {
                const response = await window.electronAPI.getModrinthProject(projectId);
                if (response?.success && response.project) {
                    found[projectId] = { title: response.project.title, icon: response.project.icon_url };
                }
            } catch {
                /* the id is shown instead */
            }
        }));
        if (Object.keys(found).length > 0) setProjectInfo((prev) => ({ ...prev, ...found }));
    };

    const loadSettings = async () => {
        try {
            const response = await window.electronAPI.getSettings();
            if (!response?.success) return;
            setCustomAutoInstallMods(sanitizeClientCustomAutoInstallModIds(response.settings?.openClientAutoInstallMods || []));
        } catch {
            addNotification(t('client_mods.errors.load_settings', 'Could not load client settings.'), 'error');
        }
    };

    const saveCustomList = async (nextIds: string[]) => {
        const sanitized = sanitizeClientCustomAutoInstallModIds(nextIds);
        try {
            const latest = await window.electronAPI.getSettings();
            if (!latest?.success || !latest.settings) throw new Error('no settings');
            const saved = await window.electronAPI.saveSettings({ ...latest.settings, openClientAutoInstallMods: sanitized });
            if (!saved?.success) throw new Error(saved?.error || 'save failed');
            setCustomAutoInstallMods(sanitized);
            return true;
        } catch {
            addNotification(t('client_mods.errors.save_settings', 'Could not save client auto install settings.'), 'error');
            return false;
        }
    };

    const loadInstalled = async () => {
        setLoadingInstalled(true);
        try {
            const list = await window.electronAPI.getInstances();
            const map: Record<string, any[]> = {};
            filterInstancesForMode(list, 'client').forEach((instance: any) => {
                if (String(instance?.loader || '').toLowerCase() !== 'fabric') return;
                const version = String(instance?.version || '').trim();
                if (!version) return;
                (map[version] = map[version] || []).push(instance);
            });

            const nextInstalled: Record<string, InstalledItem[]> = {};
            for (const version of Object.keys(map)) {
                const items = new Map<string, InstalledItem>();
                for (const instance of map[version]) {
                    const response = await window.electronAPI.getMods(instance.name);
                    if (!response?.success || !Array.isArray(response.mods)) continue;
                    response.mods.forEach((mod: any) => {
                        const key = mod.projectId ? `project:${mod.projectId}` : `file:${mod.name}`;
                        const existing = items.get(key);
                        const fileRef = { instanceName: instance.name, fileName: mod.name };
                        if (existing) {
                            existing.instanceFiles.push(fileRef);
                            return;
                        }
                        items.set(key, {
                            key,
                            projectId: mod.projectId || null,
                            title: mod.title || String(mod.name || '').replace(/\.jar(\.disabled)?$/i, ''),
                            icon: mod.icon,
                            fileName: mod.name,
                            instanceFiles: [fileRef]
                        });
                    });
                }
                nextInstalled[version] = [...items.values()];
            }

            setInstancesByVersion(map);
            setVersions(Object.keys(map).sort(compareVersionsDesc));
            setInstalledModsByVersion(nextInstalled);
            return { map, nextInstalled };
        } catch {
            addNotification(t('client_mods.errors.load_installed', 'Could not load installed client mods.'), 'error');
            return null;
        } finally {
            setLoadingInstalled(false);
        }
    };

    const executeSearch = async (targetOffset = offset) => {
        setLoadingSearch(true);
        try {
            const response = await window.electronAPI.searchModrinth(query, [['categories:fabric']], {
                offset: targetOffset,
                limit,
                index: sortMethod,
                projectType: 'mod',
                includeCurseforge: true
            });
            if (response?.success) {
                setResults(response.results || []);
                setTotalHits(response.total_hits || 0);
            } else {
                setResults([]);
                setTotalHits(0);
                addNotification(t('client_mods.errors.search', 'Search failed.'), 'error');
            }
        } catch {
            setResults([]);
            setTotalHits(0);
            addNotification(t('client_mods.errors.search', 'Search failed.'), 'error');
        } finally {
            setLoadingSearch(false);
        }
    };

    // Puts one mod into every client instance of the given versions; versions it does not exist for are skipped.
    const installIntoVersions = async (projectId: string, title: string, targetVersions: string[], fallbackCurseForgeProjectId: string | null = null) => {
        let installed = 0;
        const missing: string[] = [];
        let failed = 0;

        for (const version of targetVersions) {
            const already = new Set((installedModsByVersion[version] || [])
                .find((item) => item.projectId === projectId)?.instanceFiles.map((file) => file.instanceName) || []);
            const pending = (instancesByVersion[version] || []).filter((instance) => !already.has(instance.name));
            if (pending.length === 0) continue;

            const versionsResponse = await window.electronAPI.getModVersions(projectId, ['fabric'], [version], fallbackCurseForgeProjectId);
            const target = versionsResponse?.success && Array.isArray(versionsResponse.versions) ? versionsResponse.versions[0] : null;
            const file = target?.files?.find((entry: any) => entry.primary) || target?.files?.[0];
            if (!file) {
                missing.push(version);
                continue;
            }

            for (const instance of pending) {
                const response = await window.electronAPI.installMod({
                    instanceName: instance.name,
                    projectId: target.project_id || projectId,
                    fallbackCurseForgeProjectId,
                    versionId: target.id,
                    filename: file.filename,
                    url: file.url,
                    projectType: 'mod'
                });
                if (response?.success) installed += 1;
                else failed += 1;
            }
        }

        if (missing.length > 0) {
            addNotification(t('client_mods.not_for_versions', '{{title}} does not exist for {{versions}}, skipped there.', { title, versions: missing.join(', ') }), 'warning');
        }
        if (failed > 0) {
            addNotification(t('client_mods.install_failed_count', '{{count}} installation(s) failed.', { count: failed }), 'error');
        }
        return { installed, missing, failed };
    };

    const handleAdd = async (project: any) => {
        const projectId = project.project_id;
        if (!projectId) return;
        const title = project.title || project.slug || projectId;
        setItemBusy(projectId, true);
        try {
            if (!customAutoInstallMods.includes(projectId) && !DEFAULT_OPEN_CLIENT_MOD_IDS.includes(projectId)) {
                const saved = await saveCustomList([...customAutoInstallMods, projectId]);
                if (!saved) return;
            }
            setProjectInfo((prev) => ({ ...prev, [projectId]: { title, icon: project.icon_url } }));
            await installIntoVersions(projectId, title, versions, project.curseforge_project_id || null);
            await loadInstalled();
            addNotification(t('client_mods.added', '{{title}} is now part of your client.', { title }), 'success');
        } catch {
            addNotification(t('client_mods.errors.install', 'Installation failed.'), 'error');
        } finally {
            setItemBusy(projectId, false);
        }
    };

    const handleAddOnly = async (project: any, version: string) => {
        const projectId = project.project_id;
        if (!projectId) return;
        const title = project.title || project.slug || projectId;
        setOnlyMenuFor('');
        setItemBusy(projectId, true);
        try {
            const result = await installIntoVersions(projectId, title, [version], project.curseforge_project_id || null);
            await loadInstalled();
            if (result.installed > 0) {
                addNotification(t('client_mods.added_only', '{{title}} added to {{version}} only.', { title, version }), 'success');
            }
        } finally {
            setItemBusy(projectId, false);
        }
    };

    const deleteFiles = async (files: { instanceName: string; fileName: string }[]) => {
        let failed = 0;
        for (const file of files) {
            const response = await window.electronAPI.deleteMod(file.instanceName, file.fileName, 'mod');
            if (!response?.success) failed += 1;
        }
        return failed;
    };

    // Removing an extra mod takes it off the list and out of every client version.
    const handleRemoveExtra = async (projectId: string) => {
        setItemBusy(projectId, true);
        try {
            const saved = await saveCustomList(customAutoInstallMods.filter((id) => id !== projectId));
            if (!saved) return;
            const files = Object.values(installedModsByVersion)
                .flatMap((items) => items.filter((item) => item.projectId === projectId))
                .flatMap((item) => item.instanceFiles);
            const failed = await deleteFiles(files);
            await loadInstalled();
            addNotification(
                failed > 0
                    ? t('client_mods.errors.remove_installed', 'Could not remove this mod.')
                    : t('client_mods.removed', 'Removed from your client.'),
                failed > 0 ? 'warning' : 'success'
            );
        } finally {
            setItemBusy(projectId, false);
        }
    };

    const handleRemoveSingle = async (entry: { key: string; files: { instanceName: string; fileName: string }[] }) => {
        setItemBusy(entry.key, true);
        try {
            const failed = await deleteFiles(entry.files);
            await loadInstalled();
            if (failed > 0) addNotification(t('client_mods.errors.remove_installed', 'Could not remove this mod.'), 'warning');
        } finally {
            setItemBusy(entry.key, false);
        }
    };

    useEffect(() => {
        void loadSettings();
        void loadInstalled();
    }, []);

    useEffect(() => {
        void executeSearch(offset);
    }, [offset, sortMethod]);

    useEffect(() => {
        void hydrateProjects([...DEFAULT_OPEN_CLIENT_MOD_IDS, ...customAutoInstallMods]);
    }, [customAutoInstallMods]);

    useEffect(() => {
        if (!onlyMenuFor) return undefined;
        const close = () => setOnlyMenuFor('');
        window.addEventListener('click', close);
        return () => window.removeEventListener('click', close);
    }, [onlyMenuFor]);

    // Which versions a project is installed in.
    const versionsWith = (projectId: string) => versions.filter((version) => (installedModsByVersion[version] || []).some((item) => item.projectId === projectId));

    const iconFor = (projectId: string) => {
        if (projectInfo[projectId]?.icon) return projectInfo[projectId].icon;
        for (const version of versions) {
            const found = (installedModsByVersion[version] || []).find((item) => item.projectId === projectId && item.icon);
            if (found) return found.icon;
        }
        return PLACEHOLDER_ICON;
    };

    // Mods that sit in only some versions and are neither Lux, a standard mod nor on the extra list.
    const singleVersionMods = useMemo(() => {
        const map = new Map<string, { key: string; title: string; icon?: string; versions: string[]; files: { instanceName: string; fileName: string }[] }>();
        for (const version of versions) {
            for (const item of installedModsByVersion[version] || []) {
                if (isLuxModFileName(item.fileName)) continue;
                if (item.projectId && (DEFAULT_OPEN_CLIENT_MOD_IDS.includes(item.projectId) || customAutoInstallMods.includes(item.projectId))) continue;
                const entry = map.get(item.key) || { key: item.key, title: item.title, icon: item.icon, versions: [], files: [] };
                entry.versions.push(version);
                entry.files.push(...item.instanceFiles);
                map.set(item.key, entry);
            }
        }
        return [...map.values()].sort((left, right) => left.title.localeCompare(right.title));
    }, [versions, installedModsByVersion, customAutoInstallMods]);

    const maxPage = Math.max(1, Math.ceil(totalHits / limit));
    const currentPage = Math.floor(offset / limit) + 1;

    const renderVersionChips = (projectId: string) => {
        if (versions.length === 0) {
            return <span className="text-xs text-muted-foreground">{t('client_mods.comes_with_install', 'Gets installed with your first version')}</span>;
        }
        const inside = versionsWith(projectId);
        return (
            <div className="flex flex-wrap gap-1">
                {versions.map((version) => {
                    const has = inside.includes(version);
                    return (
                        <span
                            key={version}
                            title={has ? t('client_mods.in_version', 'Installed in {{version}}', { version }) : t('client_mods.not_in_version', 'Not available for {{version}}', { version })}
                            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${has ? 'bg-emerald-500/15 text-emerald-400' : 'bg-muted text-muted-foreground line-through'}`}
                        >
                            {has && <Check className="h-2.5 w-2.5" />}
                            {version}
                        </span>
                    );
                })}
            </div>
        );
    };

    const sectionTitle = (icon: React.ReactNode, title: string, hint?: string) => (
        <div className="mb-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-muted-foreground">
                {icon} {title}
            </div>
            {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
        </div>
    );

    return (
        <div className="h-full overflow-y-auto custom-scrollbar">
            <div className="px-8 pt-10 pb-10 max-w-7xl mx-auto">
                {/* headline + how it works */}
                <div className="text-xs font-bold uppercase tracking-[0.25em] text-primary">Lux Client</div>
                <h1 className="mt-3 text-5xl font-black tracking-tight text-foreground">{t('client_mods.headline', 'Mods for your client')}</h1>
                <p className="mt-3 text-base text-muted-foreground max-w-2xl">
                    {t('client_mods.subline', 'Choose extra mods that should always be there when you play Lux Client.')}
                </p>

                <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-3">
                    {[
                        { n: 1, icon: <Search className="h-5 w-5" />, title: t('client_mods.step1_title', 'Find a mod'), text: t('client_mods.step1_text', 'Search on the right, e.g. "Zoom" or "Minimap".') },
                        { n: 2, icon: <Plus className="h-5 w-5" />, title: t('client_mods.step2_title', 'Click Add'), text: t('client_mods.step2_text', 'It goes into all your client versions at once.') },
                        { n: 3, icon: <Sparkles className="h-5 w-5" />, title: t('client_mods.step3_title', 'Just play'), text: t('client_mods.step3_text', 'New versions get it automatically. Versions the mod does not exist for are skipped.') },
                    ].map((step) => (
                        <div key={step.n} className="flex gap-3 rounded-xl border border-border bg-card/50 p-4">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">{step.icon}</div>
                            <div>
                                <div className="text-sm font-bold text-foreground">{step.n}. {step.title}</div>
                                <div className="text-xs text-muted-foreground mt-0.5">{step.text}</div>
                            </div>
                        </div>
                    ))}
                </div>

                <div className="mt-8 grid grid-cols-1 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6 items-start">
                    {/* what is in the client */}
                    <section className="rounded-2xl border border-border bg-card/40 p-5">
                        <h2 className="text-xl font-extrabold text-foreground">{t('client_mods.your_client', 'In your client')}</h2>
                        <p className="text-xs text-muted-foreground mt-1">
                            {versions.length > 0
                                ? t('client_mods.installed_versions', 'Installed versions: {{versions}}', { versions: versions.join(', ') })
                                : t('client_mods.no_versions_yet', 'No version installed yet. Everything here gets installed with your first one.')}
                        </p>

                        {/* always included */}
                        <div className="mt-5">
                            {sectionTitle(<Lock className="h-3.5 w-3.5" />, t('client_mods.always_title', 'Always included'))}
                            <div className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2.5">
                                <img src="./icon.png" alt="" className="h-9 w-9 rounded-lg object-contain" />
                                <div className="min-w-0 flex-1">
                                    <div className="text-sm font-bold text-foreground">Lux Client</div>
                                    <div className="text-xs text-muted-foreground">{t('client_mods.lux_desc', 'Cosmetics, menu and features. Cannot be removed.')}</div>
                                </div>
                                <Lock className="h-4 w-4 text-primary" />
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowDefaults((value) => !value)}
                                className="mt-2 w-full flex items-center gap-3 rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-left hover:bg-muted/50 transition"
                            >
                                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Layers className="h-4 w-4" /></div>
                                <div className="min-w-0 flex-1">
                                    <div className="text-sm font-bold text-foreground">
                                        {t('client_mods.standard_title', '{{count}} standard mods', { count: DEFAULT_OPEN_CLIENT_MOD_IDS.length })}
                                    </div>
                                    <div className="text-xs text-muted-foreground">{t('client_mods.standard_desc', 'For more FPS and fewer problems. Set up by Lux.')}</div>
                                </div>
                                <ChevronDown className={`h-4 w-4 text-muted-foreground transition ${showDefaults ? 'rotate-180' : ''}`} />
                            </button>
                            {showDefaults && (
                                <div className="mt-2 flex flex-wrap gap-1.5 pl-1">
                                    {DEFAULT_OPEN_CLIENT_MOD_IDS.map((projectId) => (
                                        <span key={projectId} className="inline-flex items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1 text-xs">
                                            <img src={iconFor(projectId)} alt="" className="h-3.5 w-3.5 rounded-sm" />
                                            {projectInfo[projectId]?.title || projectId}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* the user's extras */}
                        <div className="mt-6">
                            {sectionTitle(<Plus className="h-3.5 w-3.5" />, t('client_mods.extras_title', 'Your extra mods ({{count}})', { count: customAutoInstallMods.length }),
                                t('client_mods.extras_hint', 'Go into every version. Green = installed there, crossed out = mod does not exist for that version.'))}
                            {customAutoInstallMods.length === 0 ? (
                                <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                                    {t('client_mods.extras_empty', 'None yet. Search for a mod and click Add.')}
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {customAutoInstallMods.map((projectId) => (
                                        <div key={projectId} className="flex items-center gap-3 rounded-xl border border-border bg-background/40 px-3 py-2.5">
                                            <img src={iconFor(projectId)} alt="" className="h-9 w-9 rounded-lg object-cover bg-muted" />
                                            <div className="min-w-0 flex-1">
                                                <div className="text-sm font-bold text-foreground truncate">{projectInfo[projectId]?.title || projectId}</div>
                                                <div className="mt-1">{loadingInstalled ? <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" /> : renderVersionChips(projectId)}</div>
                                            </div>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                disabled={busy[projectId]}
                                                onClick={() => handleRemoveExtra(projectId)}
                                                className="text-muted-foreground hover:text-red-400"
                                                title={t('client_mods.remove_everywhere', 'Remove from all versions')}
                                            >
                                                {busy[projectId] ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* mods in single versions only */}
                        {singleVersionMods.length > 0 && (
                            <div className="mt-6">
                                {sectionTitle(<Info className="h-3.5 w-3.5" />, t('client_mods.single_title', 'Only in some versions'),
                                    t('client_mods.single_hint', 'Added for one version only. They do not go into new versions.'))}
                                <div className="space-y-2">
                                    {singleVersionMods.map((entry) => (
                                        <div key={entry.key} className="flex items-center gap-3 rounded-xl border border-border bg-background/40 px-3 py-2">
                                            <img src={entry.icon || PLACEHOLDER_ICON} alt="" className="h-8 w-8 rounded-lg object-cover bg-muted" />
                                            <div className="min-w-0 flex-1">
                                                <div className="text-sm font-semibold text-foreground truncate">{entry.title}</div>
                                                <div className="text-[11px] text-muted-foreground">{entry.versions.join(', ')}</div>
                                            </div>
                                            <Button size="sm" variant="ghost" disabled={busy[entry.key]} onClick={() => handleRemoveSingle(entry)} className="text-muted-foreground hover:text-red-400">
                                                {busy[entry.key] ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </section>

                    {/* find mods */}
                    <section className="rounded-2xl border border-border bg-card/40 p-5">
                        <h2 className="text-xl font-extrabold text-foreground">{t('client_mods.find_title', 'Find mods')}</h2>
                        <form
                            onSubmit={(event) => {
                                event.preventDefault();
                                setOffset(0);
                                void executeSearch(0);
                            }}
                            className="mt-3 flex gap-2"
                        >
                            <div className="relative flex-1">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                                <input
                                    type="text"
                                    value={query}
                                    onChange={(event) => setQuery(event.target.value)}
                                    placeholder={t('client_mods.search_placeholder', 'Search Fabric mods...')}
                                    className="w-full h-11 bg-muted border border-border rounded-xl pl-9 pr-3 text-sm text-foreground focus:outline-none focus:border-primary/60"
                                />
                            </div>
                            <select
                                value={sortMethod}
                                onChange={(event) => {
                                    setSortMethod(event.target.value);
                                    setOffset(0);
                                }}
                                className="h-11 bg-muted border border-border rounded-xl px-3 text-sm text-foreground focus:outline-none focus:border-primary/60"
                            >
                                <option value="relevance">{t('search.relevance', 'Relevance')}</option>
                                <option value="downloads">{t('search.downloads', 'Downloads')}</option>
                                <option value="newest">{t('search.newest', 'Newest')}</option>
                                <option value="updated">{t('search.updated', 'Updated')}</option>
                            </select>
                            <Button type="submit" className="h-11 px-5">{t('search.search_btn', 'Search')}</Button>
                        </form>

                        <div className="mt-4 space-y-2 min-h-[200px]">
                            {loadingSearch ? (
                                <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
                            ) : results.length === 0 ? (
                                <div className="py-16 text-center text-sm text-muted-foreground">{t('client_mods.no_results', 'No mods found.')}</div>
                            ) : results.map((result) => {
                                const projectId = result.project_id;
                                const isStandard = DEFAULT_OPEN_CLIENT_MOD_IDS.includes(projectId);
                                const isExtra = customAutoInstallMods.includes(projectId);
                                const isBusy = Boolean(projectId && busy[projectId]);
                                return (
                                    <ProjectContextMenu key={projectId || result.slug} project={result}>
                                        <div className="flex items-center gap-3 rounded-xl border border-border bg-background/40 p-3 hover:border-primary/40 transition">
                                            <img src={result.icon_url || PLACEHOLDER_ICON} alt="" className="h-12 w-12 rounded-lg bg-muted object-cover" />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-bold text-foreground truncate">{result.title}</span>
                                                    {getSourceTags(result.source, result.sources).map((tag) => (
                                                        <span key={tag} className="text-[10px] uppercase tracking-wide text-muted-foreground">{tag}</span>
                                                    ))}
                                                </div>
                                                <div className="text-xs text-muted-foreground line-clamp-1">{result.description}</div>
                                                {result.downloads > 0 && (
                                                    <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                                                        <Download className="h-3 w-3" /> {formatDownloads(result.downloads)}
                                                    </div>
                                                )}
                                            </div>
                                            {isStandard || isExtra ? (
                                                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 h-9 text-sm font-semibold text-emerald-400">
                                                    <Check className="h-4 w-4" />
                                                    {isStandard ? t('client_mods.is_standard', 'Already included') : t('client_mods.is_added', 'Added')}
                                                </span>
                                            ) : (
                                                <div className="relative flex">
                                                    <Button
                                                        size="sm"
                                                        disabled={isBusy || !projectId}
                                                        onClick={() => handleAdd(result)}
                                                        className={`h-9 ${versions.length > 0 ? 'rounded-r-none' : ''}`}
                                                    >
                                                        {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                                                        {t('client_mods.add', 'Add')}
                                                    </Button>
                                                    {versions.length > 0 && (
                                                        <Button
                                                            size="sm"
                                                            disabled={isBusy || !projectId}
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                setOnlyMenuFor(onlyMenuFor === projectId ? '' : projectId);
                                                            }}
                                                            className="h-9 rounded-l-none border-l border-black/20 px-2"
                                                            title={t('client_mods.only_one', 'Add to one version only')}
                                                        >
                                                            <ChevronDown className="h-4 w-4" />
                                                        </Button>
                                                    )}
                                                    {onlyMenuFor === projectId && (
                                                        <div className="absolute right-0 top-10 z-20 w-56 rounded-xl border border-border bg-popover p-1 shadow-xl" onClick={(event) => event.stopPropagation()}>
                                                            <div className="px-3 py-2 text-[11px] text-muted-foreground">{t('client_mods.only_one', 'Add to one version only')}</div>
                                                            {versions.map((version) => (
                                                                <button
                                                                    key={version}
                                                                    type="button"
                                                                    onClick={() => handleAddOnly(result, version)}
                                                                    className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-muted"
                                                                >
                                                                    {t('client_mods.only_version', 'Only {{version}}', { version })}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    </ProjectContextMenu>
                                );
                            })}
                        </div>

                        <div className="mt-4 pt-3 border-t border-border flex items-center justify-between">
                            <Button size="sm" variant="ghost" onClick={() => setOffset((prev) => Math.max(0, prev - limit))} disabled={offset === 0 || loadingSearch}>
                                <ChevronLeft className="h-4 w-4" /> {t('instance_details.search.previous', 'Previous')}
                            </Button>
                            <span className="text-xs text-muted-foreground font-semibold">{currentPage} / {maxPage}</span>
                            <Button size="sm" variant="ghost" onClick={() => setOffset((prev) => prev + limit)} disabled={offset + limit >= totalHits || loadingSearch}>
                                {t('instance_details.search.next', 'Next')} <ChevronRight className="h-4 w-4" />
                            </Button>
                        </div>
                    </section>
                </div>
            </div>
        </div>
    );
}

export default ClientMods;
