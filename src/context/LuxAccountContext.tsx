import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

export type LuxAccountUser = {
    id: number;
    username: string;
    avatar: string | null;
};

export type LuxCloudSettings = {
    cloudSyncEnabled: boolean;
    autoSync: boolean;
    crossPlatformDefault: boolean;
    syncWorldsDefault: boolean;
    syncScreenshotsDefault: boolean;
};

export type LuxCloudQuota = {
    usedBytes: number;
    quotaBytes: number;
    instanceCount: number;
    maxInstances: number;
    instanceBytes?: number;
    codeFileBytes?: number;
};

export type LuxCloudDevice = {
    deviceUuid: string;
    name: string | null;
    platform: string;
    appVersion: string | null;
    lastSeenAt: string | null;
    createdAt: string | null;
    isCurrent: boolean;
};

type LuxAccountState = {
    supported: boolean;
    loading: boolean;
    signingIn: boolean;
    signInDeadline: number | null;
    loginTimeoutMs: number | null;
    deepLinkReady: boolean;
    sessionUnreadable: boolean;
    packaging: string | null;
    loggedIn: boolean;
    offline: boolean;
    user: LuxAccountUser | null;
    device: { uuid: string | null; name: string; platform: string } | null;
    settings: LuxCloudSettings | null;
    quota: LuxCloudQuota | null;
    devices: LuxCloudDevice[];
    error: { code: string; message: string } | null;
};

type LuxAccountApi = LuxAccountState & {
    signIn: () => Promise<boolean>;
    signOut: () => Promise<void>;
    cancelSignIn: () => Promise<void>;
    reload: () => Promise<void>;
    updateSetting: (key: keyof LuxCloudSettings, value: boolean) => Promise<boolean>;
    revokeDevice: (deviceUuid: string) => Promise<boolean>;
    clearError: () => void;
};

const INITIAL: LuxAccountState = {
    supported: true,
    loading: true,
    signingIn: false,
    signInDeadline: null,
    loginTimeoutMs: null,
    deepLinkReady: true,
    sessionUnreadable: false,
    packaging: null,
    loggedIn: false,
    offline: false,
    user: null,
    device: null,
    settings: null,
    quota: null,
    devices: [],
    error: null
};

const LuxAccountContext = createContext<LuxAccountApi | null>(null);

export const useLuxAccount = () => useContext(LuxAccountContext);

const OFFLINE_CODES = new Set(['offline', 'server_unreachable']);

// Failures where the server simply did not answer properly (e.g. while it is being
// redeployed). The session is fine, so the profile is kept and loaded again later.
const TRANSIENT_CODES = new Set(['offline', 'server_unreachable', 'timeout', 'server_error', 'rate_limited']);

const RETRY_DELAYS_MS = [3000, 6000, 12000, 30000, 60000];
const FOCUS_RELOAD_MIN_GAP_MS = 15000;

function bridge(): any {
    return (typeof window !== 'undefined' ? (window as any).electronAPI : null) || null;
}

