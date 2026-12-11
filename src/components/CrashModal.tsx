import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    AlertTriangle, X, RotateCcw, Upload, FolderOpen, FileText, Copy, Check, Puzzle, Download,
    Power, MemoryStick, Coffee, MonitorCog, Sparkles, Settings2, Archive, Globe, Loader2, ScrollText, Wrench, SlidersHorizontal
} from 'lucide-react';
import { installLuxClientMod } from '../utils/luxMod';

// Absturzdialog. Die Ursache kommt fertig aus dem Backend (utils/crashAnalyzer.js):
// category + values, Verursacher-Mods, passende Aktionen und ein Log-Ausschnitt.
// Alle Texte liegen unter crash_v2.* in den Sprachdateien.

type Culprit = { id?: string | null; name: string; file?: string | null; version?: string | null };
type Excerpt = { source: string; startLine: number; lines: string[]; highlight: number[] };
type Analysis = {
    category: string;
    values: Record<string, any>;
    culprits: Culprit[];
    actions: string[];
    items: any[];
    excerpt: Excerpt | null;
    description: string | null;
    exception: string | null;
    exitCode: number | null;
    exitKind: string;
    confidence: 'high' | 'medium' | 'low';
    crashReportPath?: string | null;
    modIssues?: any[];
};

type Status = { type: 'info' | 'success' | 'error'; text: string } | null;

