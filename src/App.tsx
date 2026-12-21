import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { ExtensionProvider, rememberExtensionCrash } from './context/ExtensionContext';
import { Analytics } from './services/Analytics';
import ExtensionSlot from './components/Extensions/ExtensionSlot';
const Dashboard = React.lazy(() => import('./pages/Dashboard'));
const Home = React.lazy(() => import('./pages/Home'));
const ServerDashboard = React.lazy(() => import('./pages/ServerDashboard'));
const ServerDetails = React.lazy(() => import('./pages/ServerDetails'));
const Search = React.lazy(() => import('./pages/Search'));
const Settings = React.lazy(() => import('./pages/Settings'));
const Styling = React.lazy(() => import('./pages/Styling'));
const Skins = React.lazy(() => import('./pages/Skins'));
const ServerSettings = React.lazy(() => import('./pages/ServerSettings'));
const ServerSearch = React.lazy(() => import('./pages/ServerSearch'));
const ServerLibrary = React.lazy(() => import('./pages/ServerLibrary'));
const InstanceDetails = React.lazy(() => import('./pages/InstanceDetails'));

const Client = React.lazy(() => import('./pages/Client'));
const ClientMods = React.lazy(() => import('./pages/ClientMods'));
const Extensions = React.lazy(() => import('./pages/Extensions'));
const Login = React.lazy(() => import('./pages/Login'));
const News = React.lazy(() => import('./pages/News'));
const Status = React.lazy(() => import('./pages/Status'));
const Maintenance = React.lazy(() => import('./pages/Maintenance'));
// First-run and guide dialogs are rarely shown, so they stay out of the startup bundle.
const AgreementModal = React.lazy(() => import('./components/AgreementModal'));
const LanguageSelectionModal = React.lazy(() => import('./components/LanguageSelectionModal'));
const ThemeModeSelectionModal = React.lazy(() => import('./components/ThemeModeSelectionModal'));
const StartupModeSelectionModal = React.lazy(() => import('./components/StartupDefaultModeModal'));
const GuidePromptModal = React.lazy(() => import('./components/GuidePromptModal'));
const GuideOverlay = React.lazy(() => import('./components/GuideOverlay'));
import { isFeatureEnabled } from './config/featureFlags';

import AppSidebar from './components/AppSidebar';
import TopBar from './components/TopBar';
import CloudOverlays from './components/cloud/CloudOverlays';
import CommandPalette from './components/CommandPalette';
import UpdateNotification from './components/UpdateNotification';
import LoadingOverlay from './components/LoadingOverlay';
import BackgroundVideo from './components/BackgroundVideo';
import WindowControls from './components/WindowControls';
import AccountSwitcher from './components/AccountSwitcher';
import CrashModal from './components/CrashModal';
import ModIssuesModal from './components/ModIssuesModal';
import KeyboardShortcutsModal from './components/KeyboardShortcutsModal';
import { useNotification } from './context/NotificationContext';
import JavaRequiredModal from './components/JavaRequiredModal';
import { resolveModeView, resolveStartupDestination } from './lib/startupPages';
import { syncCustomFonts } from './services/fontManager';
import { updateShadcnVars } from './lib/utils';
import { getGuideDefaultView, getGuideSteps, GuideMode, isGuideMode } from './lib/guideSteps';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import i18n, { languageMap } from './i18n';
import { playSound, setSoundSettings } from './lib/soundManager';

// luxclient://install deep links can be crafted by anyone and aren't limited to our own
// site — only ever install marketplace content that was actually fetched from here.
const TRUSTED_MARKETPLACE_ORIGIN = 'https://lux.pluginhub.de';
function isTrustedMarketplaceUrl(url: string): boolean {
    try {
        return new URL(url).origin === TRUSTED_MARKETPLACE_ORIGIN;
    } catch {
        return false;
    }
}

function PluginTabContent({ viewId }: { viewId: string }) {
    return (
        <div className="h-full overflow-y-auto custom-scrollbar p-6">
            <ExtensionSlot name={viewId} className="h-full" />
        </div>
    );
}

const DEFAULT_PAGE_ANIMATION_PRESET = 'cinematic';
const PAGE_TRANSITION_PRESETS = {
    cinematic: {
        duration: 0.34,
        variants: {
            initial: {
                opacity: 0,
                y: 18,
                scale: 0.985,
                filter: 'blur(10px)'
            },
            animate: {
                opacity: 1,
                y: 0,
                scale: 1,
                filter: 'blur(0px)'
            },
            exit: {
                opacity: 0,
                y: -14,
                scale: 0.992,
                filter: 'blur(6px)'
            }
        }
    },
    glide: {
        duration: 0.3,
        variants: {
            initial: {
                opacity: 0,
                x: 32,
                scale: 0.992,
                filter: 'blur(8px)'
            },
            animate: {
                opacity: 1,
                x: 0,
                scale: 1,
                filter: 'blur(0px)'
            },
            exit: {
                opacity: 0,
                x: -26,
                scale: 0.996,
                filter: 'blur(4px)'
            }
        }
    },
    fade: {
        duration: 0.22,
        variants: {
            initial: {
                opacity: 0
            },
            animate: {
                opacity: 1
            },
            exit: {
                opacity: 0
            }
        }
    },
    zoom: {
        duration: 0.28,
        variants: {
            initial: {
                opacity: 0,
                scale: 0.94,
                filter: 'blur(12px)'
            },
            animate: {
                opacity: 1,
                scale: 1,
                filter: 'blur(0px)'
            },
            exit: {
                opacity: 0,
                scale: 1.03,
                filter: 'blur(6px)'
            }
        }
    },
    lift: {
        duration: 0.29,
        variants: {
            initial: {
                opacity: 0,
                y: 28,
                scale: 0.978
            },
            animate: {
                opacity: 1,
                y: 0,
                scale: 1
            },
            exit: {
                opacity: 0,
                y: -20,
                scale: 0.988
            }
        }
    }
};

const getPageTransitionPreset = (preset) => {
    if (typeof preset === 'string' && PAGE_TRANSITION_PRESETS[preset]) {
        return PAGE_TRANSITION_PRESETS[preset];
    }

    return PAGE_TRANSITION_PRESETS[DEFAULT_PAGE_ANIMATION_PRESET];
};

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; extensionsDisabled: boolean }> {
    constructor(props: { children: React.ReactNode }) {
        super(props);
        this.state = { hasError: false, extensionsDisabled: false };
    }
    static getDerivedStateFromError(error: any) {
        return { hasError: true };
    }
    componentDidCatch(error: any, errorInfo: any) {
        console.error("ErrorBoundary caught an error", error, errorInfo);
        // If extensions were loaded, switch them off on the next start, so a broken
        // extension can't trap the launcher in a crash on every start.
        const culprits = rememberExtensionCrash(error, errorInfo && errorInfo.componentStack);
        if (culprits.length > 0) this.setState({ extensionsDisabled: true });
    }
    render() {
        if (this.state.hasError) {
            return <ErrorFallback extensionsDisabled={this.state.extensionsDisabled} />;
        }
        return this.props.children;
    }
}

function ErrorFallback({ extensionsDisabled = false }: { extensionsDisabled?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="h-screen w-screen flex flex-col items-center justify-center bg-background text-foreground p-8 text-center">
            <h1 className="text-4xl font-bold mb-4 text-destructive">{t('common.error_title')}</h1>
            <p className="text-muted-foreground mb-8 max-w-md">{t('common.error_desc')}</p>
            {extensionsDisabled && (
                <p className="text-muted-foreground -mt-4 mb-8 max-w-md text-sm">
                    {t('extensions.crash_restart_hint', 'Extensions were active. They will be disabled on restart, so the launcher can start again.')}
                </p>
            )}
            <button
                onClick={() => window.location.reload()}
                className="bg-primary text-primary-foreground px-8 py-3 rounded-lg font-bold hover:opacity-90 transition-opacity"
            >
                {t('common.restart_app')}
            </button>
        </div>
    );
}

const LUX_FOREST_THEME_PRESET = {
    primaryColor: '#e26602',
    backgroundColor: '#111111',
    surfaceColor: '#1c1c1c',
    textOnBackground: '#f5f5f5',
    textOnSurface: '#f5f5f5',
    textOnPrimary: '#1a1208'
};

