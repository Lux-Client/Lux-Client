import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, AlertCircle, Play, Puzzle, X, Loader2 } from 'lucide-react';
import { describeModIssue } from './CrashModal';

// Zeigt, was die Mod-Pruefung vor dem Start gefunden hat (doppelt, falscher Loader,
// falsche Minecraft-Version, fehlende Abhaengigkeit). "Trotzdem starten" ueberspringt
// die Pruefung genau fuer diesen einen Start.
const ModIssuesModal = ({ data, onClose, onOpenInstance }: any) => {
    const { t } = useTranslation();
    const [starting, setStarting] = useState(false);

    useEffect(() => {
        setStarting(false);
        if (!data) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [data, onClose]);

    if (!data) return null;
    const issues = Array.isArray(data.issues) ? data.issues : [];
    const errors = issues.filter((i: any) => i.severity === 'error');
    const warnings = issues.filter((i: any) => i.severity !== 'error');

    const startAnyway = async () => {
        setStarting(true);
        try {
            await window.electronAPI.launchGame(data.instanceName, data.quickPlay || undefined, { skipModCheck: true });
        } finally {
            setStarting(false);
            onClose();
        }
    };

    const list = (entries: any[], tone: 'error' | 'warning') => (
        <ul className="space-y-1.5">
            {entries.map((issue, i) => (
                <li key={i} className="flex items-start gap-2.5 rounded-lg border border-border bg-background/60 px-3 py-2 text-sm">
                    {tone === 'error'
                        ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                        : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />}
                    <div className="min-w-0">
                        <div className="text-foreground">{describeModIssue(t, issue)}</div>
                        {Array.isArray(issue.files) && issue.files.length > 0 && (
                            <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={issue.files.join(', ')}>{issue.files.join(', ')}</div>
                        )}
                    </div>
                </li>
            ))}
        </ul>
    );

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm animate-in fade-in duration-200" role="dialog" aria-modal="true" aria-labelledby="mod-issues-title">
            <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl animate-in zoom-in-95 duration-200">
                <div className="flex items-start gap-4 border-b border-border bg-gradient-to-r from-amber-500/15 to-transparent px-6 py-5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400">
                        <Puzzle className="h-6 w-6" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <h2 id="mod-issues-title" className="text-xl font-bold text-foreground">{t('crash_v2.mod_check.title')}</h2>
                        <p className="mt-1 text-sm text-muted-foreground">{t('crash_v2.mod_check.text', { instance: data.instanceName })}</p>
                    </div>
                    <button onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={t('crash_v2.actions.close')}>
                        <X className="h-5 w-5" />
                    </button>
                </div>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6">
                    {errors.length > 0 && (
                        <section>
                            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t('crash_v2.mod_check.errors')}</h3>
                            {list(errors, 'error')}
                        </section>
                    )}
                    {warnings.length > 0 && (
                        <section>
                            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t('crash_v2.mod_check.warnings')}</h3>
                            {list(warnings, 'warning')}
                        </section>
                    )}
                </div>
                <div className="flex items-center justify-end gap-2 border-t border-border px-6 py-4">
                    <button onClick={startAnyway} disabled={starting} className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50">
                        {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                        {t('crash_v2.actions.start_anyway')}
                    </button>
                    <button
                        onClick={() => { onClose(); onOpenInstance?.(data.instanceName, 'content'); }}
                        className="flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-bold text-primary-foreground hover:bg-primary/90"
                    >
                        <Puzzle className="h-4 w-4" />
                        {t('crash_v2.actions.show_mods')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ModIssuesModal;
