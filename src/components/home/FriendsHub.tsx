import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Ban, BellOff, Bell, Check, ImagePlus, Loader2, LogIn, MessageSquare, MoreHorizontal, Search, Send,
    UserMinus, UserPlus, User, X, ArrowLeft, Server
} from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/dialog';
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger
} from '../ui/dropdown-menu';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import ConfirmationModal from '../ConfirmationModal';
import { useNotification } from '../../context/NotificationContext';

/* "Alle Freunde": komplette Liste, Anfragen, Blockierte, Profil und Chat mit Bildern.
   Bilder: Vorschau vor dem Senden nur als lokale blob:-URL der gewaehlten Datei; alles,
   was im Chat steht, kommt ausschliesslich als vom Server neu kodiertes WebP (data:-URL
   aus dem Hauptprozess). */

// private: auf einem Server, den der Freund nicht teilt (IP-Server oder Teilen aus).
// icon: 64x64-Servericon von der Lux-API (nur bekannte grosse oder geteilte Server).
export type FriendActivity = {
    kind: 'menu' | 'single' | 'server';
    version?: string | null;
    server?: string | null;
    address?: string;
    private?: boolean;
    icon?: string;
} | null;

export type Friend = {
    uuid: string;
    name: string;
    online: boolean;
    activity: FriendActivity;
    unread?: number;
    muted?: boolean;
    lastMessageAt?: number;
    since?: number;
};

export type Person = { uuid: string; name: string; at?: number };

export type FriendsData = {
    friends: Friend[];
    incomingList: Person[];
    outgoing: Person[];
    blocked: Person[];
    limit: number;
    maxImages: number;
    settings?: { shareServer: boolean };
};

type ChatImage = { id: string; w: number; h: number; tw: number; th: number };
type ChatMessage = {
    id: number;
    mine: boolean;
    kind: 'text' | 'invite';
    at: number;
    text?: string;
    caption?: string;
    images?: ChatImage[];
    server?: string | null;
    address?: string | null;
    active?: boolean;
};

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const CHAT_POLL_MS = 5000;

export function FriendAvatar({ uuid, name, online, size = 36 }: { uuid: string; name: string; online?: boolean; size?: number }) {
    const [failed, setFailed] = useState(false);
    const px = { width: size, height: size };
    return (
        <div className="relative shrink-0" style={px}>
            {failed ? (
                <div className="flex items-center justify-center rounded-md bg-muted text-sm font-semibold text-muted-foreground" style={px}>{name.slice(0, 1).toUpperCase()}</div>
            ) : (
                <img src={`https://mc-heads.net/avatar/${uuid}/${size}`} alt="" className="rounded-md [image-rendering:pixelated]" style={px} onError={() => setFailed(true)} />
            )}
            {online !== undefined && (
                <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${online ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} />
            )}
        </div>
    );
}

export function useDescribeActivity() {
    const { t } = useTranslation();
    return useCallback((f: Friend) => {
        if (!f.online) return t('friends.offline', 'Offline');
        const a = f.activity;
        if (!a) return t('friends.online');
        const v = a.version ? ` · ${a.version}` : '';
        if (a.kind === 'server') return (a.server ? t('friends.on_server', { server: a.server }) : t('friends.on_private_server')) + v;
        if (a.kind === 'single') return t('friends.singleplayer') + v;
        return t('friends.in_menu') + v;
    }, [t]);
}

/** Servericon (falls vorhanden) + "Auf Hypixel · 1.21.11" / "Auf einem privaten Server". */
export function FriendStatus({ friend, className = '' }: { friend: Friend; className?: string }) {
    const describe = useDescribeActivity();
    const icon = friend.online && friend.activity?.kind === 'server' && !friend.activity.private ? friend.activity.icon : undefined;
    const [failed, setFailed] = useState<string | null>(null);
    return (
        <p className={`flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground ${className}`}>
            {icon && failed !== icon && (
                <img src={icon} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-4 w-4 shrink-0 rounded-sm [image-rendering:pixelated]"
                    onError={() => setFailed(icon)} />
            )}
            <span className="truncate">{describe(friend)}</span>
        </p>
    );
}