const formatDuration = (ms?: number | null) => {
    if (!Number.isFinite(ms as number) || (ms as number) < 0) return '';
    const s = Math.round((ms as number) / 1000);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min ${s % 60} s`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
};

const normalize = (value: any) => String(value || '').trim().toLowerCase();
const compact = (value: any) => normalize(value).replace(/[^a-z0-9]+/g, '');

const ACTION_ICONS: Record<string, any> = {
    install_dependencies: Download,
    disable_culprits: Power,
    update_mods: Puzzle,
    increase_memory: MemoryStick,
    decrease_memory: MemoryStick,
    fix_java: Coffee,
    update_drivers: MonitorCog,
    disable_shaders: Sparkles,
    reset_config_file: Settings2,
    reset_config: Settings2,
    open_backups: Archive,
    open_worlds: Globe,
    update_lux: Download,
    open_mods: Puzzle,
    open_java_settings: SlidersHorizontal,
    repair_instance: Wrench
};

export const describeModIssue = (t: any, issue: any) => t(`crash_v2.pre.${issue.type}`, {
    ...issue,
    count: Array.isArray(issue.files) ? issue.files.length : 2,
    modLoader: issue.modLoader ? issue.modLoader.charAt(0).toUpperCase() + issue.modLoader.slice(1) : '',
    instanceLoader: issue.instanceLoader ? issue.instanceLoader.charAt(0).toUpperCase() + issue.instanceLoader.slice(1) : ''
});

const CrashModal = ({ isOpen, onClose, crashData, onFixApplied, onOpenInstance }: any) => {
    const { t } = useTranslation();
    const [busy, setBusy] = useState<string | null>(null);
    const [status, setStatus] = useState<Status>(null);
    const [fixApplied, setFixApplied] = useState(false);
    const [copied, setCopied] = useState<string | null>(null);
    const [showReport, setShowReport] = useState(false);

    const analysis: Analysis | null = crashData?.analysis || null;
    const instanceName = String(crashData?.instanceName || '');

    useEffect(() => {
        setBusy(null);
        setStatus(null);
        setFixApplied(false);
        setCopied(null);
        setShowReport(false);
    }, [crashData]);

    useEffect(() => {
        if (!isOpen) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isOpen, onClose]);

    const category = analysis?.category || 'unknown';
    const values = analysis?.values || {};
    const culprits = analysis?.culprits || [];
    const disableableCulprits = culprits.filter((c) => c.file && !/lux/i.test(`${c.id} ${c.file}`));
    const items = analysis?.items || [];
    const modIssues = (analysis?.modIssues || []).filter((issue) => issue.severity === 'error');

    const fixActions = useMemo(() => {
        const list = (analysis?.actions || []).filter((a) => !['upload_log', 'open_mods'].includes(a));
        if (list.includes('disable_culprits') && disableableCulprits.length === 0) return list.filter((a) => a !== 'disable_culprits');
        return list;
    }, [analysis, disableableCulprits.length]);

    if (!isOpen || !crashData) return null;

    const exitText = analysis
        ? t(`crash_v2.exit.${analysis.exitKind || 'unknown'}`, { code: analysis.exitCode })
        : (crashData.exitCode != null ? t('crash_v2.exit.other', { code: crashData.exitCode }) : '');

    const copyText = async (key: string, text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(key);
            setTimeout(() => setCopied((current) => (current === key ? null : current)), 1800);
        } catch (_) { /* Zwischenablage nicht verfuegbar */ }
    };

    const fullLog = async () => {
        if (typeof crashData.logContent === 'string' && crashData.logContent) return crashData.logContent;
        const res = await window.electronAPI.getCrashLog?.(instanceName);
        return res?.content || '';
    };

    const run = async (key: string, task: () => Promise<{ ok: boolean; text?: string }>) => {
        setBusy(key);
        setStatus({ type: 'info', text: t('crash_v2.status.working') });
        try {
            const res = await task();
            if (res.ok) {
                setStatus({ type: 'success', text: res.text || t('crash_v2.status.done') });
                setFixApplied(true);
                onFixApplied?.();
            } else {
                setStatus({ type: 'error', text: t('crash_v2.status.failed', { error: res.text || '?' }) });
            }
        } catch (err: any) {
            setStatus({ type: 'error', text: t('crash_v2.status.failed', { error: err?.message || String(err) }) });
        } finally {
            setBusy(null);
        }
    };

    // Fehlende Mod ueber Modrinth (und CurseForge als Rueckfall) suchen und installieren,
    // nur bei eindeutigem Treffer, damit nie die falsche Mod landet.
    const installByName = async (wanted: string) => {
        const instances = await window.electronAPI.getInstances();
        const instance = Array.isArray(instances) ? instances.find((i: any) => i?.name === instanceName) : null;
        const loader = normalize(instance?.loader || crashData.loader || 'fabric') || 'fabric';
        const gameVersion = String(instance?.version || crashData.version || '').trim();
        const facets: string[][] = [];
        if (loader && loader !== 'vanilla') facets.push([`categories:${loader}`]);
        if (gameVersion) facets.push([`versions:${gameVersion}`]);
        const target = compact(wanted.replace(/-api$/i, 'api'));
        const searchRes = await window.electronAPI.searchModrinth(wanted, facets, { limit: 10, index: 'relevance', projectType: 'mod', includeCurseforge: true });
        const results = Array.isArray(searchRes?.results) ? searchRes.results : [];
        const exact = results.find((p: any) => [p.slug, p.title, p.project_id].some((v) => compact(v) === compact(wanted) || compact(v) === target));
        if (!exact) return { ok: false, text: wanted };
        const versionsRes = await window.electronAPI.getModVersions(exact.project_id, loader !== 'vanilla' ? [loader] : [], gameVersion ? [gameVersion] : [], exact.curseforge_project_id || null);
        const version = versionsRes?.versions?.[0];
        const file = version?.files?.find((f: any) => f.primary) || version?.files?.[0];
        if (!file?.url) return { ok: false, text: wanted };
        const res = await window.electronAPI.installMod({
            instanceName, projectId: version.project_id || exact.project_id, versionId: version.id,
            filename: file.filename, url: file.url, projectType: 'mod', fallbackCurseForgeProjectId: exact.curseforge_project_id || null
        });
        return { ok: Boolean(res?.success), text: exact.title || wanted };
    };

    const handleAction = (action: string, culprit?: Culprit) => {
        switch (action) {
            case 'install_dependencies':
                return run(action, async () => {
                    const wanted = [...new Set(items.filter((i) => i.kind === 'install').map((i) => i.id || i.name).filter(Boolean))] as string[];
                    const done: string[] = [];
                    const failed: string[] = [];
                    for (const name of wanted) {
                        const r = await installByName(name);
                        (r.ok ? done : failed).push(r.text || name);
                    }
                    if (failed.length) return { ok: false, text: failed.join(', ') };
                    return { ok: true, text: t('crash_v2.status.installed', { names: done.join(', ') }) };
                });
            case 'disable_culprits': {
                const targets = culprit ? [culprit] : disableableCulprits;
                return run(culprit ? `disable:${culprit.file}` : action, async () => {
                    const res = await window.electronAPI.crashDisableMods(instanceName, targets.map((c) => c.file));
                    return res?.success
                        ? { ok: true, text: t('crash_v2.status.disabled', { names: targets.map((c) => c.name).join(', ') }) }
                        : { ok: false, text: res?.error };
                });
            }
            case 'increase_memory':
                return run(action, async () => {
                    const res = await window.electronAPI.increaseInstanceMemory(instanceName);
                    return res?.success
                        ? { ok: true, text: t('crash_v2.status.memory', { from: res.previousMemory, to: res.newMemory }) }
                        : { ok: false, text: res?.error };
                });
            case 'fix_java':
                return run(action, async () => {
                    const res = await window.electronAPI.reinstallInstance(instanceName, 'java');
                    return { ok: Boolean(res?.success), text: res?.error };
                });
            case 'update_drivers':
                window.electronAPI.openExternal(values.driverUrl || 'https://help.minecraft.net/hc/en-us/articles/4409137348877');
                return undefined;
            case 'disable_shaders':
                return run(action, async () => {
                    const res = await window.electronAPI.crashDisableShaders(instanceName);
                    return { ok: Boolean(res?.success), text: res?.error };
                });
            case 'reset_config_file':
                return run(action, async () => {
                    const res = await window.electronAPI.crashResetConfigFile(instanceName, values.file);
                    return res?.success
                        ? { ok: true, text: t('crash_v2.status.config_reset', { file: res.backup }) }
                        : { ok: false, text: res?.error };
                });
            case 'repair_instance':
                // Laedt Minecraft- und Loader-Dateien neu; Mods, Welten und Configs bleiben.
                return run(action, async () => {
                    const res = await window.electronAPI.reinstallInstance(instanceName, 'soft');
                    return { ok: Boolean(res?.success), text: res?.error };
                });
            case 'open_java_settings':
                onClose();
                onOpenInstance?.(instanceName, 'settings:java');
                return undefined;
            case 'update_lux':
                return run(action, async () => {
                    const res = await installLuxClientMod(instanceName, crashData.version);
                    return { ok: Boolean(res?.success), text: res?.error };
                });
            case 'upload_log':
                return run(action, async () => {
                    const res = await window.electronAPI.uploadCrashLog(instanceName);
                    if (!res?.success) return { ok: false, text: res?.error };
                    await navigator.clipboard.writeText(res.url).catch(() => {});
                    setFixApplied((v) => v);
                    return { ok: true, text: t('crash_v2.status.uploaded', { url: res.url }) };
                });
            case 'update_mods':
            case 'decrease_memory':
            case 'open_backups':
            case 'open_worlds':
            case 'open_mods':
                onClose();
                onOpenInstance?.(instanceName, action === 'open_worlds' ? 'worlds' : 'content');
                return undefined;
            case 'open_logs':
                onClose();
                onOpenInstance?.(instanceName, 'logs');
                return undefined;
            case 'reset_config':
                window.electronAPI.openInstanceFolder(instanceName);
                return undefined;
            default:
                return undefined;
        }
    };

    const relaunch = async () => {
        onClose();
        try {
            await window.electronAPI.launchGame(instanceName);
        } catch (err) {
            console.error('[CrashModal] Relaunch failed:', err);
        }
    };

    const actionLabel = (action: string) => {
        if (action === 'disable_culprits') {
            return disableableCulprits.length === 1
                ? t('crash_v2.actions.disable_culprits', { name: disableableCulprits[0].name })
                : t('crash_v2.actions.disable_all', { count: disableableCulprits.length });
        }
        if (action === 'reset_config_file') return t('crash_v2.actions.reset_config_file', { file: String(values.file || '').split('/').pop() });
        return t(`crash_v2.actions.${action}`);
    };

    const itemText = (item: any) => {
        switch (item.kind) {
            case 'install': return item.version
                ? t('crash_v2.items.install_version', { name: item.name || item.id, version: item.version })
                : t('crash_v2.items.install', { name: item.name || item.id });
            case 'replace': return t('crash_v2.items.replace', { name: item.name || item.id, found: item.found, wanted: item.wanted });
            case 'remove': return t('crash_v2.items.remove', { name: item.name || item.id });
            case 'requires': return t('crash_v2.items.requires', { name: item.name || item.id, dependency: item.dependency, wanted: item.wanted || '*' });
            case 'incompatible': return t('crash_v2.items.incompatible', { name: item.name, other: item.other });
            default: return JSON.stringify(item);
        }
    };

    const excerpt = analysis?.excerpt || null;
    const excerptText = excerpt ? excerpt.lines.join('\n') : '';
    const categoryValues = {
        ...values,
        mod: values.mod || culprits[0]?.name || '?',
        memory: values.memory || '?',
        required: values.required || '?',
        current: values.current || '?',
        className: values.className || '?',
        arg: values.arg || '?'
    };
    const visibleItems = items.filter((i) => i.kind !== 'requires' || !items.some((o) => o.kind === 'install' && compact(o.id) === compact(i.dependency)));
    const confidence = analysis?.confidence || 'low';

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200" role="dialog" aria-modal="true" aria-labelledby="crash-title">
            <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl animate-in zoom-in-95 duration-200">
                {/* Kopf */}
                <div className="flex items-start gap-4 border-b border-border bg-gradient-to-r from-red-500/15 via-red-500/5 to-transparent px-6 py-5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-red-500/20 text-red-400">
                        <AlertTriangle className="h-6 w-6" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold uppercase tracking-wider text-red-400">
                            {instanceName} {t('crash_v2.title_suffix')}
                        </div>
                        <h2 id="crash-title" className="mt-0.5 text-xl font-bold text-foreground">
                            {t(`crash_v2.cat.${category}.title`)}
                        </h2>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            {crashData.version && <span>{crashData.loader || 'Vanilla'} {crashData.version}</span>}
                            {crashData.sessionMs != null && <span>{t('crash_v2.after', { time: formatDuration(crashData.sessionMs) })}</span>}
                            {exitText && <span>{exitText}</span>}
                            <span className={`rounded px-1.5 py-0.5 font-semibold ${confidence === 'high' ? 'bg-emerald-500/15 text-emerald-400' : confidence === 'medium' ? 'bg-amber-500/15 text-amber-400' : 'bg-muted text-muted-foreground'}`}>
                                {t(`crash_v2.confidence.${confidence}`)}
                            </span>
                        </div>
                    </div>
                    <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground" aria-label={t('crash_v2.actions.close')}>
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_19rem]">
                    {/* Links: Ursache + Log */}
                    <div className="min-w-0 space-y-5 p-6">
                        <section>
                            <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t('crash_v2.what')}</h3>
                            <p className="text-sm leading-relaxed text-foreground/90">{t(`crash_v2.cat.${category}.text`, categoryValues)}</p>
                            {analysis?.exception && (
                                <div className="mt-2 truncate rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground" title={analysis.exception}>
                                    <span className="font-sans font-semibold text-foreground/70">{t('crash_v2.exception')}: </span>{analysis.exception}
                                </div>
                            )}
                        </section>

                        {visibleItems.length > 0 && (
                            <ul className="space-y-1.5">
                                {visibleItems.slice(0, 12).map((item, i) => (
                                    <li key={i} className="flex items-start gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-sm">
                                        <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${item.kind === 'install' ? 'bg-primary' : 'bg-amber-400'}`} />
                                        <span className="min-w-0">
                                            <span className="text-foreground">{itemText(item)}</span>
                                            {item.requiredBy && <span className="text-muted-foreground"> · {t('crash_v2.items.required_by', { mod: item.requiredBy })}</span>}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}

                        {culprits.length > 0 && (
                            <section>
                                <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t('crash_v2.culprits')}</h3>
                                <div className="flex flex-wrap gap-2">
                                    {culprits.slice(0, 6).map((c) => {
                                        const canDisable = c.file && !/lux/i.test(`${c.id} ${c.file}`);
                                        return (
                                            <div key={c.file || c.id || c.name} className="flex items-center gap-2 rounded-lg border border-red-500/25 bg-red-500/10 py-1 pl-3 pr-1 text-sm">
                                                <Puzzle className="h-3.5 w-3.5 text-red-400" />
                                                <span className="font-semibold text-foreground">{c.name}</span>
                                                {c.version && <span className="text-xs text-muted-foreground">{c.version}</span>}
                                                {canDisable && (
                                                    <button
                                                        onClick={() => handleAction('disable_culprits', c)}
                                                        disabled={Boolean(busy)}
                                                        className="ml-1 flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-50"
                                                        title={t('crash_v2.actions.disable_culprits', { name: c.name })}
                                                    >
                                                        {busy === `disable:${c.file}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Power className="h-3 w-3" />}
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                                <p className="mt-1.5 text-[11px] text-muted-foreground">{t('crash_v2.culprit_hint')}</p>
                            </section>
                        )}

                        {modIssues.length > 0 && (
                            <section>
                                <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t('crash_v2.more_found')}</h3>
                                <ul className="space-y-1 text-sm">
                                    {modIssues.slice(0, 8).map((issue, i) => (
                                        <li key={i} className="flex items-start gap-2 text-foreground/90">
                                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                                            <span>{describeModIssue(t, issue)}</span>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}

                        <section>
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{t('crash_v2.excerpt')}</h3>
                                {excerpt && (
                                    <div className="flex items-center gap-1">
                                        <span className="mr-1 text-[11px] text-muted-foreground">{t('crash_v2.excerpt_source', { source: excerpt.source, line: excerpt.startLine })}</span>
                                        <button onClick={() => copyText('excerpt', excerptText)} className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-muted-foreground hover:bg-accent hover:text-foreground">
                                            {copied === 'excerpt' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                                            {copied === 'excerpt' ? t('crash_v2.status.copied') : t('crash_v2.actions.copy_excerpt')}
                                        </button>
                                    </div>
                                )}
                            </div>
                            {excerpt ? (
                                <div className="max-h-72 overflow-auto rounded-lg border border-border bg-black/40 py-2 font-mono text-[11px] leading-[1.55] select-text">
                                    {excerpt.lines.map((line, i) => {
                                        const hit = excerpt.highlight.includes(i);
                                        return (
                                            <div key={i} className={`flex gap-3 px-3 ${hit ? 'bg-red-500/15' : ''}`}>
                                                <span className="w-8 shrink-0 select-none text-right text-muted-foreground/50">{excerpt.startLine + i}</span>
                                                <span className={`whitespace-pre-wrap break-all ${hit ? 'text-red-300' : /^\s+at /.test(line) ? 'text-muted-foreground' : 'text-foreground/85'}`}>{line || ' '}</span>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">{t('crash_v2.no_excerpt')}</p>
                            )}
                            {showReport && (
                                <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-black/40 p-3 font-mono text-[11px] text-foreground/80 select-text">{crashData.logContent}</pre>
                            )}
                        </section>
                    </div>

                    {/* Rechts: Aktionen */}
                    <aside className="space-y-4 border-t border-border bg-background/40 p-5 md:border-l md:border-t-0">
                        {fixActions.length > 0 && (
                            <div>
                                <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t('crash_v2.fixes')}</h3>
                                <div className="space-y-2">
                                    {fixActions.map((action, index) => {
                                        const Icon = ACTION_ICONS[action] || Settings2;
                                        const primary = index === 0;
                                        return (
                                            <button
                                                key={action}
                                                onClick={() => handleAction(action)}
                                                disabled={Boolean(busy)}
                                                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition-colors disabled:opacity-50 ${primary ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border border-border bg-card text-foreground hover:bg-accent'}`}
                                            >
                                                {busy === action ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Icon className="h-4 w-4 shrink-0" />}
                                                <span className="min-w-0 leading-snug">{actionLabel(action)}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {status && (
                            <div className={`rounded-lg border px-3 py-2 text-xs font-medium leading-relaxed break-words ${status.type === 'success' ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400' : status.type === 'error' ? 'border-red-500/25 bg-red-500/10 text-red-400' : 'border-primary/25 bg-primary/10 text-primary'}`}>
                                {status.text}
                            </div>
                        )}

                        <div className="space-y-1">
                            {[
                                { key: 'upload_log', icon: Upload, label: t('crash_v2.actions.upload_log'), onClick: () => handleAction('upload_log') },
                                { key: 'copy_log', icon: copied === 'log' ? Check : Copy, label: copied === 'log' ? t('crash_v2.status.copied') : t('crash_v2.actions.copy_log'), onClick: async () => copyText('log', await fullLog()) },
                                { key: 'open_report', icon: ScrollText, label: t('crash_v2.actions.open_report'), onClick: () => setShowReport((v) => !v), hidden: !crashData.logContent },
                                { key: 'open_logs', icon: FileText, label: t('crash_v2.actions.open_logs'), onClick: () => handleAction('open_logs') },
                                { key: 'open_mods', icon: Puzzle, label: t('crash_v2.actions.open_mods'), onClick: () => handleAction('open_mods') },
                                { key: 'open_folder', icon: FolderOpen, label: t('crash_v2.actions.open_folder'), onClick: () => window.electronAPI.openInstanceFolder(instanceName) }
                            ].filter((b) => !b.hidden).map((b) => (
                                <button
                                    key={b.key}
                                    onClick={b.onClick}
                                    disabled={busy === b.key}
                                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                                >
                                    {busy === b.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <b.icon className="h-4 w-4" />}
                                    <span className="leading-snug">{b.label}</span>
                                </button>
                            ))}
                        </div>
                    </aside>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-border px-6 py-4">
                    <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                        {t('crash_v2.actions.close')}
                    </button>
                    <button
                        onClick={relaunch}
                        disabled={Boolean(busy)}
                        className={`flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-bold transition-colors disabled:opacity-50 ${fixApplied ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border border-border bg-card text-foreground hover:bg-accent'}`}
                    >
                        <RotateCcw className="h-4 w-4" />
                        {t('crash_v2.actions.relaunch')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default CrashModal;
