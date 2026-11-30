import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotification } from '../context/NotificationContext';
import PageContent from '../components/layout/PageContent';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';

import { filterInstancesForMode } from '../utils/instanceTypes';
import {
    Wrench,
    Loader2,
    Globe,
    PackageSearch,
    Trash2,
    WandSparkles,
    ScrollText,
    ChevronDown,
    ChevronUp,
    AlertCircle,
    ArrowRightLeft,
    Archive,
    Copy,
    CheckCircle2,
    AlertTriangle,
    XCircle,
    RefreshCw,
    History,
} from 'lucide-react';

// ─── helpers ──────────────────────────────────────────────────────────────────

const LOADER_OPTIONS = ['Vanilla', 'Fabric', 'Forge', 'NeoForge', 'Quilt'];

type ToolId = 'worlds' | 'migrate' | 'packs';

function getInstanceSource(instance: any): 'lux' | 'modrinth' | 'curseforge' {
    const type = String(instance?.instanceType || '').toLowerCase();
    const src = String(instance?.externalSource || '').toLowerCase();
    if (type === 'external') {
        if (src === 'modrinth') return 'modrinth';
        if (src === 'curseforge') return 'curseforge';
    }
    return 'lux';
}

function sourcePlatformLabel(source: 'lux' | 'modrinth' | 'curseforge'): string {
    if (source === 'modrinth') return 'Modrinth App';
    if (source === 'curseforge') return 'CurseForge';
    return 'Lux';
}

function formatBytes(bytes: number): string {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let size = value / 1024;
    let unit = 0;
    while (size >= 1024 && unit < units.length - 1) {
        size /= 1024;
        unit += 1;
    }
    return `${size.toFixed(size >= 100 ? 0 : 1)} ${units[unit]}`;
}

function InstanceOptions({ instances }: { instances: any[] }) {
    return (
        <>
            {(['lux', 'modrinth', 'curseforge'] as const).map((src) => {
                const group = instances.filter((inst) => getInstanceSource(inst) === src);
                if (group.length === 0) return null;
                return (
                    <optgroup key={src} label={sourcePlatformLabel(src)}>
                        {group.map((inst) => (
                            <option key={inst.name} value={inst.name}>
                                {inst.name}{inst.version ? ` (${inst.loader ? `${inst.loader} ` : ''}${inst.version})` : ''}
                            </option>
                        ))}
                    </optgroup>
                );
            })}
        </>
    );
}

const selectClass = 'w-full bg-background border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';

// ─── page ─────────────────────────────────────────────────────────────────────