/** Kontoeinstellung: Server fuer Lux-Freunde sichtbar (gilt auch in der Mod). */
function ShareServerToggle({ initial }: { initial?: boolean }) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    const [value, setValue] = useState(initial !== false);
    const [saving, setSaving] = useState(false);
    useEffect(() => { if (!saving) setValue(initial !== false); }, [initial]);
    const change = async (next: boolean) => {
        setValue(next);
        setSaving(true);
        try {
            const res = await window.electronAPI.setFriendSettings?.({ shareServer: next });
            if (!res?.success) {
                setValue(!next);
                addNotification(errorText(t, res), 'error');
            }
        } finally {
            setSaving(false);
        }
    };
    return (
        <label className="flex cursor-pointer items-start gap-3 border-t border-border px-4 py-3">
            <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-foreground">{t('friends.share_server', 'Meinen Server Lux-Freunden zeigen')}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {value
                        ? t('friends.share_server_on', 'Freunde sehen Server mit Domain (z. B. play.example.net). Server per IP bleiben privat.')
                        : t('friends.share_server_off', 'Freunde sehen nur große Server wie Hypixel, sonst "Auf einem privaten Server".')}
                </p>
            </div>
            <Switch checked={value} disabled={saving} onCheckedChange={change} aria-label={t('friends.share_server', 'Meinen Server Lux-Freunden zeigen')} />
        </label>
    );
}

function errorText(t: any, res: any) {
    if (res?.detail) return String(res.detail);
    if (res?.error === 'offline') return t('friends.err_offline', 'Keine Verbindung zum Lux-Server.');
    return t('friends.err_generic', 'Das hat nicht geklappt.');
}

// ------------------------------------------------------------------ Bilder

function ServerImage({ img, onOpen, square }: { img: ChatImage; onOpen: (img: ChatImage) => void; square?: boolean }) {
    const [url, setUrl] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let alive = true;
        window.electronAPI.getFriendImage?.(img.id, 'thumb').then((r) => {
            if (!alive) return;
            if (r?.success && typeof r.url === 'string' && r.url.startsWith('data:image/webp;base64,')) setUrl(r.url);
            else setFailed(true);
        }).catch(() => alive && setFailed(true));
        return () => { alive = false; };
    }, [img.id]);
    const ratio = img.tw && img.th ? img.tw / img.th : 1;
    return (
        <button
            type="button"
            onClick={() => url && onOpen(img)}
            className="relative overflow-hidden rounded-md bg-muted/60"
            style={{ aspectRatio: square ? '1' : String(Math.min(2, Math.max(0.5, ratio))) }}
        >
            {url ? (
                <img src={url} alt="" className="h-full w-full object-cover" draggable={false} />
            ) : (
                <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
                    {failed ? '!' : <Loader2 className="h-4 w-4 animate-spin" />}
                </div>
            )}
        </button>
    );
}

function Lightbox({ img, onClose }: { img: ChatImage | null; onClose: () => void }) {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        setUrl(null);
        if (!img) return;
        let alive = true;
        window.electronAPI.getFriendImage?.(img.id, 'full').then((r) => {
            if (alive && r?.success && typeof r.url === 'string' && r.url.startsWith('data:image/webp;base64,')) setUrl(r.url);
        });
        return () => { alive = false; };
    }, [img]);
    if (!img) return null;
    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/85 p-6" onClick={onClose}>
            <button type="button" className="absolute right-4 top-4 rounded p-2 text-white/80 hover:bg-white/10" onClick={onClose}><X className="h-5 w-5" /></button>
            {url ? <img src={url} alt="" className="max-h-full max-w-full rounded-md object-contain" onClick={(e) => e.stopPropagation()} /> : <Loader2 className="h-6 w-6 animate-spin text-white" />}
        </div>
    );
}

// ------------------------------------------------------------------ Chat

type Pending = { file: File; preview: string };