const LIGHT_LUX_THEME_PRESET = {
    primaryColor: '#d24e01',
    backgroundColor: '#f9ddb1',
    surfaceColor: '#f5c77e',
    textOnBackground: '#2a1a0e',
    textOnSurface: '#2c1b0f',
    textOnPrimary: '#fff4ea'
};

const DEFAULT_THEME = {
    primaryColor: '#e26602',
    backgroundColor: '#111111',
    surfaceColor: '#1c1c1c',
    sidebarColor: '',
    textOnBackground: '#fafafa',
    textOnSurface: '#fafafa',
    textOnPrimary: '#0d0d0d',
    glassBlur: 10,
    glassOpacity: 0.8,
    consoleOpacity: 0.8,
    borderRadius: 12,
    sidebarGlow: 0,
    globalGlow: 0,
    panelOpacity: 0.85,
    bgOverlay: 0.4,
    autoAdaptColor: false,
    fontFamily: 'Poppins',
    customFonts: [],
    bgMedia: { url: '', type: 'none' }
};

const normalizeThemeSchema = (theme: any = {}) => ({
    ...DEFAULT_THEME,
    ...theme,
    primaryColor: theme.primaryColor || theme.primary || DEFAULT_THEME.primaryColor,
    backgroundColor: theme.backgroundColor || theme.bg || theme.background || DEFAULT_THEME.backgroundColor,
    surfaceColor: theme.surfaceColor || theme.surface || DEFAULT_THEME.surfaceColor,
    sidebarColor: typeof theme.sidebarColor === 'string'
        ? theme.sidebarColor
        : (typeof theme.sidebar === 'string' ? theme.sidebar : ''),
    textOnBackground: theme.textOnBackground || theme.foreground || DEFAULT_THEME.textOnBackground,
    textOnSurface: theme.textOnSurface || theme.text || DEFAULT_THEME.textOnSurface,
    textOnPrimary: theme.textOnPrimary || DEFAULT_THEME.textOnPrimary,
});

const GUIDE_PROMPT_DEFAULTS: Record<GuideMode, boolean> = {
    launcher: true,
    server: true,
    client: true
};

const GUIDE_PROMPT_SESSION_DEFAULTS: Record<GuideMode, boolean> = {
    launcher: false,
    server: false,
    client: false
};

