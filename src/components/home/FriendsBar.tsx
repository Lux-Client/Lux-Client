import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Users, LogIn, RefreshCw, ChevronRight, UserPlus } from 'lucide-react';
import { Button } from '../ui/button';
import FriendsHub, { FriendAvatar, FriendsData, FriendStatus, friendStatus } from './FriendsHub';

// Freundesleiste: dieselben Freunde wie in der Lux-Mod. Zeigt, wer gerade was spielt,
// und startet auf Wunsch die passende eigene Instanz direkt auf dem Server des Freundes.
// Auf der Startseite stehen hoechstens MAX_SHOWN Freunde; der Rest (und Verwalten, Profil,
// Chat mit Bildern) steckt hinter "Alle Freunde".

type Friend = FriendsData['friends'][number];

const POLL_MS = 30 * 1000;
const MAX_SHOWN = 6;

// Passende Instanz fuer die Version des Freundes: gleiche MC-Version, zuletzt gespielt zuerst.
export function pickInstanceFor(instances: any[], version?: string | null) {
    if (!version) return null;
    return [...instances]
        .filter((i) => String(i.version) === String(version))
        .sort((a, b) => Number(b.lastPlayed || 0) - Number(a.lastPlayed || 0))[0] || null;
}

const EMPTY: FriendsData = { friends: [], incomingList: [], outgoing: [], blocked: [], limit: 0, maxImages: 4 };