function FriendChat({ friend, maxImages, onBack, onProfile, onJoin, joinInstance }: {
    friend: Friend;
    maxImages: number;
    onBack: () => void;
    onProfile: () => void;
    onJoin?: (address: string) => void;
    joinInstance?: string | null;
}) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    const [messages, setMessages] = useState<ChatMessage[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [more, setMore] = useState(false);
    const [text, setText] = useState('');
    const [pending, setPending] = useState<Pending[]>([]);
    const [sending, setSending] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [lightbox, setLightbox] = useState<ChatImage | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const stickToBottom = useRef(true);

    const load = useCallback(async () => {
        const res = await window.electronAPI.getFriendMessages?.(friend.uuid);
        if (!res?.success) {
            setError(errorText(t, res));
            return;
        }
        setError(null);
        setMore(Boolean(res.more));
        setMessages((prev) => {
            const next = (res.messages || []) as ChatMessage[];
            if (!prev) return next;
            // aeltere, schon nachgeladene Nachrichten behalten
            const firstId = next.length ? next[0].id : Infinity;
            const older = prev.filter((m) => m.id < firstId);
            return [...older, ...next];
        });
    }, [friend.uuid, t]);

    useEffect(() => {
        setMessages(null);
        stickToBottom.current = true;
        load();
        const id = setInterval(() => { if (!document.hidden) load(); }, CHAT_POLL_MS);
        return () => clearInterval(id);
    }, [load]);

    useEffect(() => {
        const el = listRef.current;
        if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
    }, [messages]);

    const pendingRef = useRef<Pending[]>([]);
    pendingRef.current = pending;
    useEffect(() => () => pendingRef.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);

    const loadOlder = async () => {
        if (!messages?.length) return;
        const res = await window.electronAPI.getFriendMessages?.(friend.uuid, messages[0].id);
        if (res?.success) {
            stickToBottom.current = false;
            setMore(Boolean(res.more));
            setMessages((prev) => [...((res.messages || []) as ChatMessage[]), ...(prev || [])]);
        }
    };

    const addFiles = (files: FileList | File[]) => {
        const list = Array.from(files);
        const next = [...pending];
        for (const f of list) {
            if (next.length >= maxImages) {
                addNotification(t('friends.max_images', { count: maxImages, defaultValue: `Höchstens ${maxImages} Bilder pro Nachricht.` }), 'error');
                break;
            }
            if (!IMAGE_TYPES.includes(f.type)) {
                addNotification(t('friends.image_type', 'Nur PNG, JPEG oder WebP.'), 'error');
                continue;
            }
            if (f.size > MAX_IMAGE_BYTES) {
                addNotification(t('friends.image_size', 'Ein Bild ist größer als 10 MB.'), 'error');
                continue;
            }
            next.push({ file: f, preview: URL.createObjectURL(f) });
        }
        setPending(next);
    };

    const removePending = (i: number) => {
        setPending((p) => {
            URL.revokeObjectURL(p[i].preview);
            return p.filter((_, j) => j !== i);
        });
    };

    const send = async () => {
        const body = text.trim();
        if ((!body && !pending.length) || sending) return;
        setSending(true);
        try {
            const images = await Promise.all(pending.map(async (p) => new Uint8Array(await p.file.arrayBuffer())));
            const res = await window.electronAPI.sendFriendMessage?.(friend.uuid, body, images);
            if (!res?.success) {
                addNotification(errorText(t, res), 'error');
                return;
            }
            pending.forEach((p) => URL.revokeObjectURL(p.preview));
            setPending([]);
            setText('');
            stickToBottom.current = true;
            if (res.message) setMessages((prev) => [...(prev || []), res.message as ChatMessage]);
        } finally {
            setSending(false);
        }
    };

    const formatTime = (at: number) => {
        const d = new Date(at);
        const today = new Date();
        return d.toDateString() === today.toDateString()
            ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : d.toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    };

    return (
        <div
            className={`flex h-full min-h-0 flex-col ${dragOver ? 'ring-2 ring-primary ring-inset' : ''}`}
            onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDragOver(true); } }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); }}
        >
            <div className="flex items-center gap-3 border-b border-border py-3 pl-4 pr-12">
                <button type="button" onClick={onBack} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground md:hidden"><ArrowLeft className="h-4 w-4" /></button>
                <FriendAvatar uuid={friend.uuid} name={friend.name} online={friend.online} />
                <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{friend.name}</p>
                    <FriendStatus friend={friend} />
                </div>
                {friend.activity?.kind === 'server' && friend.activity.address && onJoin && (
                    <Button size="sm" variant={joinInstance ? 'default' : 'outline'} disabled={!joinInstance} className="h-8 gap-1.5"
                        title={joinInstance ? t('friends.join_with', { instance: joinInstance }) : t('friends.no_instance', { version: friend.activity.version || '?' })}
                        onClick={() => onJoin(friend.activity!.address!)}>
                        <LogIn className="h-3.5 w-3.5" />{t('friends.join')}
                    </Button>
                )}
                <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={onProfile}><User className="h-3.5 w-3.5" />{t('friends.profile', 'Profil')}</Button>
            </div>

            <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3"
                onScroll={(e) => {
                    const el = e.currentTarget;
                    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                }}>
                {more && (
                    <div className="text-center">
                        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={loadOlder}>{t('friends.older', 'Ältere Nachrichten laden')}</button>
                    </div>
                )}
                {messages === null && !error && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
                {error && <p className="py-8 text-center text-sm text-muted-foreground">{error}</p>}
                {messages?.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t('friends.chat_empty', 'Noch keine Nachrichten. Schreib {{name}} etwas!', { name: friend.name })}</p>}
                {messages?.map((m) => (
                    <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[75%] rounded-lg px-3 py-2 text-sm ${m.mine ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'}`}>
                            {m.kind === 'invite' ? (
                                <div className="flex items-center gap-2">
                                    <Server className="h-4 w-4 shrink-0" />
                                    <span>{t('friends.invite', 'Einladung auf {{server}}', { server: m.server || m.address || '?' })}</span>
                                    {!m.active && <span className="text-xs opacity-70">({t('friends.invite_expired', 'abgelaufen')})</span>}
                                </div>
                            ) : (
                                <>
                                    {m.images && m.images.length > 0 && (
                                        <div className={`mb-1 grid gap-1 ${m.images.length === 1 ? 'w-64 grid-cols-1' : 'w-72 grid-cols-2'}`}>
                                            {m.images.map((img) => <ServerImage key={img.id} img={img} onOpen={setLightbox} square={m.images!.length > 1} />)}
                                        </div>
                                    )}
                                    {(m.images?.length ? m.caption : m.text) ? (
                                        <p className="whitespace-pre-wrap break-words">{m.images?.length ? m.caption : m.text}</p>
                                    ) : null}
                                </>
                            )}
                            <p className={`mt-0.5 text-[10px] ${m.mine ? 'text-primary-foreground/70' : 'text-muted-foreground'}`}>{formatTime(m.at)}</p>
                        </div>
                    </div>
                ))}
            </div>

            {pending.length > 0 && (
                <div className="flex gap-2 border-t border-border px-4 pt-3">
                    {pending.map((p, i) => (
                        <div key={p.preview} className="relative h-16 w-16 overflow-hidden rounded-md bg-muted">
                            <img src={p.preview} alt="" className="h-full w-full object-cover" />
                            <button type="button" className="absolute right-0.5 top-0.5 rounded bg-black/60 p-0.5 text-white" onClick={() => removePending(i)}><X className="h-3 w-3" /></button>
                        </div>
                    ))}
                </div>
            )}
            <div className="flex items-end gap-2 px-4 py-3">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden"
                    onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
                <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0" disabled={pending.length >= maxImages}
                    title={t('friends.add_images', { count: maxImages, defaultValue: `Bilder anhängen (max. ${maxImages})` })}
                    onClick={() => fileRef.current?.click()}>
                    <ImagePlus className="h-4 w-4" />
                </Button>
                <textarea
                    value={text}
                    maxLength={500}
                    rows={1}
                    placeholder={t('friends.write', 'Nachricht an {{name}}', { name: friend.name })}
                    className="max-h-32 min-h-9 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                    onChange={(e) => setText(e.target.value)}
                    onPaste={(e) => {
                        const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
                        if (files.length) { e.preventDefault(); addFiles(files); }
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                />
                <Button size="icon" className="h-9 w-9 shrink-0" disabled={sending || (!text.trim() && !pending.length)} onClick={send}>
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </Button>
            </div>
            <Lightbox img={lightbox} onClose={() => setLightbox(null)} />
        </div>
    );
}

// ------------------------------------------------------------------ Profil

function FriendProfile({ friend, onChat, onBack, onAction }: {
    friend: Friend;
    onChat: () => void;
    onBack: () => void;
    onAction: (a: 'remove' | 'block' | 'mute') => void;
}) {
    const { t } = useTranslation();
    const describe = useDescribeActivity();
    const [profile, setProfile] = useState<any>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        setProfile(null);
        window.electronAPI.getFriendProfile?.(friend.uuid).then((r) => {
            if (!alive) return;
            if (r?.success) setProfile({ ...r.profile, loadedAt: Date.now() });
            else setError(errorText(t, r));
        });
        return () => { alive = false; };
    }, [friend.uuid, t]);
    const date = (ms: number) => (ms ? new Date(ms).toLocaleDateString() : '—');
    const ago = (ms: number) => {
        if (!ms) return '—';
        const m = Math.round(((profile?.loadedAt || ms) - ms) / 60000);
        if (m < 2) return t('friends.just_now', 'gerade eben');
        if (m < 60) return t('friends.minutes_ago', { count: m, defaultValue: `vor ${m} Min.` });
        const h = Math.round(m / 60);
        if (h < 48) return t('friends.hours_ago', { count: h, defaultValue: `vor ${h} Std.` });
        return date(ms);
    };
    const rows: [string, string][] = profile ? [
        [t('friends.status', 'Status'), describe({ ...friend, online: profile.online, activity: profile.activity })],
        [t('friends.last_seen', 'Zuletzt gesehen'), profile.online ? t('friends.online') : ago(profile.lastSeen)],
        [t('friends.friends_since', 'Befreundet seit'), date(profile.friendsSince)],
        [t('friends.lux_since', 'Nutzt Lux seit'), date(profile.luxSince)],
        [t('friends.friend_count', 'Freunde'), String(profile.friendCount)],
        [t('friends.mutual', 'Gemeinsame Freunde'), String(profile.mutualFriends)],
        [t('friends.message_count', 'Nachrichten'), String(profile.messages)],
    ] : [];
    return (
        <div className="flex h-full min-h-0 flex-col overflow-y-auto">
            <div className="flex items-center gap-2 border-b border-border py-3 pl-4 pr-12">
                <button type="button" onClick={onBack} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><ArrowLeft className="h-4 w-4" /></button>
                <p className="text-sm font-semibold">{t('friends.profile', 'Profil')}</p>
            </div>
            <div className="flex flex-col items-center gap-3 px-6 py-6">
                <img src={`https://mc-heads.net/body/${friend.uuid}/120`} alt="" className="h-40 [image-rendering:pixelated]" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                <div className="text-center">
                    <p className="text-lg font-semibold">{friend.name}</p>
                    <FriendStatus friend={friend} className="justify-center" />
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                    <Button size="sm" className="gap-1.5" onClick={onChat}><MessageSquare className="h-3.5 w-3.5" />{t('friends.chat', 'Chat')}</Button>
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => onAction('mute')}>
                        {friend.muted ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                        {friend.muted ? t('friends.unmute', 'Laut schalten') : t('friends.mute', 'Stummschalten')}
                    </Button>
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => onAction('remove')}><UserMinus className="h-3.5 w-3.5" />{t('friends.remove', 'Entfernen')}</Button>
                    <Button size="sm" variant="outline" className="gap-1.5 text-destructive" onClick={() => onAction('block')}><Ban className="h-3.5 w-3.5" />{t('friends.block', 'Blockieren')}</Button>
                </div>
            </div>
            {error && <p className="px-6 text-center text-sm text-muted-foreground">{error}</p>}
            {!profile && !error && <div className="flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
            {profile && (
                <dl className="mx-6 mb-6 divide-y divide-border rounded-lg border border-border">
                    {rows.map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-4 px-4 py-2 text-sm">
                            <dt className="text-muted-foreground">{k}</dt>
                            <dd className="text-right font-medium">{v}</dd>
                        </div>
                    ))}
                </dl>
            )}
        </div>
    );
}

