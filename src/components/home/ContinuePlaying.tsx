import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Play, Square, Loader2, Box, Globe, Server, Timer, ChevronRight } from 'lucide-react';
import { Button } from '../ui/button';
import { useImageAccent, accentStyle } from '../../utils/imageAccent';

// "Weiterspielen": die zuletzt gespielte Instanz gross oben auf der Startseite.
// Ein Klick startet direkt in die letzte Welt oder auf den letzten Server.

type Target = { kind: 'world'; name: string; id: string; at: number } | { kind: 'server'; address: string; at: number } | null;

const isLocalIcon = (icon?: string) => !!icon && (icon.startsWith('data:') || icon.startsWith('app-media://'));

export function formatSeconds(ms: number, lang: string) {
    return (ms / 1000).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export default function ContinuePlaying({ instance, status, pending, accentEnabled = true, formatTimeAgo, onLaunch, onOpen }: {
    instance: any;
    status?: string;
    pending?: boolean;
    accentEnabled?: boolean;
    formatTimeAgo: (t: number) => string;
    onLaunch: (quickPlay?: { world?: string; server?: string }) => void;
    onOpen: () => void;
}) {
    const { t, i18n } = useTranslation();
    const [target, setTarget] = useState<Target>(null);
    const [lastStart, setLastStart] = useState<number | null>(null);
    const icon = isLocalIcon(instance?.icon) ? instance.icon : null;
    const accent = useImageAccent(icon, accentEnabled);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const [worlds, hist] = await Promise.all([
                window.electronAPI.getWorlds?.(instance.name).catch(() => null),
                window.electronAPI.getLaunchHistory?.(instance.name).catch(() => null)
            ]);
            if (cancelled) return;
            const world = worlds?.success && Array.isArray(worlds.worlds)
                ? [...worlds.worlds].sort((a, b) => Number(b.lastPlayed || 0) - Number(a.lastPlayed || 0))[0]
                : null;
            const server = hist?.lastServer || null;
            const worldAt = world ? Number(world.lastPlayed || 0) : 0;
            if (server && (!world || Number(server.at) > worldAt)) setTarget({ kind: 'server', address: server.address, at: Number(server.at) });
            else if (world) setTarget({ kind: 'world', name: world.name || world.folderName, id: world.folderName, at: worldAt });
            else setTarget(null);
            const list = Array.isArray(hist?.history) ? hist.history : [];
            setLastStart(list.length ? list[list.length - 1].totalMs : null);
        })();
        return () => { cancelled = true; };
    }, [instance?.name, instance?.lastPlayed]);

    const isRunning = status === 'running';
    const busy = status === 'launching' || status === 'installing' || pending;
    const quickPlay = target?.kind === 'world' ? { world: target.id } : target?.kind === 'server' ? { server: target.address } : undefined;

    return (
        <section
            style={accentStyle(accent)}
            className="relative mb-8 overflow-hidden rounded-xl border border-border bg-card"
            aria-label={t('continue.title')}
        >
            {/* Farbschleier aus dem Instanz-Icon */}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-primary/25 via-primary/10 to-transparent" />
            {icon && (
                <img src={icon} alt="" aria-hidden className="pointer-events-none absolute -right-10 -top-16 h-72 w-72 rotate-6 object-cover opacity-[0.12] blur-[2px]" />
            )}
            <div className="relative flex flex-wrap items-center gap-5 p-5">
                <button
                    type="button"
                    onClick={onOpen}
                    className="h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-border bg-muted shadow-sm flex items-center justify-center"
                    aria-label={t('continue.open_instance', { name: instance.name })}
                >
                    {icon ? <img src={icon} alt="" className="h-full w-full object-cover" /> : <Box className="h-8 w-8 text-muted-foreground" />}
                </button>
                <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">{t('continue.title')}</p>
                    <button type="button" onClick={onOpen} className="mt-0.5 flex max-w-full items-center gap-1 text-left text-2xl font-semibold text-foreground hover:underline">
                        <span className="truncate">{instance.name}</span>
                        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
                    </button>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                        {target?.kind === 'world' && (
                            <span className="flex items-center gap-1.5"><Globe className="h-3.5 w-3.5" />{t('continue.world', { name: target.name })}</span>
                        )}
                        {target?.kind === 'server' && (
                            <span className="flex items-center gap-1.5"><Server className="h-3.5 w-3.5" />{t('continue.server', { name: target.address })}</span>
                        )}
                        <span>{instance.loader ? `${instance.loader} ` : ''}{instance.version}</span>
                        {instance.lastPlayed && <span>{t('home.played_ago', { time: formatTimeAgo(instance.lastPlayed) })}</span>}
                        {lastStart != null && (
                            <span className="flex items-center gap-1.5">
                                <Timer className="h-3.5 w-3.5" />{t('launch_time.last_value', { time: formatSeconds(lastStart, i18n.language?.replace('_', '-') || 'de') })}
                            </span>
                        )}
                    </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    {quickPlay && !isRunning && (
                        <Button variant="outline" size="lg" disabled={busy} onClick={() => onLaunch()}>
                            {t('continue.menu_only')}
                        </Button>
                    )}
                    <Button
                        size="lg"
                        className="min-w-[11rem] gap-2 text-base"
                        variant={isRunning ? 'destructive' : 'default'}
                        disabled={busy && !isRunning}
                        onClick={() => onLaunch(isRunning ? undefined : quickPlay)}
                        autoFocus={false}
                    >
                        {isRunning ? <Square className="h-4 w-4" /> : busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
                        {isRunning ? t('common.stop', 'Stop') : busy ? t('continue.starting') : t('continue.play')}
                    </Button>
                </div>
            </div>
        </section>
    );
}
