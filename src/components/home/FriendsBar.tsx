import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Users, LogIn, RefreshCw } from 'lucide-react';
import { Button } from '../ui/button';

// Freundesleiste: dieselben Freunde wie in der Lux-Mod. Zeigt, wer gerade was spielt,
// und startet auf Wunsch die passende eigene Instanz direkt auf dem Server des Freundes.

type Friend = {
    uuid: string;
    name: string;
    online: boolean;
    activity: { kind: 'menu' | 'single' | 'server'; version?: string | null; server?: string | null; address?: string } | null;
};

const POLL_MS = 30 * 1000;

function Avatar({ uuid, name, online }: { uuid: string; name: string; online: boolean }) {
    const [failed, setFailed] = useState(false);
    return (
        <div className="relative h-9 w-9 shrink-0">
            {failed ? (
                <div className="flex h-9 w-9 items-center justify-center rounded-md bg-muted text-sm font-semibold text-muted-foreground">{name.slice(0, 1).toUpperCase()}</div>
            ) : (
                <img src={`https://mc-heads.net/avatar/${uuid}/36`} alt="" className="h-9 w-9 rounded-md [image-rendering:pixelated]" onError={() => setFailed(true)} />
            )}
            <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${online ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} />
        </div>
    );
}

// Passende Instanz fuer die Version des Freundes: gleiche MC-Version, zuletzt gespielt zuerst.
export function pickInstanceFor(instances: any[], version?: string | null) {
    if (!version) return null;
    return [...instances]
        .filter((i) => String(i.version) === String(version))
        .sort((a, b) => Number(b.lastPlayed || 0) - Number(a.lastPlayed || 0))[0] || null;
}

export default function FriendsBar({ instances, isGuest, onJoin }: {
    instances: any[];
    isGuest?: boolean;
    onJoin: (instanceName: string, address: string) => void;
}) {
    const { t } = useTranslation();
    const [state, setState] = useState<{ loading: boolean; error?: string; friends: Friend[]; incoming: number }>({ loading: true, friends: [], incoming: 0 });

    const load = useCallback(async (force = false) => {
        if (!window.electronAPI.getFriends) return;
        const res = await window.electronAPI.getFriends({ force }).catch(() => null);
        if (!res?.success) {
            setState((s) => ({ ...s, loading: false, error: res?.error || 'offline' }));
            return;
        }
        setState({ loading: false, friends: res.banned ? [] : res.friends || [], incoming: res.incoming || 0 });
    }, []);

    useEffect(() => {
        if (isGuest) return;
        load();
        const id = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
        return () => clearInterval(id);
    }, [isGuest, load]);

    if (isGuest || state.loading) return null;
    if (state.error === 'not_logged_in' || state.error === 'no_token') return null;

    const online = state.friends.filter((f) => f.online).sort((a, b) => {
        const rank = (f: Friend) => (f.activity?.kind === 'server' ? (f.activity.address ? 0 : 1) : f.activity?.kind === 'single' ? 2 : 3);
        return rank(a) - rank(b) || a.name.localeCompare(b.name);
    });
    const offlineCount = state.friends.length - online.length;

    const describe = (f: Friend) => {
        const a = f.activity;
        if (!a) return t('friends.online');
        const v = a.version ? ` · ${a.version}` : '';
        if (a.kind === 'server') return (a.server ? t('friends.on_server', { server: a.server }) : t('friends.on_private_server')) + v;
        if (a.kind === 'single') return t('friends.singleplayer') + v;
        return t('friends.in_menu') + v;
    };

    return (
        <section className="mb-8" aria-label={t('friends.title')}>
            <div className="mb-3 flex items-center gap-2">
                <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    {t('friends.title')} <span className="ml-1 normal-case tracking-normal">{t('friends.online_count', { count: online.length })}</span>
                </h2>
                {state.incoming > 0 && (
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">{t('friends.requests', { count: state.incoming })}</span>
                )}
                <button type="button" onClick={() => load(true)} className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={t('common.refresh', 'Refresh')}>
                    <RefreshCw className="h-3.5 w-3.5" />
                </button>
            </div>
            {state.error ? (
                <p className="text-sm text-muted-foreground">{t('friends.unavailable')}</p>
            ) : state.friends.length === 0 ? (
                <div className="flex items-center gap-3 rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
                    <Users className="h-4 w-4 shrink-0" />{t('friends.empty')}
                </div>
            ) : online.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('friends.nobody_online', { count: offlineCount })}</p>
            ) : (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {online.map((f) => {
                        const address = f.activity?.kind === 'server' ? f.activity.address : undefined;
                        const inst = address ? pickInstanceFor(instances, f.activity?.version) : null;
                        return (
                            <div key={f.uuid} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
                                <Avatar uuid={f.uuid} name={f.name} online />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium text-foreground">{f.name}</p>
                                    <p className="truncate text-xs text-muted-foreground">{describe(f)}</p>
                                </div>
                                {address && (
                                    <Button
                                        size="sm"
                                        variant={inst ? 'default' : 'outline'}
                                        className="h-8 shrink-0 gap-1.5"
                                        disabled={!inst}
                                        title={inst ? t('friends.join_with', { instance: inst.name }) : t('friends.no_instance', { version: f.activity?.version || '?' })}
                                        onClick={() => inst && onJoin(inst.name, address)}
                                    >
                                        <LogIn className="h-3.5 w-3.5" />{t('friends.join')}
                                    </Button>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
            {online.length > 0 && offlineCount > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">{t('friends.offline_count', { count: offlineCount })}</p>
            )}
        </section>
    );
}