function ToolsDashboard() {
    const { t, i18n } = useTranslation();
    const { addNotification } = useNotification();

    const [instances, setInstances] = useState<any[]>([]);
    const [selectedInstance, setSelectedInstance] = useState('');
    const [activeTool, setActiveTool] = useState<ToolId>('worlds');

    // worlds
    const [worlds, setWorlds] = useState<any[]>([]);
    const [loadingWorlds, setLoadingWorlds] = useState(false);
    const [expandedWorld, setExpandedWorld] = useState('');
    const [copyWorld, setCopyWorld] = useState('');
    const [copyTarget, setCopyTarget] = useState('');
    const [copyName, setCopyName] = useState('');
    const [worldBusy, setWorldBusy] = useState('');

    // migrate (compatibility checker)
    const [targetLoader, setTargetLoader] = useState('Fabric');
    const [targetVersion, setTargetVersion] = useState('');
    const [versionOptions, setVersionOptions] = useState<string[]>([]);
    const [compatibilityResult, setCompatibilityResult] = useState<any>(null);
    const [removeNoMatchOnApply, setRemoveNoMatchOnApply] = useState(false);
    const [scanningCompatibility, setScanningCompatibility] = useState(false);
    const [applyingCompatibility, setApplyingCompatibility] = useState(false);
    const [showCompatLog, setShowCompatLog] = useState(false);
    const [compatLog, setCompatLog] = useState<string[]>([]);
    const logEndRef = useRef<HTMLDivElement>(null);
    const compatLogUnsubRef = useRef<(() => void) | null>(null);

    // resource packs
    const [resourcepackReport, setResourcepackReport] = useState<any[]>([]);
    const [loadingResourcepacks, setLoadingResourcepacks] = useState(false);
    const [runningPackAction, setRunningPackAction] = useState('');

    const selected = useMemo(() => instances.find((i) => i.name === selectedInstance) || null, [instances, selectedInstance]);

    useEffect(() => {
        const load = async () => {
            try {
                const list = await window.electronAPI.getInstances();
                const items = filterInstancesForMode(list, 'launcher');
                setInstances(items);
                if (items.length > 0) setSelectedInstance((prev) => prev || items[0].name);
            } catch (err: any) {
                addNotification(err?.message || 'Failed to load instances', 'error');
            }
        };
        load();
    }, []);

    useEffect(() => {
        const loadVersions = async () => {
            try {
                let list: string[] = [];
                if (targetLoader === 'Vanilla') {
                    const res = await window.electronAPI.getVanillaVersions();
                    if (res?.success) list = (res.versions || []).filter((v: any) => v.type === 'release').map((v: any) => v.id);
                } else {
                    const res = await window.electronAPI.getSupportedGameVersions(targetLoader);
                    if (res?.success) list = (res.versions || []).map((v: any) => String(v)).filter((v: string) => /^\d+\.\d+(\.\d+)?$/.test(v));
                }
                setVersionOptions(list);
                setTargetVersion((prev) => (prev && list.includes(prev) ? prev : list[0] || ''));
            } catch {
                setVersionOptions([]);
            }
        };
        loadVersions();
    }, [targetLoader]);

    useEffect(() => {
        setCompatibilityResult(null);
        setCompatLog([]);
        setExpandedWorld('');
        setCopyWorld('');
        if (!selectedInstance) {
            setWorlds([]);
            setResourcepackReport([]);
            return;
        }
        void refreshWorlds(selectedInstance);
        void refreshResourcepackReport(selectedInstance);
    }, [selectedInstance]);

    useEffect(() => {
        if (copyTarget && copyTarget !== selectedInstance) return;
        const other = instances.find((i) => i.name !== selectedInstance);
        setCopyTarget(other?.name || selectedInstance);
    }, [selectedInstance, instances]);

    useEffect(() => {
        if (showCompatLog) logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [compatLog, showCompatLog]);

    useEffect(() => () => { compatLogUnsubRef.current?.(); }, []);

    const errorText = (value: any) => value?.error || value?.message || t('tools_page.unknown_error', 'Unknown error');

    // ── worlds ──

    const refreshWorlds = async (instanceName = selectedInstance) => {
        if (!instanceName) return;
        try {
            setLoadingWorlds(true);
            const result = await window.electronAPI.toolsListWorlds(instanceName);
            if (!result?.success) {
                addNotification(t('tools_page.worlds.scan_failed', 'Could not read worlds: {{error}}', { error: errorText(result) }), 'error');
                return;
            }
            setWorlds(result.worlds || []);
        } catch (err: any) {
            addNotification(t('tools_page.worlds.scan_failed', 'Could not read worlds: {{error}}', { error: errorText(err) }), 'error');
        } finally {
            setLoadingWorlds(false);
        }
    };

    const handleWorldBackup = async (world: any) => {
        try {
            setWorldBusy(`backup:${world.folderName}`);
            const result = await window.electronAPI.backupWorld(selectedInstance, world.folderName, false);
            if (result?.success) addNotification(t('tools_page.worlds.backup_done', 'Backup of "{{name}}" created.', { name: world.name }), 'success');
            else addNotification(t('tools_page.worlds.backup_failed', 'Backup failed: {{error}}', { error: errorText(result) }), 'error');
        } catch (err: any) {
            addNotification(t('tools_page.worlds.backup_failed', 'Backup failed: {{error}}', { error: errorText(err) }), 'error');
        } finally {
            setWorldBusy('');
        }
    };

    const handleRestoreLevelDat = async (world: any) => {
        try {
            setWorldBusy(`restore:${world.folderName}`);
            const result = await window.electronAPI.toolsRestoreLevelDat(selectedInstance, world.folderName);
            if (result?.success) {
                addNotification(t('tools_page.worlds.restore_done', 'World data of "{{name}}" restored from the last save.', { name: world.name }), 'success');
                await refreshWorlds();
            } else {
                addNotification(t('tools_page.worlds.restore_failed', 'Restore failed: {{error}}', { error: errorText(result) }), 'error');
            }
        } catch (err: any) {
            addNotification(t('tools_page.worlds.restore_failed', 'Restore failed: {{error}}', { error: errorText(err) }), 'error');
        } finally {
            setWorldBusy('');
        }
    };

    const handleCopyWorld = async (world: any) => {
        if (!copyTarget) return;
        try {
            setWorldBusy(`copy:${world.folderName}`);
            const result = await window.electronAPI.toolsSafeCloneWorld(selectedInstance, world.folderName, copyTarget, copyName.trim());
            if (!result?.success) {
                addNotification(t('tools_page.worlds.copy_failed', 'Copy failed: {{error}}', { error: errorText(result) }), 'error');
                return;
            }
            addNotification(t('tools_page.worlds.copy_done', 'World copied to "{{instance}}" as "{{name}}".', { instance: copyTarget, name: result.clonedWorldName }), 'success');
            setCopyWorld('');
            setCopyName('');
            if (copyTarget === selectedInstance) await refreshWorlds();
        } catch (err: any) {
            addNotification(t('tools_page.worlds.copy_failed', 'Copy failed: {{error}}', { error: errorText(err) }), 'error');
        } finally {
            setWorldBusy('');
        }
    };

    const describeIssue = (issue: any) => {
        const dimensionNames: Record<string, string> = {
            'DIM-1': 'Nether', 'minecraft:the_nether': 'Nether',
            'DIM1': 'End', 'minecraft:the_end': 'End',
        };
        const dimension = issue.dimension && issue.dimension !== 'overworld' && issue.dimension !== 'minecraft:overworld'
            ? `${dimensionNames[issue.dimension] || issue.dimension}, `
            : '';
        const where = issue.file ? ` (${dimension}${issue.file})` : '';
        switch (issue.type) {
            case 'missing-leveldat':
                return t('tools_page.worlds.issue_missing_leveldat', 'The main world file (level.dat) is missing. Minecraft cannot open this world.');
            case 'invalid-leveldat':
                return t('tools_page.worlds.issue_invalid_leveldat', 'The main world file (level.dat) cannot be read. Minecraft probably cannot open this world.');
            case 'truncated-region':
                return t('tools_page.worlds.issue_truncated_region', 'A map file is cut off{{where}}. The chunks in it may regenerate.', { where });
            case 'broken-chunks':
                return t('tools_page.worlds.issue_broken_chunks', '{{count}} chunk(s) point to missing data{{where}}. They may regenerate.', { count: issue.chunks || 1, where });
            case 'unreadable-region':
                return t('tools_page.worlds.issue_unreadable_region', 'A map file could not be opened{{where}}. Close Minecraft and check again.', { where });
            default:
                return issue.message || issue.type;
        }
    };

    const formatDate = (ms: number) => {
        if (!ms) return '';
        try {
            return new Date(ms).toLocaleDateString(i18n.language?.replace('_', '-') || undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
        } catch {
            return new Date(ms).toLocaleDateString();
        }
    };

    // ── migrate ──

    const handleScanCompatibility = async () => {
        if (!selectedInstance || !targetVersion || !targetLoader) return;
        try {
            setScanningCompatibility(true);
            setCompatibilityResult(null);
            setCompatLog([]);

            compatLogUnsubRef.current?.();
            compatLogUnsubRef.current = window.electronAPI.onCompatibilityLog(
                (data: { msg: string }) => setCompatLog((prev) => [...prev, data.msg])
            );

            const result = await window.electronAPI.toolsScanCompatibility(selectedInstance, targetVersion, targetLoader);

            compatLogUnsubRef.current?.();
            compatLogUnsubRef.current = null;

            if (!result?.success) {
                setCompatLog((prev) => [...prev, `ERROR: ${errorText(result)}`]);
                addNotification(t('tools_page.migrate.scan_failed', 'Check failed: {{error}}', { error: errorText(result) }), 'error');
                return;
            }
            setCompatibilityResult(result);
        } catch (err: any) {
            setCompatLog((prev) => [...prev, `ERROR: ${errorText(err)}`]);
            addNotification(t('tools_page.migrate.scan_failed', 'Check failed: {{error}}', { error: errorText(err) }), 'error');
        } finally {
            setScanningCompatibility(false);
        }
    };

    const handleApplyCompatibilityFix = async () => {
        if (!selectedInstance || !targetVersion || !targetLoader) return;
        try {
            setApplyingCompatibility(true);
            const result = await window.electronAPI.toolsApplyCompatibility(
                selectedInstance, targetVersion, targetLoader,
                { removeNoMatch: removeNoMatchOnApply }
            );
            if (!result?.success) {
                addNotification(t('tools_page.migrate.apply_failed', 'Switching failed: {{error}}', { error: errorText(result) }), 'error');
                return;
            }
            addNotification(t('tools_page.migrate.apply_done', '"{{instance}}" is now being switched to {{loader}} {{version}}. You can follow the progress in the library.', {
                instance: selectedInstance, loader: targetLoader, version: targetVersion
            }), 'success');
            setCompatibilityResult(null);
        } catch (err: any) {
            addNotification(t('tools_page.migrate.apply_failed', 'Switching failed: {{error}}', { error: errorText(err) }), 'error');
        } finally {
            setApplyingCompatibility(false);
        }
    };

    // ── resource packs ──

    const refreshResourcepackReport = async (instanceName = selectedInstance) => {
        if (!instanceName) return;
        try {
            setLoadingResourcepacks(true);
            const result = await window.electronAPI.toolsResourcepackReport(instanceName);
            if (!result?.success) {
                addNotification(t('tools_page.packs.scan_failed', 'Could not read resource packs: {{error}}', { error: errorText(result) }), 'error');
                return;
            }
            setResourcepackReport(result.packs || []);
        } catch (err: any) {
            addNotification(t('tools_page.packs.scan_failed', 'Could not read resource packs: {{error}}', { error: errorText(err) }), 'error');
        } finally {
            setLoadingResourcepacks(false);
        }
    };

    const runResourcepackAction = async (action: 'cleanup' | 'compress', packName: string) => {
        if (!selectedInstance || !packName) return;
        try {
            setRunningPackAction(`${action}:${packName}`);
            const result = action === 'cleanup'
                ? await window.electronAPI.toolsResourcepackCleanup(selectedInstance, packName)
                : await window.electronAPI.toolsResourcepackCompressPng(selectedInstance, packName);
            if (!result?.success) {
                addNotification(t('tools_page.packs.action_failed', 'That did not work: {{error}}', { error: errorText(result) }), 'error');
                return;
            }
            addNotification(
                action === 'cleanup'
                    ? t('tools_page.packs.cleanup_done', '{{count}} unneeded file(s) removed.', { count: result.removedFiles || 0 })
                    : t('tools_page.packs.compress_done', '{{changed}} of {{scanned}} images made smaller, {{saved}} saved.', {
                        changed: result.changed || 0, scanned: result.scanned || 0, saved: formatBytes(result.savedBytes || 0)
                    }),
                'success'
            );
            await refreshResourcepackReport(selectedInstance);
        } catch (err: any) {
            addNotification(t('tools_page.packs.action_failed', 'That did not work: {{error}}', { error: errorText(err) }), 'error');
        } finally {
            setRunningPackAction('');
        }
    };

    // ── render ──

    const tools: { id: ToolId; icon: any; title: string; desc: string }[] = [
        {
            id: 'worlds',
            icon: Globe,
            title: t('tools_page.worlds.title', 'Worlds'),
            desc: t('tools_page.worlds.short', 'Check, back up and copy worlds'),
        },
        {
            id: 'migrate',
            icon: ArrowRightLeft,
            title: t('tools_page.migrate.title', 'Change version'),
            desc: t('tools_page.migrate.short', 'See which mods work on another version'),
        },
        {
            id: 'packs',
            icon: PackageSearch,
            title: t('tools_page.packs.title', 'Resource packs'),
            desc: t('tools_page.packs.short', 'Make packs smaller and tidy them up'),
        },
    ];

    const healthBadge = (health: string) => {
        if (health === 'ok') {
            return (
                <Badge className="shrink-0 gap-1 bg-emerald-500/15 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/15">
                    <CheckCircle2 className="h-3 w-3" /> {t('tools_page.worlds.health_ok', 'All good')}
                </Badge>
            );
        }
        if (health === 'error') {
            return (
                <Badge className="shrink-0 gap-1 bg-red-500/15 text-red-400 border-red-500/30 hover:bg-red-500/15">
                    <XCircle className="h-3 w-3" /> {t('tools_page.worlds.health_error', 'Will not load')}
                </Badge>
            );
        }
        return (
            <Badge className="shrink-0 gap-1 bg-yellow-500/15 text-yellow-400 border-yellow-500/30 hover:bg-yellow-500/15">
                <AlertTriangle className="h-3 w-3" /> {t('tools_page.worlds.health_warning', 'Small damage')}
            </Badge>
        );
    };

    const statusRows: [string, string, string][] = [
        ['compatible', t('tools_page.migrate.status_compatible', 'Works as is'), 'text-emerald-400'],
        ['update_available', t('tools_page.migrate.status_update', 'Gets updated'), 'text-sky-400'],
        ['replaced_by_other_project', t('tools_page.migrate.status_replaced', 'Replaced by another mod'), 'text-yellow-400'],
        ['no_match', t('tools_page.migrate.status_no_match', 'Not available for this version'), 'text-red-400'],
    ];

    const renderWorlds = () => (
        <section className="space-y-3">
            <div className="flex items-start justify-between gap-3">
                <p className="text-sm text-muted-foreground max-w-2xl">
                    {t('tools_page.worlds.desc', 'Lux checks whether the files of your worlds are intact. Close Minecraft first, otherwise files that are being saved can look damaged. A backup always saves the whole world, so you can go back later.')}
                </p>
                <Button variant="outline" size="sm" onClick={() => refreshWorlds()} disabled={loadingWorlds} className="shrink-0">
                    {loadingWorlds ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                    {t('tools_page.check_again', 'Check again')}
                </Button>
            </div>

            {loadingWorlds && worlds.length === 0 && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground py-8 justify-center">
                    <Loader2 className="h-4 w-4 animate-spin" /> {t('tools_page.worlds.checking', 'Checking worlds...')}
                </div>
            )}
            {!loadingWorlds && worlds.length === 0 && (
                <p className="text-sm text-muted-foreground py-8 text-center rounded-xl border border-dashed border-border/60">
                    {t('tools_page.worlds.empty', 'This instance has no singleplayer worlds yet.')}
                </p>
            )}

            {worlds.map((world) => {
                const isExpanded = expandedWorld === world.folderName;
                const isCopying = copyWorld === world.folderName;
                const hasIssues = Array.isArray(world.issues) && world.issues.length > 0;
                return (
                    <div key={world.folderName} className="rounded-xl border border-border/70 bg-card/40 p-4">
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <div className="text-sm font-semibold truncate">{world.name}</div>
                                <div className="text-xs text-muted-foreground mt-0.5">
                                    {[
                                        world.gameVersion ? `Minecraft ${world.gameVersion}` : null,
                                        world.lastPlayed ? t('tools_page.worlds.last_played', 'played {{date}}', { date: formatDate(world.lastPlayed) }) : null,
                                        formatBytes(world.size),
                                    ].filter(Boolean).join(' · ')}
                                </div>
                            </div>
                            {healthBadge(world.health)}
                        </div>

                        {hasIssues && (
                            <div className="mt-3">
                                <button
                                    type="button"
                                    onClick={() => setExpandedWorld(isExpanded ? '' : world.folderName)}
                                    className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                                >
                                    {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                                    {world.health === 'error'
                                        ? t('tools_page.worlds.what_is_wrong', 'What is wrong?')
                                        : t('tools_page.worlds.damaged_files', '{{count}} damaged map file(s), the rest of the world is fine', { count: world.brokenRegionFiles || world.issues.length })}
                                </button>
                                {isExpanded && (
                                    <ul className="mt-2 space-y-1 text-xs text-muted-foreground list-disc pl-5">
                                        {world.issues.map((issue: any, index: number) => (
                                            <li key={index}>{describeIssue(issue)}</li>
                                        ))}
                                        {(world.brokenRegionFiles || 0) > 20 && (
                                            <li>{t('tools_page.worlds.more_issues', 'and {{count}} more', { count: world.brokenRegionFiles - 20 })}</li>
                                        )}
                                        {world.health === 'warning' && (
                                            <li>{t('tools_page.worlds.warning_hint', 'Minecraft usually just regenerates the affected chunks. Make a backup before you play on.')}</li>
                                        )}
                                    </ul>
                                )}
                            </div>
                        )}

                        <div className="mt-3 flex flex-wrap gap-2">
                            <Button size="sm" variant="outline" onClick={() => handleWorldBackup(world)} disabled={Boolean(worldBusy)}>
                                {worldBusy === `backup:${world.folderName}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Archive className="h-4 w-4" />}
                                {t('tools_page.worlds.backup', 'Back up')}
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => setCopyWorld(isCopying ? '' : world.folderName)} disabled={Boolean(worldBusy)}>
                                <Copy className="h-4 w-4" />
                                {t('tools_page.worlds.copy', 'Copy to instance')}
                            </Button>
                            {world.canRestoreLevelDat && (
                                <Button size="sm" onClick={() => handleRestoreLevelDat(world)} disabled={Boolean(worldBusy)}>
                                    {worldBusy === `restore:${world.folderName}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <History className="h-4 w-4" />}
                                    {t('tools_page.worlds.restore', 'Repair from last save')}
                                </Button>
                            )}
                        </div>

                        {isCopying && (
                            <div className="mt-3 rounded-lg border border-border/60 bg-muted/20 p-3 space-y-2">
                                <p className="text-xs text-muted-foreground">
                                    {t('tools_page.worlds.copy_desc', 'Makes a full copy. The original world stays untouched.')}
                                </p>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                    <select value={copyTarget} onChange={(e) => setCopyTarget(e.target.value)} className={selectClass}>
                                        <InstanceOptions instances={instances} />
                                    </select>
                                    <input
                                        value={copyName}
                                        onChange={(e) => setCopyName(e.target.value)}
                                        className={selectClass}
                                        placeholder={t('tools_page.worlds.copy_name', 'Name of the copy (optional)')}
                                    />
                                </div>
                                <Button size="sm" onClick={() => handleCopyWorld(world)} disabled={Boolean(worldBusy) || !copyTarget}>
                                    {worldBusy === `copy:${world.folderName}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
                                    {t('tools_page.worlds.copy_start', 'Copy world')}
                                </Button>
                            </div>
                        )}
                    </div>
                );
            })}
        </section>
    );

    const renderMigrate = () => {
        const items: any[] = Array.isArray(compatibilityResult?.items) ? compatibilityResult.items : [];
        const summary = compatibilityResult?.summary;
        const externalSource = selected ? getInstanceSource(selected) : 'lux';
        return (
            <section className="space-y-4">
                <p className="text-sm text-muted-foreground max-w-2xl">
                    {t('tools_page.migrate.desc', 'Want to play this instance on another Minecraft version or mod loader? Lux checks every mod first and shows you what would happen. Nothing changes until you click "Switch instance".')}
                </p>

                <div className="rounded-xl border border-border/70 bg-card/40 p-4 space-y-3">
                    <div className="text-xs text-muted-foreground">
                        {t('tools_page.migrate.current', 'Currently: {{loader}} {{version}}', {
                            loader: selected?.loader || 'Vanilla', version: selected?.version || '?'
                        })}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                            <label className="text-xs font-semibold text-muted-foreground">{t('tools_page.migrate.target_loader', 'New mod loader')}</label>
                            <select value={targetLoader} onChange={(e) => { setTargetLoader(e.target.value); setCompatibilityResult(null); }} className={`mt-1 ${selectClass}`}>
                                {LOADER_OPTIONS.map((l) => <option key={l} value={l}>{l}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-muted-foreground">{t('tools_page.migrate.target_version', 'New Minecraft version')}</label>
                            {versionOptions.length > 0 ? (
                                <select value={targetVersion} onChange={(e) => { setTargetVersion(e.target.value); setCompatibilityResult(null); }} className={`mt-1 ${selectClass}`}>
                                    {versionOptions.map((v) => <option key={v} value={v}>{v}</option>)}
                                </select>
                            ) : (
                                <input value={targetVersion} onChange={(e) => setTargetVersion(e.target.value)} className={`mt-1 ${selectClass}`} placeholder="1.21.11" />
                            )}
                        </div>
                    </div>
                    <Button onClick={handleScanCompatibility} disabled={scanningCompatibility || !targetVersion}>
                        {scanningCompatibility ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRightLeft className="h-4 w-4" />}
                        {scanningCompatibility ? t('tools_page.migrate.checking', 'Checking mods...') : t('tools_page.migrate.check', 'Check mods')}
                    </Button>
                </div>

                {summary && (
                    <div className="rounded-xl border border-border/70 bg-card/40 p-4 space-y-3">
                        <p className="text-sm font-semibold">
                            {summary.total === 0
                                ? t('tools_page.migrate.nothing', 'This instance has no mods, packs or shaders from Modrinth or CurseForge to check.')
                                : summary.noMatch === 0
                                    ? t('tools_page.migrate.all_good', 'All {{count}} items can come along.', { count: summary.total })
                                    : t('tools_page.migrate.some_missing', '{{missing}} of {{count}} items are not available for {{version}} yet.', { missing: summary.noMatch, count: summary.total, version: targetVersion })}
                        </p>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                            {([
                                [statusRows[0], summary.compatible],
                                [statusRows[1], summary.updateAvailable],
                                [statusRows[2], summary.replaced],
                                [statusRows[3], summary.noMatch],
                            ] as [[string, string, string], number][]).map(([[key, label, color], value]) => (
                                <div key={key} className="rounded-lg bg-muted/30 px-3 py-2">
                                    <div className={`text-lg font-semibold tabular-nums ${color}`}>{value ?? 0}</div>
                                    <div className="text-xs text-muted-foreground">{label}</div>
                                </div>
                            ))}
                        </div>

                        {items.some((item) => item.status !== 'compatible') && (
                            <ul className="max-h-60 overflow-auto divide-y divide-border/50 rounded-lg border border-border/50">
                                {items.filter((item) => item.status !== 'compatible').map((item, index) => {
                                    const row = statusRows.find(([key]) => key === item.status);
                                    return (
                                        <li key={`${item.id || item.name}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                                            <span className="truncate">{item.title || item.name || item.id}</span>
                                            <span className={`text-xs shrink-0 ${row?.[2] || ''}`}>
                                                {row?.[1]}{item.nextVersionLabel ? ` (${item.nextVersionLabel})` : ''}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}

                        {summary.total > 0 && externalSource !== 'lux' && (
                            <p className="text-xs text-muted-foreground">
                                {t('tools_page.migrate.external', 'This instance belongs to {{app}}. Change its version there, Lux only shows you the check.', { app: sourcePlatformLabel(externalSource) })}
                            </p>
                        )}

                        {summary.total > 0 && externalSource === 'lux' && (
                            <>
                                {summary.noMatch > 0 && (
                                    <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                                        <input type="checkbox" checked={removeNoMatchOnApply} onChange={(e) => setRemoveNoMatchOnApply(e.target.checked)} className="rounded" />
                                        {t('tools_page.migrate.remove_missing', 'Remove the items that are not available (otherwise they stay and may crash the game)')}
                                    </label>
                                )}
                                <div className="flex items-start gap-2 rounded-lg bg-yellow-500/10 border border-yellow-500/20 px-3 py-2 text-xs text-yellow-300">
                                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                                    {t('tools_page.migrate.warning', 'This changes the instance itself. Back up important worlds first (Worlds tab). Worlds opened in a newer version cannot go back to an older one.')}
                                </div>
                                <Button onClick={handleApplyCompatibilityFix} disabled={applyingCompatibility}>
                                    {applyingCompatibility ? <Loader2 className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
                                    {t('tools_page.migrate.apply', 'Switch instance to {{loader}} {{version}}', { loader: targetLoader, version: targetVersion })}
                                </Button>
                            </>
                        )}
                    </div>
                )}

                {compatLog.length > 0 && (
                    <div>
                        <button
                            type="button"
                            onClick={() => setShowCompatLog((v) => !v)}
                            className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                        >
                            <ScrollText className="h-3 w-3" />
                            {t('tools_page.migrate.details', 'Technical details')}
                            {showCompatLog ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                        </button>
                        {showCompatLog && (
                            <div className="mt-2 h-52 overflow-auto rounded-lg bg-black/50 px-4 py-3 font-mono text-xs text-green-400 leading-relaxed select-text cursor-text">
                                {compatLog.map((line, i) => <div key={i} className="whitespace-pre-wrap">{line}</div>)}
                                <div ref={logEndRef} />
                            </div>
                        )}
                    </div>
                )}
            </section>
        );
    };

    const renderPacks = () => (
        <section className="space-y-3">
            <div className="flex items-start justify-between gap-3">
                <p className="text-sm text-muted-foreground max-w-2xl">
                    {t('tools_page.packs.desc', '"Make images smaller" shrinks the textures without changing how they look, so packs load faster. "Remove leftovers" deletes files the game never uses, like Photoshop files or Thumbs.db.')}
                </p>
                <Button variant="outline" size="sm" onClick={() => refreshResourcepackReport()} disabled={loadingResourcepacks} className="shrink-0">
                    {loadingResourcepacks ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                    {t('tools_page.check_again', 'Check again')}
                </Button>
            </div>

            {!loadingResourcepacks && resourcepackReport.length === 0 && (
                <p className="text-sm text-muted-foreground py-8 text-center rounded-xl border border-dashed border-border/60">
                    {t('tools_page.packs.empty', 'This instance has no resource packs.')}
                </p>
            )}

            {resourcepackReport.map((pack) => {
                const junk = pack.junkFiles?.length || 0;
                return (
                    <div key={pack.packName} className="rounded-xl border border-border/70 bg-card/40 p-4">
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <div className="text-sm font-semibold truncate">{pack.packName.replace(/\.zip$/i, '')}</div>
                                <div className="text-xs text-muted-foreground mt-0.5">
                                    {t('tools_page.packs.stats', '{{size}} · {{images}} images', { size: formatBytes(pack.bytes), images: pack.pngFiles })}
                                    {junk > 0 ? ` · ${t('tools_page.packs.leftovers', '{{count}} leftover file(s)', { count: junk })}` : ''}
                                </div>
                            </div>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                            <Button size="sm" onClick={() => runResourcepackAction('compress', pack.packName)} disabled={runningPackAction.length > 0 || pack.pngFiles === 0}>
                                {runningPackAction === `compress:${pack.packName}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
                                {t('tools_page.packs.compress', 'Make images smaller')}
                            </Button>
                            {junk > 0 && (
                                <Button size="sm" variant="outline" onClick={() => runResourcepackAction('cleanup', pack.packName)} disabled={runningPackAction.length > 0}>
                                    {runningPackAction === `cleanup:${pack.packName}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                                    {t('tools_page.packs.cleanup', 'Remove leftovers')}
                                </Button>
                            )}
                        </div>
                    </div>
                );
            })}
        </section>
    );

    return (
        <div className="h-full flex flex-col overflow-hidden">
            <div className="border-b border-border px-6 py-5 shrink-0">
                <div className="flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-xl bg-primary/15 text-primary border border-primary/25 flex items-center justify-center">
                            <Wrench className="h-5 w-5" />
                        </div>
                        <div>
                            <h1 className="text-lg font-semibold tracking-tight text-foreground">
                                {t('common.useful_tools', 'Useful Tools')}
                            </h1>
                            <p className="text-sm text-muted-foreground">
                                {t('tools_page.subtitle', 'Helpers for your instances: worlds, version changes and resource packs.')}
                            </p>
                        </div>
                    </div>
                    {instances.length > 0 && (
                        <div className="w-full sm:w-72">
                            <label className="text-xs font-semibold text-muted-foreground">{t('tools_page.instance', 'Instance')}</label>
                            <select value={selectedInstance} onChange={(e) => setSelectedInstance(e.target.value)} className={`mt-1 ${selectClass}`}>
                                <InstanceOptions instances={instances} />
                            </select>
                        </div>
                    )}
                </div>
            </div>

            <PageContent>
                {instances.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center rounded-2xl border border-dashed border-border/60 bg-muted/10">
                        <AlertCircle className="h-6 w-6 text-muted-foreground" />
                        <p className="text-sm text-muted-foreground">
                            {t('tools_page.no_instances', 'Create an instance in the Launcher tab first, then its tools show up here.')}
                        </p>
                    </div>
                ) : (
                    <div className="space-y-5">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            {tools.map(({ id, icon: Icon, title, desc }) => (
                                <button
                                    key={id}
                                    type="button"
                                    onClick={() => setActiveTool(id)}
                                    className={`text-left rounded-xl border p-4 transition ${activeTool === id
                                        ? 'border-primary/50 bg-primary/10'
                                        : 'border-border bg-card/40 hover:bg-muted/40'}`}
                                >
                                    <div className="flex items-center gap-2">
                                        <Icon className={`h-4 w-4 ${activeTool === id ? 'text-primary' : 'text-muted-foreground'}`} />
                                        <span className="text-sm font-semibold">{title}</span>
                                    </div>
                                    <p className="mt-1 text-xs text-muted-foreground">{desc}</p>
                                </button>
                            ))}
                        </div>

                        {activeTool === 'worlds' && renderWorlds()}
                        {activeTool === 'migrate' && renderMigrate()}
                        {activeTool === 'packs' && renderPacks()}
                    </div>
                )}
            </PageContent>
        </div>
    );
}

export default ToolsDashboard;
