import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Timer } from 'lucide-react';

// Startzeit der Instanz (Play-Klick bis Hauptmenue) mit Verlauf der letzten Starts.

type Entry = { at: number; totalMs: number; launcherMs: number | null };

export default function LaunchTimeChip({ instanceName }: { instanceName: string }) {
    const { t, i18n } = useTranslation();
    const [history, setHistory] = useState<Entry[]>([]);
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const lang = (i18n.language || 'de').replace('_', '-');
    const sec = (ms: number) => (ms / 1000).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

    useEffect(() => {
        let cancelled = false;
        const load = () => window.electronAPI.getLaunchHistory?.(instanceName)
            .then((r) => { if (!cancelled && r?.success) setHistory(r.history || []); })
            .catch(() => {});
        load();
        const off = window.electronAPI.onLaunchReady?.((data: any) => { if (data?.instanceName === instanceName) load(); });
        return () => { cancelled = true; off?.(); };
    }, [instanceName]);

    useEffect(() => {
        if (!open) return;
        const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
    }, [open]);

    if (!history.length) return null;
    const last = history[history.length - 1];
    const recent = history.slice(-20);
    const avg = recent.reduce((s, e) => s + e.totalMs, 0) / recent.length;
    const max = Math.max(...recent.map((e) => e.totalMs));

    return (
        <div className="relative" ref={ref}>
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className="flex items-center gap-1.5 rounded-full border border-border bg-card/70 px-2.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
            >
                <Timer className="h-3.5 w-3.5" />
                {t('launch_time.last_value', { time: sec(last.totalMs) })}
            </button>
            {open && (
                <div className="absolute left-0 top-full z-50 mt-2 w-72 rounded-xl border border-border bg-popover p-4 shadow-2xl">
                    <div className="flex items-baseline justify-between">
                        <p className="text-sm font-semibold text-foreground">{t('launch_time.history')}</p>
                        <p className="text-xs text-muted-foreground">{t('launch_time.avg', { time: sec(avg) })}</p>
                    </div>
                    <div className="mt-3 flex h-20 items-end gap-1" role="img" aria-label={t('launch_time.history')}>
                        {recent.map((e, i) => {
                            const launcherShare = e.launcherMs != null ? Math.min(1, e.launcherMs / e.totalMs) : 0;
                            return (
                                <div
                                    key={`${e.at}-${i}`}
                                    title={`${new Date(e.at).toLocaleString(lang)} · ${sec(e.totalMs)} s`}
                                    className="flex flex-1 flex-col justify-end overflow-hidden rounded-sm bg-primary/70"
                                    style={{ height: `${Math.max(8, (e.totalMs / max) * 100)}%`, opacity: i === recent.length - 1 ? 1 : 0.65 }}
                                >
                                    <div className="w-full bg-foreground/40" style={{ height: `${launcherShare * 100}%` }} />
                                </div>
                            );
                        })}
                    </div>
                    <div className="mt-3 flex items-center gap-4 text-[11px] text-muted-foreground">
                        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-foreground/40" />{t('launch_time.launcher')}</span>
                        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-primary/70" />{t('launch_time.game')}</span>
                    </div>
                </div>
            )}
        </div>
    );
}