// ------------------------------------------------------------------ Dialog

type View = { kind: 'none' } | { kind: 'chat'; uuid: string } | { kind: 'profile'; uuid: string };
type Tab = 'friends' | 'requests' | 'blocked';

export default function FriendsHub({ open, onOpenChange, data, reload, initial, instances, pickInstance, onJoin }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    data: FriendsData;
    reload: () => Promise<void> | void;
    initial?: { tab?: Tab; chat?: string; profile?: string } | null;
    instances: any[];
    pickInstance: (instances: any[], version?: string | null) => any;
    onJoin: (instanceName: string, address: string) => void;
}) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    const [tab, setTab] = useState<Tab>('friends');
    const [view, setView] = useState<View>({ kind: 'none' });
    const [query, setQuery] = useState('');
    const [addName, setAddName] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState<{ action: 'remove' | 'block'; friend: Person } | null>(null);

    useEffect(() => {
        if (!open) return;
        setTab(initial?.tab || 'friends');
        if (initial?.chat) setView({ kind: 'chat', uuid: initial.chat });
        else if (initial?.profile) setView({ kind: 'profile', uuid: initial.profile });
        else setView({ kind: 'none' });
        setQuery('');
    }, [open, initial]);

    const sorted = useMemo(() => {
        const q = query.trim().toLowerCase();
        return [...data.friends]
            .filter((f) => !q || f.name.toLowerCase().includes(q))
            .sort((a, b) => (Number(b.online) - Number(a.online)) || ((b.unread || 0) - (a.unread || 0))
                || ((b.lastMessageAt || 0) - (a.lastMessageAt || 0)) || a.name.localeCompare(b.name));
    }, [data.friends, query]);

    const selected = view.kind !== 'none' ? data.friends.find((f) => f.uuid === view.uuid) || null : null;

    const run = async (fn: () => Promise<any> | undefined, ok?: string) => {
        setBusy(true);
        try {
            const res = await fn();
            if (!res?.success) {
                addNotification(errorText(t, res), 'error');
                return false;
            }
            if (ok) addNotification(ok, 'success');
            await reload();
            return true;
        } finally {
            setBusy(false);
        }
    };

    const doAction = async (action: 'accept' | 'decline' | 'cancel' | 'remove' | 'block' | 'unblock', p: Person) => {
        const msgs: Record<string, string> = {
            accept: t('friends.accepted', '{{name}} ist jetzt dein Freund.', { name: p.name }),
            remove: t('friends.removed', '{{name}} wurde entfernt.', { name: p.name }),
            block: t('friends.blocked_ok', '{{name}} wurde blockiert.', { name: p.name }),
        };
        const ok = await run(() => window.electronAPI.friendAction?.(action, p.uuid), msgs[action]);
        if (ok && (action === 'remove' || action === 'block') && view.kind !== 'none' && view.uuid === p.uuid) setView({ kind: 'none' });
    };

    const friendMenu = (f: Friend) => (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button type="button" className="rounded p-1 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100" onClick={(e) => e.stopPropagation()}>
                    <MoreHorizontal className="h-4 w-4" />
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="z-[160]" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <DropdownMenuItem onClick={() => setView({ kind: 'chat', uuid: f.uuid })}><MessageSquare className="mr-2 h-4 w-4" />{t('friends.chat', 'Chat')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setView({ kind: 'profile', uuid: f.uuid })}><User className="mr-2 h-4 w-4" />{t('friends.view_profile', 'Profil ansehen')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => run(() => window.electronAPI.friendMute?.(f.uuid, !f.muted))}>
                    {f.muted ? <Bell className="mr-2 h-4 w-4" /> : <BellOff className="mr-2 h-4 w-4" />}
                    {f.muted ? t('friends.unmute', 'Laut schalten') : t('friends.mute', 'Stummschalten')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setConfirm({ action: 'remove', friend: f })}><UserMinus className="mr-2 h-4 w-4" />{t('friends.remove', 'Entfernen')}</DropdownMenuItem>
                <DropdownMenuItem className="text-destructive" onClick={() => setConfirm({ action: 'block', friend: f })}><Ban className="mr-2 h-4 w-4" />{t('friends.block', 'Blockieren')}</DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );

    const sendRequest = async () => {
        const name = addName.trim();
        if (!name) return;
        setBusy(true);
        try {
            const res = await window.electronAPI.friendRequest?.(name);
            if (!res?.success) {
                addNotification(errorText(t, res), 'error');
                return;
            }
            addNotification(res.friends
                ? t('friends.accepted', '{{name}} ist jetzt dein Freund.', { name: res.name || name })
                : t('friends.request_sent', 'Anfrage an {{name}} gesendet.', { name: res.name || name }), 'success');
            setAddName('');
            await reload();
        } finally {
            setBusy(false);
        }
    };

    const requestCount = data.incomingList.length;
    const joinInst = selected?.activity?.kind === 'server' ? pickInstance(instances, selected.activity.version) : null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex h-[80vh] max-h-[760px] w-[95vw] max-w-5xl flex-col gap-0 overflow-hidden p-0">
                <DialogTitle className="sr-only">{t('friends.title')}</DialogTitle>
                <DialogDescription className="sr-only">{t('friends.all', 'Alle Freunde')}</DialogDescription>
                <div className="flex min-h-0 flex-1">
                    {/* Liste */}
                    <div className={`flex min-h-0 w-full flex-col border-r border-border md:w-80 md:shrink-0 ${view.kind !== 'none' ? 'hidden md:flex' : 'flex'}`}>
                        <div className="border-b border-border px-4 pb-3 pt-4">
                            <div className="mb-3 flex items-baseline gap-2 pr-8">
                                <h2 className="text-base font-semibold">{t('friends.title')}</h2>
                                <span className="text-xs text-muted-foreground">{data.friends.length}{data.limit ? ` / ${data.limit}` : ''}</span>
                            </div>
                            <div className="flex gap-1 text-xs">
                                {(['friends', 'requests', 'blocked'] as Tab[]).map((k) => (
                                    <button key={k} type="button" onClick={() => setTab(k)}
                                        className={`rounded-md px-2.5 py-1 ${tab === k ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
                                        {k === 'friends' ? t('friends.tab_friends', 'Freunde') : k === 'requests' ? t('friends.tab_requests', 'Anfragen') : t('friends.tab_blocked', 'Blockiert')}
                                        {k === 'requests' && requestCount > 0 && <span className="ml-1 rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{requestCount}</span>}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {tab === 'friends' && (
                            <>
                                <div className="px-3 py-2">
                                    <div className="relative">
                                        <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                                        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('friends.search', 'Freunde suchen')}
                                            className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm outline-none focus:ring-1 focus:ring-ring" />
                                    </div>
                                </div>
                                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                                    {sorted.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">{query ? t('friends.no_match', 'Niemand gefunden.') : t('friends.empty_short', 'Noch keine Freunde.')}</p>}
                                    {sorted.map((f) => (
                                        <div key={f.uuid} role="button" tabIndex={0}
                                            onClick={() => setView({ kind: 'chat', uuid: f.uuid })}
                                            onKeyDown={(e) => { if (e.key === 'Enter') setView({ kind: 'chat', uuid: f.uuid }); }}
                                            className={`group flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/60 ${selected?.uuid === f.uuid ? 'bg-muted' : ''}`}>
                                            <FriendAvatar uuid={f.uuid} name={f.name} online={f.online} size={32} />
                                            <div className="min-w-0 flex-1">
                                                <p className="flex items-center gap-1 truncate text-sm font-medium">{f.name}{f.muted && <BellOff className="h-3 w-3 text-muted-foreground" />}</p>
                                                <FriendStatus friend={f} />
                                            </div>
                                            {(f.unread || 0) > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">{f.unread}</span>}
                                            {friendMenu(f)}
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}

                        {tab === 'requests' && (
                            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
                                <div className="mb-4 flex gap-2">
                                    <input value={addName} onChange={(e) => setAddName(e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 16))}
                                        onKeyDown={(e) => { if (e.key === 'Enter') sendRequest(); }}
                                        placeholder={t('friends.add_placeholder', 'Minecraft-Name')}
                                        className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm outline-none focus:ring-1 focus:ring-ring" />
                                    <Button size="sm" className="h-8 gap-1.5" disabled={busy || !addName.trim() || (data.limit > 0 && data.friends.length >= data.limit)} onClick={sendRequest}>
                                        <UserPlus className="h-3.5 w-3.5" />{t('friends.add', 'Hinzufügen')}
                                    </Button>
                                </div>
                                {data.limit > 0 && data.friends.length >= data.limit && (
                                    <p className="mb-3 text-xs text-destructive">{t('friends.limit_reached', 'Du hast das Maximum von {{count}} Freunden erreicht.', { count: data.limit })}</p>
                                )}
                                <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t('friends.incoming', 'Eingegangen')}</p>
                                {data.incomingList.length === 0 && <p className="mb-3 text-sm text-muted-foreground">{t('friends.none', 'Keine.')}</p>}
                                {data.incomingList.map((p) => (
                                    <div key={p.uuid} className="flex items-center gap-2 py-1.5">
                                        <FriendAvatar uuid={p.uuid} name={p.name} size={28} />
                                        <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                                        <Button size="icon" variant="ghost" className="h-7 w-7 text-emerald-500" disabled={busy} title={t('friends.accept', 'Annehmen')} onClick={() => doAction('accept', p)}><Check className="h-4 w-4" /></Button>
                                        <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} title={t('friends.decline', 'Ablehnen')} onClick={() => doAction('decline', p)}><X className="h-4 w-4" /></Button>
                                    </div>
                                ))}
                                <p className="mb-1 mt-4 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t('friends.outgoing', 'Gesendet')}</p>
                                {data.outgoing.length === 0 && <p className="text-sm text-muted-foreground">{t('friends.none', 'Keine.')}</p>}
                                {data.outgoing.map((p) => (
                                    <div key={p.uuid} className="flex items-center gap-2 py-1.5">
                                        <FriendAvatar uuid={p.uuid} name={p.name} size={28} />
                                        <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                                        <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => doAction('cancel', p)}>{t('friends.cancel', 'Zurückziehen')}</Button>
                                    </div>
                                ))}
                            </div>
                        )}

                        {tab === 'blocked' && (
                            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
                                {data.blocked.length === 0 && <p className="text-sm text-muted-foreground">{t('friends.none_blocked', 'Du hast niemanden blockiert.')}</p>}
                                {data.blocked.map((p) => (
                                    <div key={p.uuid} className="flex items-center gap-2 py-1.5">
                                        <FriendAvatar uuid={p.uuid} name={p.name} size={28} />
                                        <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                                        <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => doAction('unblock', p)}>{t('friends.unblock', 'Entsperren')}</Button>
                                    </div>
                                ))}
                            </div>
                        )}
                        <ShareServerToggle initial={data.settings?.shareServer} />
                    </div>

                    {/* Chat / Profil */}
                    <div className={`min-h-0 min-w-0 flex-1 ${view.kind === 'none' ? 'hidden md:block' : 'block'}`}>
                        {!selected && (
                            <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center text-sm text-muted-foreground">
                                <MessageSquare className="h-8 w-8 opacity-50" />
                                <p>{t('friends.pick', 'Wähle einen Freund, um zu chatten oder sein Profil zu sehen.')}</p>
                                <p className="text-xs">{t('friends.images_hint', { count: data.maxImages || 4, defaultValue: `Du kannst bis zu ${data.maxImages || 4} Bilder pro Nachricht schicken (PNG, JPEG, WebP).` })}</p>
                            </div>
                        )}
                        {selected && view.kind === 'chat' && (
                            <FriendChat
                                key={selected.uuid}
                                friend={selected}
                                maxImages={data.maxImages || 4}
                                onBack={() => setView({ kind: 'none' })}
                                onProfile={() => setView({ kind: 'profile', uuid: selected.uuid })}
                                joinInstance={joinInst?.name || null}
                                onJoin={(address) => joinInst && onJoin(joinInst.name, address)}
                            />
                        )}
                        {selected && view.kind === 'profile' && (
                            <FriendProfile
                                key={selected.uuid}
                                friend={selected}
                                onBack={() => setView({ kind: 'chat', uuid: selected.uuid })}
                                onChat={() => setView({ kind: 'chat', uuid: selected.uuid })}
                                onAction={(a) => {
                                    if (a === 'mute') run(() => window.electronAPI.friendMute?.(selected.uuid, !selected.muted));
                                    else setConfirm({ action: a, friend: selected });
                                }}
                            />
                        )}
                    </div>
                </div>
                {confirm && (
                    <ConfirmationModal
                        title={confirm.action === 'remove' ? t('friends.remove_title', '{{name}} entfernen?', { name: confirm.friend.name }) : t('friends.block_title', '{{name}} blockieren?', { name: confirm.friend.name })}
                        message={confirm.action === 'remove'
                            ? t('friends.remove_text', 'Ihr seid danach keine Freunde mehr. Der Chat bleibt gespeichert, ihr könnt euch aber nicht mehr schreiben.')
                            : t('friends.block_text', 'Die Freundschaft endet, offene Anfragen verschwinden und {{name}} kann dir keine Anfragen oder Nachrichten mehr schicken.', { name: confirm.friend.name })}
                        confirmText={confirm.action === 'remove' ? t('friends.remove', 'Entfernen') : t('friends.block', 'Blockieren')}
                        cancelText={t('common.cancel', 'Abbrechen')}
                        isDangerous
                        onCancel={() => setConfirm(null)}
                        onConfirm={() => { const c = confirm; setConfirm(null); doAction(c.action, c.friend); }}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}