function App() {
    const { t, i18n } = useTranslation();
    const { addNotification } = useNotification();
    const prefersReducedMotion = useReducedMotion();
    const [currentView, setCurrentView] = useState('dashboard');
    const [isPending, startTransition] = React.useTransition();
    const [currentMode, setCurrentMode] = useState('launcher');
    const [userProfile, setUserProfile] = useState(null);
    const [guestMode, setIsGuest] = useState(false);
    const isGuest = guestMode && !userProfile;

    // Account switching can also sign in through the top bar while in guest mode.
    useEffect(() => {
        if (userProfile) setIsGuest(false);
    }, [userProfile]);
    const [theme, setTheme] = useState(DEFAULT_THEME);
    const [selectedInstance, setSelectedInstance] = useState(null);
    const [selectedServer, setSelectedServer] = useState(null);
    const [runningInstances, setRunningInstances] = useState({});
    // Code imports that are still downloading mods/packs/shaders. The backend reports these
    // on their own channel so a late "stopped" from the game installer can't unlock Play.
    const [pendingSharedImports, setPendingSharedImports] = useState<Record<string, boolean>>({});
    const effectiveRunningInstances = useMemo(() => {
        const names = Object.keys(pendingSharedImports);
        if (names.length === 0) return runningInstances;
        const next = { ...runningInstances };
        for (const name of names) {
            if (next[name] !== 'running' && next[name] !== 'launching') next[name] = 'installing';
        }
        return next;
    }, [runningInstances, pendingSharedImports]);
    const [activeDownloads, setActiveDownloads] = useState({});
    const [isMaximized, setIsMaximized] = useState(false);
    const [searchCategory, setSearchCategory] = useState(null);
    const [triggerCreateInstance, setTriggerCreateInstance] = useState(false);
    const [pendingModpackCode, setPendingModpackCode] = useState<string | null>(null);
    const [appSettings, setAppSettings] = useState<any>({});
    const startupPageOptions = React.useMemo(() => ({
        openClientEnabled: isFeatureEnabled('openClientPage')
    }), []);
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(true);
    const [isInitialLoading, setIsInitialLoading] = useState(true);
    const [appVersion, setAppVersion] = useState('');
    const [crashData, setCrashData] = useState(null);
    const [isCrashModalOpen, setIsCrashModalOpen] = useState(false);
    const [javaRequirement, setJavaRequirement] = useState<any>(null);
    const [isInstallingRequiredJava, setIsInstallingRequiredJava] = useState(false);
    const [requiredJavaInstallError, setRequiredJavaInstallError] = useState('');
    const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
    const [guidePromptMode, setGuidePromptMode] = useState<GuideMode | null>(null);
    const [guidePromptDoNotShowAgain, setGuidePromptDoNotShowAgain] = useState(false);
    const [guideMode, setGuideMode] = useState<GuideMode>('launcher');
    const [guideStepIndex, setGuideStepIndex] = useState(0);
    const [isGuideRunning, setIsGuideRunning] = useState(false);
    const [canNavigateBack, setCanNavigateBack] = useState(false);
    const [canNavigateForward, setCanNavigateForward] = useState(false);

    const lastClientView = useRef('dashboard');
    const lastServerView = useRef('server-dashboard');
    const appSettingsRef = useRef<any>({});
    const guidePromptShownThisSessionRef = useRef<Record<GuideMode, boolean>>({ ...GUIDE_PROMPT_SESSION_DEFAULTS });
    const navigationHistoryRef = useRef([{ mode: 'launcher', view: 'dashboard' }]);
    const navigationIndexRef = useRef(0);
    const isHistoryNavigationRef = useRef(false);
    const hasInitializedHistoryRef = useRef(false);

    useEffect(() => {
        appSettingsRef.current = appSettings;
        setSoundSettings({
            enabled: appSettings.soundEffectsEnabled === true,
            volume: typeof appSettings.soundEffectsVolume === 'number' ? appSettings.soundEffectsVolume : 0.5
        });
    }, [appSettings]);

    useEffect(() => {
        const handleInteractionSound = (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target) return;
            const interactive = target.closest(
                'button, [role="button"], a[href], input[type="checkbox"], input[type="radio"], select'
            ) as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | null;
            if (!interactive || interactive.disabled) return;
            playSound('click');
        };
        document.addEventListener('click', handleInteractionSound, true);
        return () => document.removeEventListener('click', handleInteractionSound, true);
    }, []);

    useEffect(() => {
        const handler = (e: Event) => {
            const { view } = (e as CustomEvent).detail;
            if (typeof view === 'string') {
                startTransition(() => setCurrentView(view));
            }
        };
        window.addEventListener('lux:navigate', handler);
        return () => window.removeEventListener('lux:navigate', handler);
    }, []);

    useEffect(() => {
        // Pages are split into their own chunks. Once the app is idle, warm up the ones
        // people open most so navigating to them doesn't show a spinner.
        const prefetchers = [
            () => import('./pages/Settings'),
            () => import('./pages/InstanceDetails'),
            () => import('./pages/Search'),
            () => import('./pages/Dashboard'),
            () => import('./pages/Home')
        ];
        let cancelled = false;
        let idleHandle: number | null = null;

        const runNext = () => {
            const next = prefetchers.shift();
            if (cancelled || !next) return;
            next()
                .catch(() => {
                    // Ignore prefetch failures; lazy loading still handles normal navigation.
                })
                .finally(schedule);
        };
        const schedule = () => {
            if (cancelled) return;
            idleHandle = typeof window.requestIdleCallback === 'function'
                ? window.requestIdleCallback(runNext, { timeout: 3000 })
                : window.setTimeout(runNext, 200);
        };

        const warmupTimer = window.setTimeout(schedule, 1200);

        return () => {
            cancelled = true;
            window.clearTimeout(warmupTimer);
            if (idleHandle !== null) {
                if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleHandle);
                else window.clearTimeout(idleHandle);
            }
        };
    }, []);

    const syncNavigationButtons = React.useCallback(() => {
        const canGoBack = navigationIndexRef.current > 0;
        const canGoForward = navigationIndexRef.current < navigationHistoryRef.current.length - 1;
        setCanNavigateBack(canGoBack);
        setCanNavigateForward(canGoForward);
    }, []);

    useEffect(() => {
        if (!hasInitializedHistoryRef.current) {
            navigationHistoryRef.current = [{ mode: currentMode, view: currentView }];
            navigationIndexRef.current = 0;
            hasInitializedHistoryRef.current = true;
            syncNavigationButtons();
            return;
        }

        if (isHistoryNavigationRef.current) {
            isHistoryNavigationRef.current = false;
            syncNavigationButtons();
            return;
        }

        const activeEntry = navigationHistoryRef.current[navigationIndexRef.current];
        if (activeEntry?.mode === currentMode && activeEntry?.view === currentView) {
            syncNavigationButtons();
            return;
        }

        const truncatedHistory = navigationHistoryRef.current.slice(0, navigationIndexRef.current + 1);
        truncatedHistory.push({ mode: currentMode, view: currentView });
        navigationHistoryRef.current = truncatedHistory;
        navigationIndexRef.current = truncatedHistory.length - 1;
        syncNavigationButtons();
    }, [currentMode, currentView, syncNavigationButtons]);

    const resolveFontFamily = (nextTheme) => {
        const builtInFonts = new Set([
            'Poppins', 'Inter', 'Montserrat', 'Roboto', 'Geist',
            'JetBrains Mono', 'Open Sans', 'Nunito', 'Ubuntu', 'Outfit'
        ]);
        const customFonts = (nextTheme.customFonts ?? []).map((font) => font.family);
        const availableFonts = new Set([...builtInFonts, ...customFonts]);
        return availableFonts.has(nextTheme.fontFamily) ? nextTheme.fontFamily : 'Poppins';
    };

    const getGuidePromptPreferences = (settings = appSettingsRef.current) => {
        const persisted = settings?.guidePrompts || {};
        return {
            ...GUIDE_PROMPT_DEFAULTS,
            ...persisted
        };
    };

    const saveGuidePromptPreference = async (mode: GuideMode, enabled: boolean) => {
        const baseSettings = appSettingsRef.current || {};
        const nextSettings = {
            ...baseSettings,
            guidePrompts: {
                ...GUIDE_PROMPT_DEFAULTS,
                ...(baseSettings.guidePrompts || {}),
                [mode]: enabled
            }
        };
        const res = await window.electronAPI.saveSettings(nextSettings);
        if (res.success) {
            setAppSettings(nextSettings);
            appSettingsRef.current = nextSettings;
            return true;
        }
        return false;
    };

    const finishGuide = () => {
        setIsGuideRunning(false);
        setGuideStepIndex(0);
    };

    const startGuide = async (mode: GuideMode, disablePromptForMode = false) => {
        if (disablePromptForMode) {
            await saveGuidePromptPreference(mode, false);
        } else {
            const prefs = getGuidePromptPreferences();
            if (prefs[mode] !== false) {
                await saveGuidePromptPreference(mode, false);
            }
        }

        guidePromptShownThisSessionRef.current[mode] = true;
        setGuidePromptMode(null);
        setGuidePromptDoNotShowAgain(false);
        setIsCommandPaletteOpen(false);

        const defaultView = getGuideDefaultView(mode);
        if (currentMode !== mode) {
            setCurrentMode(mode);
        }

        startTransition(() => {
            setCurrentView(defaultView);
        });

        setSelectedInstance(null);
        setSelectedServer(null);
        setGuideMode(mode);
        setGuideStepIndex(0);
        setIsGuideRunning(true);
    };

    const handleGuidePromptStart = async () => {
        if (!guidePromptMode) {
            return;
        }
        await startGuide(guidePromptMode, guidePromptDoNotShowAgain);
    };

    const handleGuidePromptSkip = async () => {
        if (!guidePromptMode) {
            return;
        }

        await saveGuidePromptPreference(guidePromptMode, false);

        setGuidePromptMode(null);
        setGuidePromptDoNotShowAgain(false);
    };

    const handleRestartGuide = (mode: GuideMode) => {
        void startGuide(mode);
    };

    useEffect(() => {
        if (currentMode === 'launcher' && currentView !== 'instance-details' && currentView !== 'settings') {
            lastClientView.current = resolveModeView('launcher', currentView, startupPageOptions);
        }
        if (currentMode === 'server' && currentView !== 'server-details' && currentView !== 'server-settings') {
            lastServerView.current = resolveModeView('server', currentView, startupPageOptions);
        }
    }, [currentView, currentMode, startupPageOptions]);

    useEffect(() => {
        Analytics.init();

        const checkSession = async () => {
            let startupDestination = resolveStartupDestination('launcher:dashboard', startupPageOptions);
            try {
                const settingsRes = await window.electronAPI?.getSettings();
                if (settingsRes.success && settingsRes.settings.startPage) {
                    startupDestination = resolveStartupDestination(settingsRes.settings.startPage, startupPageOptions);
                }
            } catch (e) { }

            if (window.electronAPI?.validateSession) {
                const res = await window.electronAPI.validateSession();
                if (res.success) {
                    const profile = await window.electronAPI.getProfile();
                    if (profile) {
                        try {
                            let skinRes = await window.electronAPI.getCurrentSkin(profile.access_token);
                            if (!skinRes.success) {
                                await new Promise(r => setTimeout(r, 1000));
                                skinRes = await window.electronAPI.getCurrentSkin(profile.access_token);
                            }
                            if (skinRes.success) {
                                profile.skinUrl = skinRes.url;
                            }
                        } catch (e) {
                            console.error("Failed to prefetch skin", e);
                        }
                        setUserProfile(profile);
                        Analytics.setProfile(profile);
                    }
                }
            } else {
                const profile = await window.electronAPI?.getProfile();
                if (profile) {
                    setUserProfile(profile);
                    Analytics.setProfile(profile);
                }
            }
            setCurrentMode(startupDestination.mode);
            setCurrentView(startupDestination.view);
        };

        const loadTheme = async () => {
            const res = await window.electronAPI?.getSettings();
            if (res.success) {
                setAppSettings(res.settings);

                if (res.settings.language) {
                    let lang = res.settings.language;
                    if (languageMap[lang as keyof typeof languageMap]) {
                        lang = languageMap[lang as keyof typeof languageMap];
                        window.electronAPI.saveSettings({ ...res.settings, language: lang });
                    }
                    i18n.changeLanguage(lang);
                }

                if (res.settings.theme) {
                    const t = normalizeThemeSchema(res.settings.theme);
                    setTheme(t);
                    applyTheme(t);
                }
            }
        };

        const loadVersion = async () => {
            if (window.electronAPI?.getVersion) {
                try {
                    const v = await window.electronAPI.getVersion();
                    setAppVersion(v);
                } catch (e) { }
            }
        };

        const init = async () => {
            await Promise.all([checkSession(), loadTheme(), loadVersion()]);
            setIsInitialLoading(false);
        };

        init();

        const removeThemeListener = window.electronAPI?.onThemeUpdated((newTheme) => {
            const normalizedTheme = normalizeThemeSchema(newTheme || {});
            setTheme(normalizedTheme);
            applyTheme(normalizedTheme);
        });

        const removeSettingsListener = window.electronAPI.onSettingsUpdated?.((newSettings) => {
            setAppSettings(newSettings);
            Analytics.setEnabled(newSettings.analyticsEnabled !== false);
        });

        const removeStatusListener = window.electronAPI?.onInstanceStatus(({ instanceName, status, loader, version }) => {
            setRunningInstances(prev => {
                const next = { ...prev };
                if (status === 'stopped' || status === 'deleted' || status === 'renamed') {
                    delete next[instanceName];
                    if (status === 'stopped') Analytics.updateStatus(false, instanceName, { loader, version, mode: currentMode });
                } else {
                    next[instanceName] = status;
                    if (status === 'running') Analytics.updateStatus(true, instanceName, { loader, version, mode: currentMode });
                }
                return next;
            });

            if (status === 'stopped' || status === 'error' || status === 'deleted') {
                setActiveDownloads(prev => {
                    const next = { ...prev };
                    delete next[instanceName];
                    return next;
                });
            }
        });

        const removeServerStatusListener = window.electronAPI.onServerStatus?.(({ serverName, status }) => {
            setRunningInstances(prev => {
                const next = { ...prev };
                if (status === 'stopped' || status === 'deleted' || status === 'error') {
                    delete next[serverName];
                } else {
                    next[serverName] = status;
                }
                return next;
            });
            setActiveDownloads(prev => {
                const next = { ...prev };
                if (status === 'stopped' || status === 'error' || status === 'ready' || status === 'deleted' || status === 'running' || status === 'starting' || status === 'stopping') {
                    delete next[serverName];
                }
                return next;
            });
        });

        const removeInstallListener = window.electronAPI?.onInstallProgress(({ instanceName, progress, status, type }) => {
            setActiveDownloads(prev => {
                const next = { ...prev };
                if (progress >= 100) {
                    delete next[instanceName];
                } else {
                    next[instanceName] = { progress: progress || prev[instanceName]?.progress || 0, status, type: type || 'install' };
                }
                return next;
            });
        });

        const removeLaunchProgressListener = window.electronAPI?.onLaunchProgress((e) => { });

        const removeWindowStateListener = window.electronAPI?.onWindowStateChange((maximized) => {
            setIsMaximized(maximized);
        });

        const removeCrashReportListener = window.electronAPI?.onCrashReport((data) => {
            if (appSettingsRef.current?.enableSmartLogAnalytics !== false) {
                console.log('[App] Received crash report:', data);
                setCrashData(data);
                setIsCrashModalOpen(true);
            } else {
                console.log('[App] Crash detected but Smart Log Analytics is disabled.');
            }
        });

        const removeModIssuesListener = window.electronAPI?.onModIssues?.((data) => {
            setModIssues(data || null);
        });

        const removeLaunchReadyListener = window.electronAPI?.onLaunchReady?.((data) => {
            if (!data?.instanceName || !Number.isFinite(data.totalMs)) return;
            if (appSettingsRef.current?.showLaunchTime === false) return;
            addNotification(t('launch_time.toast', {
                name: data.instanceName,
                time: (data.totalMs / 1000).toLocaleString(i18n.language?.replace('_', '-') || undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1 }),
                defaultValue: '{{name}} started in {{time}} s'
            }), 'success', 4000);
        });

        const removeJavaRequiredListener = window.electronAPI?.onJavaRequired((data) => {
            setRequiredJavaInstallError('');
            setIsInstallingRequiredJava(false);
            setJavaRequirement(data || null);
        });

        // luxclient://modpack?code=... from the code preview page on the website: open the
        // library with the import dialog prefilled. Nothing is installed until the user confirms.
        const applyImportState = (state) => {
            if (!state?.instanceName) return;
            setPendingSharedImports(prev => {
                if (state.pending) {
                    if (prev[state.instanceName]) return prev;
                    return { ...prev, [state.instanceName]: true };
                }
                if (!prev[state.instanceName]) return prev;
                const next = { ...prev };
                delete next[state.instanceName];
                return next;
            });
        };
        const removeImportStateListener = window.electronAPI?.onModpackImportState?.(applyImportState);
        window.electronAPI?.getModpackImportStates?.()
            .then((states) => (states || []).forEach(applyImportState))
            .catch(() => { });

        const removeOpenModpackCodeListener = window.electronAPI?.onOpenModpackCode?.((payload) => {
            const code = String(payload?.code || '').trim();
            if (!/^[A-Za-z0-9]{8}$/.test(code)) return;
            startTransition(() => {
                setCurrentMode('launcher');
                setCurrentView('library');
            });
            setPendingModpackCode(code);
        });

        const removeInstallFromMarketplaceListener = window.electronAPI?.onInstallFromMarketplace?.(async (payload) => {
            if (!payload?.url) return;
            console.log('[App] Install from marketplace deep link:', payload);

            // luxclient://install links can be crafted by anyone, not just our own site — a
            // malicious link could point `url` at an attacker-hosted package. Only ever fetch
            // from the real marketplace origin, and always ask before installing anything,
            // the same way we already do for locally opened .luxextension files.
            if (!isTrustedMarketplaceUrl(payload.url)) {
                console.error('[App] Blocked install-from-marketplace: untrusted URL', payload.url);
                alert(`Blocked an install request from an untrusted source:\n\n${payload.url}\n\nOnly links from ${TRUSTED_MARKETPLACE_ORIGIN} are allowed.`);
                return;
            }

            const itemLabel = payload.name || payload.identifier || 'this item';
            const kindLabel = payload.type === 'theme' ? 'theme' : 'extension';
            const confirmed = window.confirm(
                `Install the ${kindLabel} "${itemLabel}"?\n\nSource: ${payload.url}\n\nOnly continue if you trust where this link came from.`
            );
            if (!confirmed) return;

            if (payload.type === 'theme') {
                startTransition(() => {
                    setCurrentMode('launcher');
                    setCurrentView('styling');
                });
                try {
                    const result = await window.electronAPI.installThemeFromMarketplace(payload.url);
                    if (!result?.success) {
                        console.error('[App] Theme install failed:', result?.error);
                    }
                } catch (e) {
                    console.error('[App] Theme install error:', e);
                }
            } else {
                startTransition(() => {
                    setCurrentMode('launcher');
                    setCurrentView('extensions');
                });
                try {
                    const result = await window.electronAPI.installExtension(payload.url);
                    if (result?.success) {
                        window.dispatchEvent(new CustomEvent('luxclient:extension-installed', { detail: { id: result.id } }));
                    } else {
                        console.error('[App] Extension install failed:', result?.error);
                    }
                } catch (e) {
                    console.error('[App] Extension install error:', e);
                }
            }
        });

        return () => {
            if (removeInstallListener) removeInstallListener();
            if (removeLaunchProgressListener) removeLaunchProgressListener();
            if (removeStatusListener) removeStatusListener();
            if (removeServerStatusListener) removeServerStatusListener();
            if (removeThemeListener) removeThemeListener();
            if (removeSettingsListener) removeSettingsListener();
            if (removeWindowStateListener) removeWindowStateListener();
            if (removeCrashReportListener) removeCrashReportListener();
            if (removeJavaRequiredListener) removeJavaRequiredListener();
            if (removeModIssuesListener) removeModIssuesListener();
            if (removeLaunchReadyListener) removeLaunchReadyListener();
            if (removeInstallFromMarketplaceListener) removeInstallFromMarketplaceListener();
            if (removeOpenModpackCodeListener) removeOpenModpackCodeListener();
            if (removeImportStateListener) removeImportStateListener();
        };
    }, [startupPageOptions]);

    const handleCloseJavaRequiredModal = () => {
        if (isInstallingRequiredJava) return;
        setJavaRequirement(null);
        setRequiredJavaInstallError('');
    };

    const handleInstallRequiredJava = async () => {
        if (!javaRequirement?.requiredVersion || isInstallingRequiredJava) return;

        setIsInstallingRequiredJava(true);
        setRequiredJavaInstallError('');
        try {
            const version = String(javaRequirement.requiredVersion);
            const installRes = await window.electronAPI.installJava(version);
            if (!installRes?.success || !installRes?.path) {
                setRequiredJavaInstallError(installRes?.error || `Java ${version} konnte nicht installiert werden.`);
                return;
            }

            const settingsRes = await window.electronAPI.getSettings();
            const currentSettings = settingsRes?.success ? settingsRes.settings : (appSettingsRef.current || {});
            const saveRes = await window.electronAPI.saveSettings({
                ...currentSettings,
                javaPath: installRes.path
            });

            if (saveRes?.success) {
                setAppSettings({
                    ...currentSettings,
                    javaPath: installRes.path
                });
                setJavaRequirement(null);
            } else {
                setRequiredJavaInstallError(saveRes?.error || 'Java wurde installiert, aber der Pfad konnte nicht gespeichert werden. Bitte in Settings setzen.');
            }
        } catch (e: any) {
            setRequiredJavaInstallError(e?.message || 'Unbekannter Fehler bei der Java-Installation.');
        } finally {
            setIsInstallingRequiredJava(false);
        }
    };

    const handleAcceptAgreement = async () => {
        const newSettings = { ...appSettings, hasAcceptedToS: true, hasSelectedThemeMode: false };
        const res = await window.electronAPI.saveSettings(newSettings);
        if (res.success) {
            setAppSettings(newSettings);
        }
    };

    const handleDeclineAgreement = async () => {
        const newSettings = { ...appSettings, hasSelectedLanguage: false };
        await window.electronAPI.saveSettings(newSettings);
        window.close();
    };

    const handleLanguageSelect = async (code) => {
        const newSettings = { ...appSettings, language: code, hasSelectedLanguage: true };
        const res = await window.electronAPI.saveSettings(newSettings);
        if (res.success) {
            setAppSettings(newSettings);
        }
    };

    const handleThemeModeSelect = async (mode) => {
        const selectedThemePreset = mode === 'light' ? LIGHT_LUX_THEME_PRESET : LUX_FOREST_THEME_PRESET;
        const nextTheme = {
            ...(appSettings.theme || {}),
            ...selectedThemePreset
        };
        const newSettings = {
            ...appSettings,
            hasSelectedThemeMode: true,
            hasSelectedStartupMode: false,
            theme: nextTheme
        };

        const res = await window.electronAPI.saveSettings(newSettings);
        if (res.success) {
            setAppSettings(newSettings);
            setTheme(nextTheme);
            applyTheme(nextTheme);
        }
    };

    const handleStartupModeSelect = async (startPage) => {
        const newSettings = {
            ...appSettings,
            startPage,
            hasSelectedStartupMode: true
        };
        const res = await window.electronAPI.saveSettings(newSettings);
        if (res.success) {
            const startupDestination = resolveStartupDestination(startPage, startupPageOptions);
            setAppSettings(newSettings);
            setSelectedInstance(null);
            setSelectedServer(null);
            startTransition(() => {
                setCurrentMode(startupDestination.mode);
                setCurrentView(startupDestination.view);
            });
        }
    };

    const applyTheme = (t) => {
        const root = document.documentElement;
        const fontFamily = resolveFontFamily(t);
        syncCustomFonts(t.customFonts ?? []);
        root.style.setProperty('--primary-color', t.primaryColor);
        root.style.setProperty('--background-color', t.backgroundColor);
        root.style.setProperty('--surface-color', t.surfaceColor);
        root.style.setProperty('--text-on-background', t.textOnBackground ?? '#fafafa');
        root.style.setProperty('--text-on-surface', t.textOnSurface ?? '#fafafa');
        root.style.setProperty('--text-on-primary', t.textOnPrimary ?? '#0d0d0d');
        root.style.setProperty('--glass-blur', `${t.glassBlur}px`);
        root.style.setProperty('--glass-opacity', t.glassOpacity);
        root.style.setProperty('--console-opacity', t.consoleOpacity ?? 0.8);
        root.style.setProperty('--border-radius', `${t.borderRadius ?? 12}px`);
        root.style.setProperty('--sidebar-glow-intensity', t.sidebarGlow ?? 0);
        root.style.setProperty('--global-glow-intensity', t.globalGlow ?? 0);
        root.style.setProperty('--panel-opacity', t.panelOpacity ?? 0.85);
        root.style.setProperty('--bg-overlay-opacity', t.bgOverlay ?? 0.4);
        root.style.setProperty('--launcher-font', `'${fontFamily}'`);

        const adjustColor = (hex, percent) => {
            if (!hex || typeof hex !== 'string') return '#ffffff';
            const num = parseInt(hex.replace('#', ''), 16);
            const amt = Math.round(2.55 * percent);
            const R = (num >> 16) + amt;
            const G = (num >> 8 & 0x00FF) + amt;
            const B = (num & 0x0000FF) + amt;
            return '#' + (0x1000000 + (R < 255 ? R < 0 ? 0 : R : 255) * 0x10000 + (G < 255 ? G < 0 ? 0 : G : 255) * 0x100 + (B < 255 ? B < 0 ? 0 : B : 255)).toString(16).slice(1);
        };

        root.style.setProperty('--primary-hover-color', adjustColor(t.primaryColor, 15));

        const hexToRgb = (hex) => {
            if (!hex || typeof hex !== 'string') return '28, 28, 28';
            const r = parseInt(hex.slice(1, 3), 16);
            const g = parseInt(hex.slice(3, 5), 16);
            const b = parseInt(hex.slice(5, 7), 16);
            return `${r}, ${g}, ${b}`;
        };
        root.style.setProperty('--surface-color-rgb', hexToRgb(t.surfaceColor));
        root.style.setProperty('--primary-color-rgb', hexToRgb(t.primaryColor));

        const darken = (hex, percent) => {
            if (!hex || typeof hex !== 'string') return '#000000';
            const num = parseInt(hex.replace('#', ''), 16);
            const amt = Math.round(2.55 * percent);
            const R = (num >> 16) - amt;
            const G = (num >> 8 & 0x00FF) - amt;
            const B = (num & 0x0000FF) - amt;
            return '#' + (0x1000000 + (R < 255 ? R < 0 ? 0 : R : 255) * 0x10000 + (G < 255 ? G < 0 ? 0 : G : 255) * 0x100 + (B < 255 ? B < 0 ? 0 : B : 255)).toString(16).slice(1);
        };
        root.style.setProperty('--background-dark-color', darken(t.backgroundColor, 20));

        if (t.bgMedia && t.bgMedia.url) {
            root.style.setProperty('--bg-url', t.bgMedia.url);
            root.style.setProperty('--bg-type', t.bgMedia.type);
        } else {
            root.style.setProperty('--bg-url', '');
            root.style.setProperty('--bg-type', 'none');
        }

        updateShadcnVars(t);
    };

    const handleLoginSuccess = async (profile) => {
        // login() liefert nur Name + UUID; ohne Token kann der Skin-Kopf nicht geladen werden.
        if (profile && !profile.access_token && window.electronAPI?.getProfile) {
            try {
                const fullProfile = await window.electronAPI.getProfile();
                if (fullProfile && fullProfile.uuid === profile.uuid) profile = fullProfile;
            } catch (e) { }
        }
        if (profile && profile.access_token && window.electronAPI.getCurrentSkin) {
            try {
                let skinRes = await window.electronAPI.getCurrentSkin(profile.access_token);
                if (!skinRes.success) {
                    await new Promise(r => setTimeout(r, 1000));
                    skinRes = await window.electronAPI.getCurrentSkin(profile.access_token);
                }
                if (skinRes.success) {
                    profile.skinUrl = skinRes.url;
                }
            } catch (e) {
                console.error("Failed to prefetch skin", e);
            }
        }
        let startupDestination = resolveStartupDestination('launcher:dashboard', startupPageOptions);
        try {
            const settingsRes = await window.electronAPI.getSettings();
            if (settingsRes.success && settingsRes.settings.startPage) {
                startupDestination = resolveStartupDestination(settingsRes.settings.startPage, startupPageOptions);
            }
        } catch (e) { }

        startTransition(() => {
            setIsGuest(false);
            setUserProfile(profile);
            Analytics.setProfile(profile);
            setCurrentMode(startupDestination.mode);
            setCurrentView(startupDestination.view);
        });
    };

    const handleLogout = () => {
        startTransition(() => {
            setUserProfile(null);
            setIsGuest(false);
        });
    };

    const handleGuestMode = () => {
        startTransition(() => {
            setIsGuest(true);
        });
    };

    const handleInstanceClick = (instance) => {
        setSelectedInstance(instance);
        startTransition(() => {
            setCurrentView('instance-details');
        });
    };

    const handleServerClick = (server) => {
        setSelectedServer(server);
        startTransition(() => {
            setCurrentView('server-details');
        });
    };

    // Click on an entry of the status pill: open that instance (log tab, so starting and
    // installing progress is visible right away) or that server (its console).
    const [openLogsFor, setOpenLogsFor] = useState<string | null>(null);
    const handleHistoryNavigateRef = useRef<any>(null);
    const currentModeRef = useRef<string>('launcher');
    const [openTabFor, setOpenTabFor] = useState<{ name: string; tab: string } | null>(null);
    const [modIssues, setModIssues] = useState<any>(null);

    // Aus Absturzdialog und Mod-Pruefung: Instanz oeffnen, direkt im passenden Tab.
    const openInstanceTab = useCallback(async (name: string, tab: string = 'content') => {
        try {
            const instances = await window.electronAPI.getInstances();
            const instance = Array.isArray(instances) ? instances.find((item) => item?.name === name) : null;
            if (!instance) return;
            setSelectedServer(null);
            setSelectedInstance(instance);
            setOpenTabFor({ name, tab });
            startTransition(() => {
                setCurrentMode('launcher');
                setCurrentView('instance-details');
            });
        } catch (e) { }
    }, []);

    const findActivityTarget = async (name: string) => {
        try {
            const instances = await window.electronAPI.getInstances();
            const instance = Array.isArray(instances) ? instances.find((item) => item?.name === name) : null;
            if (instance) return { kind: 'instance' as const, item: instance };
        } catch (e) { }
        try {
            const servers = await window.electronAPI.getServers();
            const list = Array.isArray(servers) ? servers : (Array.isArray(servers?.servers) ? servers.servers : []);
            const server = list.find((item) => item?.name === name);
            if (server) return { kind: 'server' as const, item: server };
        } catch (e) { }
        return null;
    };

    const handleOpenActivity = async (name: string) => {
        const target = await findActivityTarget(name);
        if (!target) return;
        if (target.kind === 'instance') {
            setSelectedServer(null);
            setSelectedInstance(target.item);
            setOpenLogsFor(target.item.name);
            startTransition(() => {
                setCurrentMode('launcher');
                setCurrentView('instance-details');
            });
        } else {
            setSelectedInstance(null);
            setSelectedServer(target.item);
            startTransition(() => {
                setCurrentMode('server');
                setCurrentView('server-details');
            });
        }
    };

    const handleStopActivity = async (name: string) => {
        const target = await findActivityTarget(name);
        try {
            if (target?.kind === 'server') await window.electronAPI.stopServer(name);
            else await window.electronAPI.killGame(name);
        } catch (e) {
            console.error('[App] Could not stop', name, e);
        }
    };

    const handleInstanceUpdate = (updatedInstance) => {
        setSelectedInstance(updatedInstance);
    };

    const handleServerUpdate = (updatedServer) => {
        setSelectedServer(updatedServer);
    };

    const handleBackToDashboard = () => {
        setSelectedInstance(null);
        setSelectedServer(null);
        startTransition(() => {
            setCurrentView(currentMode === 'launcher' ? 'dashboard' : 'server-dashboard');
        });
    };

    const handleModeSelect = (mode) => {
        setCurrentMode(mode);
        if (mode === 'launcher') {
            setCurrentView(resolveModeView('launcher', lastClientView.current, startupPageOptions));
        } else if (mode === 'server') {
            setCurrentView(resolveModeView('server', lastServerView.current, startupPageOptions));
        } else if (mode === 'client') {
            setCurrentView(resolveModeView('client', 'open-client', startupPageOptions));
        }
        setSelectedInstance(null);
        setSelectedServer(null);
    };

    const handleNavigate = (viewId) => {
        setCurrentView(viewId);
    };

    const handleCloseSettingsOverlay = async () => {
        let configuredStartPage = typeof appSettings?.startPage === 'string'
            ? appSettings.startPage
            : 'launcher:dashboard';
        try {
            const settingsRes = await window.electronAPI?.getSettings?.();
            if (settingsRes?.success && typeof settingsRes.settings?.startPage === 'string') {
                configuredStartPage = settingsRes.settings.startPage;
                setAppSettings((prev) => ({ ...prev, startPage: configuredStartPage }));
            }
        } catch (e) { }

        const destination = resolveStartupDestination(configuredStartPage, startupPageOptions);
        const fallbackViewByMode: Record<string, string> = {
            launcher: 'dashboard',
            server: 'server-dashboard',
            client: 'open-client'
        };
        const safeView = destination.view === 'settings'
            ? resolveModeView(destination.mode, fallbackViewByMode[destination.mode] || 'dashboard', startupPageOptions)
            : destination.view;

        setSelectedInstance(null);
        setSelectedServer(null);
        startTransition(() => {
            setCurrentMode(destination.mode);
            setCurrentView(safeView);
        });
    };

    const handleHistoryNavigate = (direction: 'back' | 'forward') => {
        const nextIndex = direction === 'back'
            ? navigationIndexRef.current - 1
            : navigationIndexRef.current + 1;

        if (nextIndex < 0 || nextIndex >= navigationHistoryRef.current.length) {
            return;
        }

        const target = navigationHistoryRef.current[nextIndex];
        if (!target) {
            return;
        }

        navigationIndexRef.current = nextIndex;
        isHistoryNavigationRef.current = true;
        syncNavigationButtons();

        startTransition(() => {
            if (target.mode !== currentMode) {
                setCurrentMode(target.mode);
            }
            setCurrentView(target.view);
        });
    };

    const handleNavigateBack = () => {
        handleHistoryNavigate('back');
    };
    handleHistoryNavigateRef.current = handleHistoryNavigate;
    currentModeRef.current = currentMode;

    const handleNavigateForward = () => {
        handleHistoryNavigate('forward');
    };

    const topBarHistoryProps: any = {
        canNavigateBack,
        canNavigateForward,
        onNavigateBack: handleNavigateBack,
        onNavigateForward: handleNavigateForward
    };

    const handleGuidePrevious = () => {
        setGuideStepIndex((prev) => Math.max(0, prev - 1));
    };

    const handleGuideNext = () => {
        const nextIndex = guideStepIndex + 1;
        if (nextIndex >= guideSteps.length) {
            finishGuide();
            return;
        }
        setGuideStepIndex(nextIndex);
    };

    const handleGuideFinish = () => {
        finishGuide();
    };

    const isLoginView = !userProfile && !isGuest;

    const [savedAccounts, setSavedAccounts] = useState([]);

    useEffect(() => {
        if (!isLoginView) return;

        let cancelled = false;
        (async () => {
            try {
                const list = await window.electronAPI.getAccounts();
                if (!cancelled) setSavedAccounts(Array.isArray(list) ? list : []);
            } catch (e) {
                if (!cancelled) setSavedAccounts([]);
            }
        })();

        return () => { cancelled = true; };
    }, [isLoginView]);

    const showAccountSwitcher = isLoginView && savedAccounts.length > 0;
    const isLanguageSelectionOpen = !isInitialLoading && appSettings.hasSelectedLanguage === false;
    const isAgreementModalOpen = !isInitialLoading && appSettings.hasSelectedLanguage === true && appSettings.hasAcceptedToS === false;
    const isThemeModeSelectionOpen =
        !isInitialLoading &&
        appSettings.hasSelectedLanguage === true &&
        appSettings.hasAcceptedToS === true &&
        appSettings.hasSelectedThemeMode === false;
    const isStartupModeSelectionOpen =
        !isInitialLoading &&
        appSettings.hasSelectedLanguage === true &&
        appSettings.hasAcceptedToS === true &&
        appSettings.hasSelectedThemeMode === true &&
        appSettings.hasSelectedStartupMode === false;
    const canAccessSkins = Boolean(userProfile) && !isGuest;
    const guideSteps = React.useMemo(() => getGuideSteps(guideMode, { canAccessSkins }), [guideMode, canAccessSkins]);
    const isGuidePromptBlockedBySetup =
        isInitialLoading ||
        isLoginView ||
        isLanguageSelectionOpen ||
        isAgreementModalOpen ||
        isThemeModeSelectionOpen ||
        isStartupModeSelectionOpen;
    const isCommandPaletteAvailable =
        !isGuidePromptBlockedBySetup &&
        !isGuideRunning &&
        guidePromptMode === null;
    const pageAnimationsEnabled = appSettings.pageAnimationsEnabled !== false;
    const pageAnimationPreset = typeof appSettings.pageAnimationPreset === 'string'
        ? appSettings.pageAnimationPreset
        : DEFAULT_PAGE_ANIMATION_PRESET;
    const activePageTransitionPreset = getPageTransitionPreset(pageAnimationPreset);
    const reduceMotion = appSettings.reduceMotion === true;
    const shouldAnimatePages = pageAnimationsEnabled && !prefersReducedMotion && !reduceMotion;

    // "Weniger Bewegung": eine Klasse am Wurzelelement schaltet per CSS alle Animationen ab.
    useEffect(() => {
        document.documentElement.classList.toggle('reduce-motion', reduceMotion);
    }, [reduceMotion]);

    // Experimentelles eckiges Theme.
    const blockyTheme = appSettings.blockyTheme === true;
    useEffect(() => {
        document.documentElement.classList.toggle('theme-blocky', blockyTheme);
    }, [blockyTheme]);

    // Tastatursteuerung: Fokusrahmen nur fuer Tastaturnutzer (nach Tab), nicht nach Mausklicks.
    // Enter/Leertaste loesen Elemente mit role="button" aus, die keine echten Buttons sind
    // (Instanzkarten usw.). Dazu ein paar globale Kuerzel, Uebersicht mit "?".
    const [showShortcuts, setShowShortcuts] = useState(false);
    useEffect(() => {
        const root = document.documentElement;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Tab') root.classList.add('keyboard-nav');
            const target = e.target as HTMLElement | null;
            const typing = !!target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

            if ((e.key === 'Enter' || e.key === ' ') && target && !typing
                && target.getAttribute('role') === 'button' && !['BUTTON', 'A'].includes(target.tagName)) {
                e.preventDefault();
                target.click();
                return;
            }
            if (typing) return;

            const mod = e.ctrlKey || e.metaKey;
            if (e.key === '?' || (e.shiftKey && e.key === '/')) {
                e.preventDefault();
                setShowShortcuts((v) => !v);
                return;
            }
            if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); handleHistoryNavigateRef.current?.('back'); return; }
            if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); handleHistoryNavigateRef.current?.('forward'); return; }
            if (mod && e.key === ',') { e.preventDefault(); startTransition(() => setCurrentView('settings')); return; }
            if (mod && /^[1-6]$/.test(e.key)) {
                const views = {
                    launcher: ['dashboard', 'library', 'search', 'skins', 'extensions', 'styling'],
                    server: ['server-dashboard', 'search', 'server-library', 'styling'],
                    client: ['open-client', 'skins', 'extensions', 'styling', 'mods']
                }[currentModeRef.current] || [];
                const view = views[Number(e.key) - 1];
                if (view) {
                    e.preventDefault();
                    startTransition(() => setCurrentView(view));
                }
            }
        };
        const onMouseDown = () => root.classList.remove('keyboard-nav');
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('mousedown', onMouseDown);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('mousedown', onMouseDown);
        };
    }, []);

    useEffect(() => {
        if (!isGuideRunning) {
            return;
        }

        const step = guideSteps[guideStepIndex];
        if (!step) {
            finishGuide();
            return;
        }

        if (step.mode && step.mode !== currentMode) {
            setCurrentMode(step.mode);
        }

        if (step.view && step.view !== currentView) {
            startTransition(() => {
                setCurrentView(step.view);
            });
        }
    }, [isGuideRunning, guideStepIndex, guideSteps, currentMode, currentView]);

    useEffect(() => {
        if (isGuidePromptBlockedBySetup || isGuideRunning || guidePromptMode !== null) {
            return;
        }

        if (!isGuideMode(currentMode)) {
            return;
        }

        const mode = currentMode;
        if (guidePromptShownThisSessionRef.current[mode]) {
            return;
        }

        const guidePromptPreferences = getGuidePromptPreferences();
        if (guidePromptPreferences[mode] === false) {
            return;
        }

        guidePromptShownThisSessionRef.current[mode] = true;
        setGuidePromptMode(mode);
        setGuidePromptDoNotShowAgain(false);
    }, [
        currentMode,
        isGuidePromptBlockedBySetup,
        isGuideRunning,
        guidePromptMode,
        appSettings
    ]);

    const renderCurrentPage = () => {
        if (currentMode === 'launcher') {
            if (currentView === 'dashboard') {
                return <Home onInstanceClick={handleInstanceClick} runningInstances={effectiveRunningInstances} isGuest={isGuest} userProfile={userProfile} activeDownloads={activeDownloads} onNavigateSearch={(category) => { setSearchCategory(category); setCurrentView('search'); }} />;
            }

            if (currentView === 'library') {
                return <Dashboard onInstanceClick={handleInstanceClick} runningInstances={effectiveRunningInstances} activeDownloads={activeDownloads} triggerCreate={triggerCreateInstance} onCreateHandled={() => setTriggerCreateInstance(false)} pendingImportCode={pendingModpackCode} onImportCodeHandled={() => setPendingModpackCode(null)} isGuest={isGuest} />;
            }

            if (currentView === 'search') {
                return <Search initialCategory={searchCategory} onCategoryConsumed={() => setSearchCategory(null)} />;
            }

            if (currentView === 'skins' && !isGuest) {
                return <Skins onLogout={handleLogout} onProfileUpdate={setUserProfile} />;
            }

            if (currentView === 'styling') {
                return <Styling />;
            }

            if (currentView === 'settings') {
                return <Settings mode="launcher" onRestartGuide={() => handleRestartGuide('launcher')} onClose={handleCloseSettingsOverlay} disableClose={isGuideRunning} />;
            }

            if (currentView === 'instance-details' && selectedInstance) {
                return <InstanceDetails instance={selectedInstance} onBack={handleBackToDashboard} runningInstances={effectiveRunningInstances} onInstanceUpdate={handleInstanceUpdate} isGuest={isGuest} openLogs={openLogsFor === selectedInstance.name} onLogsOpened={() => setOpenLogsFor(null)} openTab={openTabFor?.name === selectedInstance.name ? openTabFor.tab : null} onTabOpened={() => setOpenTabFor(null)} accentFromInstance={appSettings.accentFromInstance !== false} />;
            }

            if (currentView === 'extensions') {
                return <Extensions />;
            }

            if (currentView === 'status') {
                return <Status />;
            }
        }

        if (currentMode === 'server') {
            if (currentView === 'server-dashboard') {
                return <ServerDashboard onServerClick={handleServerClick} runningInstances={runningInstances} isGuest={isGuest} />;
            }

            if (currentView === 'server-details' && selectedServer) {
                return (
                    <ServerDetails
                        server={selectedServer}
                        onBack={handleBackToDashboard}
                        runningInstances={runningInstances}
                        onServerUpdate={handleServerUpdate}
                        isGuest={isGuest}
                    />
                );
            }

            if (currentView === 'search') {
                return <ServerSearch />;
            }

            if (currentView === 'styling') {
                return <Styling />;
            }

            if (currentView === 'server-library') {
                return <ServerLibrary />;
            }

            if (currentView === 'server-settings') {
                return <ServerSettings onRestartGuide={() => handleRestartGuide('server')} />;
            }
        }



        if (currentMode === 'client') {
            if (currentView === 'open-client') {
                return <Client />;
            }

            if (currentView === 'mods') {
                return (
                    <ClientMods
                        runningInstances={effectiveRunningInstances}
                        renderInstance={(instance, onBack, onInstanceUpdate) => (
                            <InstanceDetails
                                clientProfile
                                instance={instance}
                                onBack={onBack}
                                runningInstances={effectiveRunningInstances}
                                onInstanceUpdate={onInstanceUpdate}
                                isGuest={isGuest}
                                accentFromInstance={appSettings.accentFromInstance !== false}
                            />
                        )}
                    />
                );
            }

            if (currentView === 'skins' && !isGuest) {
                return <Skins onLogout={handleLogout} onProfileUpdate={setUserProfile} />;
            }

            if (currentView === 'extensions') {
                return <Extensions />;
            }

            if (currentView === 'styling') {
                return <Styling />;
            }

            if (currentView === 'settings') {
                return <Settings mode="client" onRestartGuide={() => handleRestartGuide('client')} onClose={handleCloseSettingsOverlay} disableClose={isGuideRunning} />;
            }
        }

        if (currentView === 'news') {
            return <News />;
        }

        if (currentView.startsWith('plugin-tab:')) {
            return <PluginTabContent viewId={currentView} />;
        }

        return (
            <Maintenance
                onBackHome={() => {
                    setCurrentMode('launcher');
                    setCurrentView('dashboard');
                }}
            />
        );
    };

    const currentPage = renderCurrentPage();
    const currentPageKey = [
        currentMode,
        currentView,
        selectedInstance?.name ?? '',
        selectedServer?.name ?? ''
    ].join(':');

    return (
        <ExtensionProvider>
            {showAccountSwitcher ? (
                <AccountSwitcher
                    accounts={savedAccounts}
                    isMaximized={isMaximized}
                    onAccountsChanged={setSavedAccounts}
                    onPicked={handleLoginSuccess}
                />
            ) : isLoginView ? (
                <React.Suspense fallback={
                    <div className="h-screen w-screen flex items-center justify-center bg-background">
                        <div className="w-10 h-10 border-2 border-primary/20 border-t-primary rounded-full animate-spin"></div>
                    </div>
                }>
                    <Login onLoginSuccess={handleLoginSuccess} onGuestMode={handleGuestMode} />
                </React.Suspense>
            ) : (
                <div className="flex flex-col h-screen w-screen overflow-hidden bg-background text-foreground font-sans selection:bg-primary/30 selection:text-foreground relative">

                    {theme?.bgMedia?.url && theme.bgMedia.url.trim() !== '' && (
                        <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden">
                            {theme.bgMedia.type === 'video' ? (
                                <BackgroundVideo
                                    src={`app-media:///${theme.bgMedia.url.replace(/\\/g, '/')}`}
                                    className="absolute inset-0 w-full h-full object-cover"
                                    style={{ transform: 'translateZ(0)' }}
                                />
                            ) : (
                                <img
                                    key={theme.bgMedia.url}
                                    src={`app-media:///${theme.bgMedia.url.replace(/\\/g, '/')}`}
                                    className="absolute inset-0 w-full h-full object-cover transition-opacity duration-700 opacity-100"
                                    alt=""
                                />
                            )}
                            <div
                                className="absolute inset-0 bg-background pointer-events-none"
                                style={{ opacity: theme.bgOverlay ?? 0.4 }}
                            />
                        </div>
                    )}

                    <TopBar
                        currentMode={currentMode}
                        onModeSelect={handleModeSelect}
                        {...topBarHistoryProps}
                        userProfile={userProfile}
                        onProfileUpdate={setUserProfile}
                        isGuest={isGuest}
                        isMaximized={isMaximized}
                        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
                        onNavigate={handleNavigate}
                        runningInstances={effectiveRunningInstances}
                        activeDownloads={activeDownloads}
                        appSettings={appSettings}
                        isCommandPaletteAvailable={isCommandPaletteAvailable}
                        onOpenActivity={handleOpenActivity}
                        onStopActivity={handleStopActivity}
                    />

                    <div className="flex flex-1 overflow-hidden relative z-10">
                        <AppSidebar
                            currentView={currentView}
                            setView={(view) => setCurrentView(view)}
                            currentMode={currentMode}
                            onLogout={handleLogout}
                            onInstanceClick={handleInstanceClick}
                            onCreateInstance={() => { setCurrentView('library'); setTriggerCreateInstance(true); }}
                            isGuest={isGuest}
                            isCollapsed={isSidebarCollapsed}
                            setIsCollapsed={setIsSidebarCollapsed}
                        />

                        <main className="flex-1 overflow-hidden flex flex-col relative">
                            {isPending && (
                                <div className="absolute top-0 left-0 w-full h-0.5 z-[100] overflow-hidden bg-muted">
                                    <div className="h-full bg-primary/60 animate-progress-fast"></div>
                                </div>
                            )}

                            <React.Suspense fallback={
                                <div className="flex-1 flex items-center justify-center">
                                    <div className="w-8 h-8 border-2 border-primary/20 border-t-primary rounded-full animate-spin"></div>
                                </div>
                            }>
                                <div className="page-transition-root flex-1 overflow-hidden">
                                    <AnimatePresence mode="wait" initial={false}>
                                        {currentPage && (
                                            <motion.div
                                                key={currentPageKey}
                                                className="page-transition-stage"
                                                data-page-animation={shouldAnimatePages ? pageAnimationPreset : 'none'}
                                                variants={activePageTransitionPreset.variants}
                                                initial={shouldAnimatePages ? 'initial' : false}
                                                animate="animate"
                                                exit={shouldAnimatePages ? 'exit' : undefined}
                                                transition={shouldAnimatePages ? {
                                                    duration: activePageTransitionPreset.duration,
                                                    ease: [0.22, 1, 0.36, 1]
                                                } : { duration: 0 }}
                                            >
                                                {currentPage}
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                </div>
                            </React.Suspense>
                        </main>
                    </div>

                    <UpdateNotification />
                </div>
            )}

            <CommandPalette
                open={isCommandPaletteOpen}
                onOpenChange={setIsCommandPaletteOpen}
                onNavigate={handleNavigate}
                onModeSelect={handleModeSelect}
                currentMode={currentMode}
                isAvailable={isCommandPaletteAvailable}
                canAccessSkins={canAccessSkins}
            />

            {appVersion && (
                <div className="absolute bottom-1 left-1 z-[9999] text-muted-foreground font-mono text-[10px] opacity-30 pointer-events-none select-none">
                    v{appVersion}
                </div>
            )}

            {/* Die Kontoauswahl bringt ihre eigenen Fenstersteuerungen mit. */}
            {!userProfile && !isGuest && !showAccountSwitcher && (
                <WindowControls isMaximized={isMaximized} className="fixed top-4 right-4 z-[10001] rounded-xl border border-border bg-popover/80 p-1 backdrop-blur-md" />
            )}

            <ExtensionSlot name="app.overlay" className="absolute inset-0 pointer-events-none z-[9999] *:pointer-events-auto" />

            <CrashModal
                isOpen={isCrashModalOpen}
                onClose={() => setIsCrashModalOpen(false)}
                crashData={crashData}
                onFixApplied={() => {
                    console.log('[App] Fix applied, user may retry launch');
                }}
                onOpenInstance={openInstanceTab}
            />

            {showShortcuts && <KeyboardShortcutsModal onClose={() => setShowShortcuts(false)} />}

            <ModIssuesModal
                data={modIssues}
                onClose={() => setModIssues(null)}
                onOpenInstance={openInstanceTab}
            />

            <JavaRequiredModal
                isOpen={Boolean(javaRequirement)}
                requiredVersion={javaRequirement?.requiredVersion || 25}
                minecraftVersion={javaRequirement?.minecraftVersion || 'unknown'}
                instanceName={javaRequirement?.instanceName}
                isInstalling={isInstallingRequiredJava}
                installError={requiredJavaInstallError}
                onInstall={handleInstallRequiredJava}
                onClose={handleCloseJavaRequiredModal}
            />

            {isInitialLoading && <LoadingOverlay message="Starting..." />}

            {!isInitialLoading && appSettings.hasSelectedLanguage === false && (
                <React.Suspense fallback={null}>
                    <LanguageSelectionModal onSelect={handleLanguageSelect} />
                </React.Suspense>
            )}

            {!isInitialLoading && appSettings.hasSelectedLanguage === true && appSettings.hasAcceptedToS === false && (
                <React.Suspense fallback={null}>
                    <AgreementModal
                        onAccept={handleAcceptAgreement}
                        onDecline={handleDeclineAgreement}
                    />
                </React.Suspense>
            )}

            {isThemeModeSelectionOpen && (
                <React.Suspense fallback={null}>
                    <ThemeModeSelectionModal onSelect={handleThemeModeSelect} />
                </React.Suspense>
            )}

            {isStartupModeSelectionOpen && (
                <React.Suspense fallback={null}>
                    <StartupModeSelectionModal
                        onSelect={handleStartupModeSelect}
                        canAccessSkins={canAccessSkins}
                    />
                </React.Suspense>
            )}

            {guidePromptMode && (
                <React.Suspense fallback={null}>
                    <GuidePromptModal
                        mode={guidePromptMode}
                        doNotShowAgain={guidePromptDoNotShowAgain}
                        onDoNotShowAgainChange={setGuidePromptDoNotShowAgain}
                        onStart={handleGuidePromptStart}
                        onSkip={handleGuidePromptSkip}
                    />
                </React.Suspense>
            )}

            {isGuideRunning && guideSteps.length > 0 && (
                <React.Suspense fallback={null}>
                    <GuideOverlay
                        steps={guideSteps}
                        stepIndex={guideStepIndex}
                        onPrevious={handleGuidePrevious}
                        onNext={handleGuideNext}
                        onFinish={handleGuideFinish}
                        onSkip={handleGuideFinish}
                    />
                </React.Suspense>
            )}

            <CloudOverlays />

        </ExtensionProvider>
    );
}

export default function AppWithBoundary() {
    return (
        <ErrorBoundary>
            <App />
        </ErrorBoundary>
    );
}