export default function FriendsBar({ instances, isGuest, onJoin, me }: {
    instances: any[];
    isGuest?: boolean;
    me?: { uuid?: string; name?: string } | null;
    onJoin: (instanceName: string, address: string) => void;
}) {
    const { t } = useTranslation();
    const [state, setState] = useState<{ loading: boolean; error?: string; data: FriendsData }>({ loading: true, data: EMPTY });
    const [hub, setHub] = useState<{ open: boolean; initial: { tab?: 'friends' | 'requests' | 'blocked'; chat?: string } | null }>({ open: false, initial: null });

    const load = useCallback(async (force = false) => {
        if (!window.electronAPI.getFriends) return;
        const res = await window.electronAPI.getFriends({ force }).catch(() => null);
        if (!res?.success) {
            setState((s) => ({ ...s, loading: false, error: res?.error || 'offline' }));
            return;
        }
        setState({
            loading: false,
            data: {
                friends: res.banned ? [] : res.friends || [],
                incomingList: res.incomingList || [],
                outgoing: res.outgoing || [],
                blocked: res.blocked || [],
                limit: Number(res.limit || 0),
                maxImages: Number(res.maxImages || 4),
                maxRequests: Number(res.maxRequests || 0),
                settings: res.settings,
            },
        });
    }, []);

    useEffect(() => {
        if (isGuest) return;
        load();
        const id = setInterval(() => { if (!document.hidden) load(); }, hub.open ? 8000 : POLL_MS);
        return () => clearInterval(id);
    }, [isGuest, load, hub.open]);

    if (isGuest || state.loading) return null;
    if (state.error === 'not_logged_in' || state.error === 'no_token') return null;

    const { friends } = state.data;
    const incoming = state.data.incomingList.length;
    const online = friends.filter((f) => f.online).sort((a, b) => {
        const rank = (f: Friend) => (f.activity?.kind === 'server' ? (f.activity.address ? 0 : 1) : f.activity?.kind === 'single' ? 2 : f.activity?.kind === 'launcher' ? 4 : 3);
        return rank(a) - rank(b) || a.name.localeCompare(b.name);
    });
    const shown = online.slice(0, MAX_SHOWN);
    const offlineCount = friends.length - online.length;
    const unreadTotal = friends.reduce((n, f) => n + (f.unread || 0), 0);
    const openHub = (initial: { tab?: 'friends' | 'requests' | 'blocked'; chat?: string } | null = null) => setHub({ open: true, initial });

    return (
        <section className="mb-8" aria-label={t('friends.title')}>
            <div className="mb-3 flex items-center gap-2">
                <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    {t('friends.title')} <span className="ml-1 normal-case tracking-normal">{t('friends.online_count', { count: online.length })}</span>
                </h2>
                {incoming > 0 && (
                    <button type="button" onClick={() => openHub({ tab: 'requests' })} className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/25">
                        {t('friends.requests', { count: incoming })}
                    </button>
                )}
                {unreadTotal > 0 && (
                    <button type="button" onClick={() => openHub()} className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground">
                        {t('friends.unread', { count: unreadTotal, defaultValue: `${unreadTotal} ungelesen` })}
                    </button>
                )}
                <div className="ml-auto flex items-center gap-1">
                    {!state.error && (
                        <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => openHub()}>
                            {t('friends.show_all', { count: friends.length, defaultValue: `Alle Freunde (${friends.length})` })}
                            <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                    )}
                    <button type="button" onClick={() => load(true)} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={t('common.refresh', 'Refresh')}>
                        <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                </div>
            </div>
            {state.error ? (
                <p className="text-sm text-muted-foreground">{t('friends.unavailable')}</p>
            ) : friends.length === 0 ? (
                <div className="flex items-center gap-3 rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
                    <Users className="h-4 w-4 shrink-0" /><span className="flex-1">{t('friends.empty')}</span>
                    <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => openHub({ tab: 'requests' })}>
                        <UserPlus className="h-3.5 w-3.5" />{t('friends.add', 'Hinzufügen')}
                    </Button>
                </div>
            ) : online.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('friends.nobody_online', { count: offlineCount })}</p>
            ) : (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {shown.map((f) => {
                        const address = f.activity?.kind === 'server' ? f.activity.address : undefined;
                        const inst = address ? pickInstanceFor(instances, f.activity?.version) : null;
                        return (
                            <div key={f.uuid} role="button" tabIndex={0}
                                onClick={() => openHub({ chat: f.uuid })}
                                onKeyDown={(e) => { if (e.key === 'Enter') openHub({ chat: f.uuid }); }}
                                className="flex cursor-pointer items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md">
                                <FriendAvatar uuid={f.uuid} name={f.name} status={friendStatus(f)} />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium text-foreground">{f.name}</p>
                                    <FriendStatus friend={f} />
                                </div>
                                {(f.unread || 0) > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">{f.unread}</span>}
                                {address && (
                                    <Button
                                        size="sm"
                                        variant={inst ? 'default' : 'outline'}
                                        className="h-8 shrink-0 gap-1.5"
                                        disabled={!inst}
                                        title={inst ? t('friends.join_with', { instance: inst.name }) : t('friends.no_instance', { version: f.activity?.version || '?' })}
                                        onClick={(e) => { e.stopPropagation(); if (inst) onJoin(inst.name, address); }}
                                    >
                                        <LogIn className="h-3.5 w-3.5" />{t('friends.join')}
                                    </Button>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
            {online.length > 0 && (online.length > shown.length || offlineCount > 0) && (
                <button type="button" onClick={() => openHub()} className="mt-2 text-xs text-muted-foreground hover:text-foreground">
                    {online.length > shown.length
                        ? t('friends.more_online', { count: online.length - shown.length, defaultValue: `+${online.length - shown.length} weitere online` }) + (offlineCount > 0 ? ` · ${t('friends.offline_count', { count: offlineCount })}` : '')
                        : t('friends.offline_count', { count: offlineCount })}
                </button>
            )}
            <FriendsHub
                open={hub.open}
                onOpenChange={(open) => { setHub((h) => ({ ...h, open })); if (!open) load(true); }}
                data={state.data}
                reload={() => load(true)}
                initial={hub.initial}
                instances={instances}
                pickInstance={pickInstanceFor}
                me={me}
                onJoin={(name, address) => { setHub((h) => ({ ...h, open: false })); onJoin(name, address); }}
            />
        </section>
    );
}