export const LuxAccountProvider = ({ children }: { children: React.ReactNode }) => {
    const [state, setState] = useState<LuxAccountState>(INITIAL);
    const mounted = useRef(true);
    const stateRef = useRef(state);
    const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const retryAttempt = useRef(0);
    const lastReloadAt = useRef(0);
    const reloadRef = useRef<() => Promise<void>>(async () => {});

    useEffect(() => { stateRef.current = state; }, [state]);

    const patch = useCallback((next: Partial<LuxAccountState>) => {
        if (!mounted.current) return;
        setState((prev) => ({ ...prev, ...next }));
    }, []);

    const reload = useCallback(async () => {
        const api = bridge();
        if (!api || typeof api.luxCloudGetAccount !== 'function') {
            patch({ supported: false, loading: false });
            return;
        }

        if (retryTimer.current) {
            clearTimeout(retryTimer.current);
            retryTimer.current = null;
        }
        lastReloadAt.current = Date.now();
        patch({ loading: true });

        const accountResult = await api.luxCloudGetAccount();
        if (!accountResult || !accountResult.success) {
            patch({ loading: false, error: { code: accountResult?.error || 'unknown_error', message: accountResult?.message || 'Could not read the Lux account.' } });
            return;
        }

        const account = accountResult.account;
        if (!account.loggedIn) {
            patch({
                loading: false,
                loggedIn: false,
                offline: false,
                user: null,
                device: account.device,
                settings: null,
                quota: null,
                devices: [],
                loginTimeoutMs: account.loginTimeoutMs || null,
                deepLinkReady: account.deepLinkReady !== false,
                sessionUnreadable: account.sessionUnreadable === true,
                packaging: account.packaging || null
            });
            return;
        }

        const [meResult, devicesResult] = await Promise.all([
            api.luxCloudGetMe(),
            api.luxCloudListDevices()
        ]);

        const failure = [meResult, devicesResult].find((r) => !r || !r.success);
        const failureCode = failure ? (failure?.error || 'unknown_error') : null;
        const transient = Boolean(failureCode && TRANSIENT_CODES.has(failureCode));
        const offline = Boolean(failureCode && (OFFLINE_CODES.has(failureCode) || transient));
        const meOk = Boolean(meResult && meResult.success);
        const devicesOk = Boolean(devicesResult && devicesResult.success);

        // The main process may have signed out in the meantime (revoked device); a fresh
        // account-changed event reloads then, so do not show stale data as signed in.
        const signedOutMeanwhile = failureCode === 'unauthorized' || failureCode === 'device_revoked';
        if (signedOutMeanwhile) {
            const again = await api.luxCloudGetAccount();
            if (again && again.success && !again.account.loggedIn) {
                await reloadRef.current();
                return;
            }
        }

        // Keep what we already know when the server just did not answer, instead of
        // wiping the profile until the launcher is restarted.
        const prev = stateRef.current;
        const keepPrevious = prev.loggedIn && prev.user && account.user && prev.user.id === account.user.id;

        patch({
            loading: false,
            loggedIn: true,
            offline,
            loginTimeoutMs: account.loginTimeoutMs || null,
            deepLinkReady: account.deepLinkReady !== false,
            sessionUnreadable: false,
            packaging: account.packaging || null,
            user: (meOk && meResult.me.user) || (keepPrevious ? prev.user : null) || account.user,
            device: account.device,
            settings: meOk ? meResult.me.settings : (keepPrevious ? prev.settings : null),
            quota: meOk ? meResult.me.quota : (keepPrevious ? prev.quota : null),
            devices: devicesOk ? devicesResult.devices : (keepPrevious ? prev.devices : []),
            error: failure && !offline ? { code: failureCode as string, message: failure?.message || 'Could not load the Lux profile.' } : null
        });

        if (failure && (transient || failureCode === 'unauthorized') && retryAttempt.current < 30) {
            // Retry with growing gaps until the server is back (e.g. after a redeploy).
            const delay = RETRY_DELAYS_MS[Math.min(retryAttempt.current, RETRY_DELAYS_MS.length - 1)];
            retryAttempt.current += 1;
            if (mounted.current) {
                retryTimer.current = setTimeout(() => {
                    retryTimer.current = null;
                    void reloadRef.current();
                }, delay);
            }
        } else {
            retryAttempt.current = 0;
        }
    }, [patch]);

    useEffect(() => { reloadRef.current = reload; }, [reload]);

    useEffect(() => {
        mounted.current = true;
        reload();

        const api = bridge();
        const unsubscribe = api && typeof api.onLuxCloudAccountChanged === 'function'
            ? api.onLuxCloudAccountChanged(() => { retryAttempt.current = 0; reload(); })
            : null;

        // Coming back to the window or back online: if the profile could not be loaded
        // (server restarted, network gone), try again right away instead of waiting.
        const reloadIfStale = () => {
            const current = stateRef.current;
            const incomplete = current.loggedIn && (current.offline || !current.settings || Boolean(current.error));
            if (!incomplete || current.loading) return;
            if (Date.now() - lastReloadAt.current < FOCUS_RELOAD_MIN_GAP_MS) return;
            retryAttempt.current = 0;
            void reload();
        };
        window.addEventListener('focus', reloadIfStale);
        window.addEventListener('online', reloadIfStale);

        return () => {
            mounted.current = false;
            if (unsubscribe) unsubscribe();
            window.removeEventListener('focus', reloadIfStale);
            window.removeEventListener('online', reloadIfStale);
            if (retryTimer.current) {
                clearTimeout(retryTimer.current);
                retryTimer.current = null;
            }
        };
    }, [reload]);

    const signIn = useCallback(async () => {
        const api = bridge();
        if (!api || typeof api.luxCloudLogin !== 'function') return false;

        const timeoutMs = Number(stateRef.current.loginTimeoutMs) > 0
            ? Number(stateRef.current.loginTimeoutMs)
            : 3 * 60 * 1000;
        patch({ signingIn: true, signInDeadline: Date.now() + timeoutMs, error: null });
        const result = await api.luxCloudLogin();
        patch({ signingIn: false, signInDeadline: null });

        if (!result || !result.success) {
            const silent = ['login_cancelled', 'login_denied'];
            if (result && !silent.includes(result.error)) {
                patch({ error: { code: result.error, message: result.message } });
            }
            return false;
        }

        await reload();
        return true;
    }, [patch, reload]);

    const cancelSignIn = useCallback(async () => {
        const api = bridge();
        if (api && typeof api.luxCloudCancelLogin === 'function') {
            await api.luxCloudCancelLogin();
        }
        patch({ signingIn: false, signInDeadline: null });
    }, [patch]);

    const signOut = useCallback(async () => {
        const api = bridge();
        if (!api || typeof api.luxCloudLogout !== 'function') return;

        patch({ loading: true });
        await api.luxCloudLogout();
        await reload();
    }, [patch, reload]);

    const updateSetting = useCallback(async (key: keyof LuxCloudSettings, value: boolean) => {
        const api = bridge();
        if (!api || typeof api.luxCloudUpdateSettings !== 'function') return false;

        const previous = state.settings;
        if (previous) patch({ settings: { ...previous, [key]: value } });

        const result = await api.luxCloudUpdateSettings({ [key]: value });
        if (!result || !result.success) {
            patch({
                settings: previous,
                error: result && !OFFLINE_CODES.has(result.error)
                    ? { code: result.error, message: result.message }
                    : null,
                offline: Boolean(result && OFFLINE_CODES.has(result.error))
            });
            return false;
        }

        patch({ settings: result.settings, offline: false });
        return true;
    }, [patch, state.settings]);

    const revokeDevice = useCallback(async (deviceUuid: string) => {
        const api = bridge();
        if (!api || typeof api.luxCloudRevokeDevice !== 'function') return false;

        const result = await api.luxCloudRevokeDevice(deviceUuid);
        if (!result || !result.success) {
            patch({ error: { code: result?.error || 'unknown_error', message: result?.message || 'Could not sign out that device.' } });
            return false;
        }

        await reload();
        return true;
    }, [patch, reload]);

    const clearError = useCallback(() => patch({ error: null }), [patch]);

    const value = useMemo<LuxAccountApi>(() => ({
        ...state,
        cancelSignIn,
        clearError,
        reload,
        revokeDevice,
        signIn,
        signOut,
        updateSetting
    }), [state, cancelSignIn, clearError, reload, revokeDevice, signIn, signOut, updateSetting]);

    return (
        <LuxAccountContext.Provider value={value}>
            {children}
        </LuxAccountContext.Provider>
    );
};

export default LuxAccountContext;
