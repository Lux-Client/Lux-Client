import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { isFeatureEnabled } from '../config/featureFlags';
import ExtensionSlot from './Extensions/ExtensionSlot';
import { useExtensions } from '../context/ExtensionContext';
import PlayerHead from './PlayerHead';
import AccountHead from './AccountHead';
import { cacheAccountSkin } from '../utils/accountSkinCache';
import WindowControls from './WindowControls';
import CloudTransferPanel from './cloud/CloudTransferPanel';
import NotificationBell from './cloud/NotificationBell';
import { useLuxAccount } from '../context/LuxAccountContext';
import { useNotification } from '../context/NotificationContext';
import { cn } from '../lib/utils';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Separator } from './ui/separator';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from './ui/tooltip';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel, DropdownMenuGroup
} from './ui/dropdown-menu';
import {
  Search, ChevronDown, ChevronLeft, ChevronRight, Newspaper, Rocket,
  Download, Gamepad2, Server, UserPlus, Trash2, LogOut,
  UserCircle2, Cloud as CloudIcon
} from 'lucide-react';

type TopBarProps = {
  currentMode: any;
  onModeSelect: any;
  canNavigateBack: boolean;
  canNavigateForward: boolean;
  onNavigateBack: () => void;
  onNavigateForward: () => void;
  userProfile: any;
  onProfileUpdate: any;
  isGuest: any;
  isMaximized: any;
  onOpenCommandPalette: any;
  onNavigate: any;
  runningInstances: any;
  activeDownloads: any;
  appSettings: any;
  isCommandPaletteAvailable: boolean;
  onOpenActivity?: (name: string) => void;
  onStopActivity?: (name: string) => void;
};

function TopBar({
  currentMode,
  onModeSelect,
  canNavigateBack,
  canNavigateForward,
  onNavigateBack,
  onNavigateForward,
  userProfile,
  onProfileUpdate,
  isGuest,
  isMaximized,
  onOpenCommandPalette,
  onNavigate,
  runningInstances,
  activeDownloads,
  appSettings,
  isCommandPaletteAvailable,
  onOpenActivity,
  onStopActivity
}: TopBarProps) {
  const { t } = useTranslation();
  const luxAccount = useLuxAccount();
  const extensions = useExtensions();
  const searchPosition = (extensions && extensions.headerLayout && extensions.headerLayout.search) || 'center';
  const [accounts, setAccounts] = useState([]);
  const [liveSkin, setLiveSkin] = useState(null);

  useEffect(() => {
    if (userProfile?.access_token) {
      if (userProfile.skinUrl) {
        setLiveSkin(userProfile.skinUrl);
      } else {
        loadLiveSkin();
      }
    } else {
      setLiveSkin(null);
    }
  }, [userProfile]);

  // Keep the active account's skin so its head stays right after switching away.
  useEffect(() => {
    if (liveSkin && userProfile?.uuid) cacheAccountSkin(userProfile.uuid, liveSkin);
  }, [liveSkin, userProfile?.uuid]);

  const loadLiveSkin = async () => {
    if (!userProfile?.access_token) return;
    try {
      const res = await window.electronAPI.getCurrentSkin(userProfile.access_token);
      if (res.success && res.url) {
        setLiveSkin(res.url);
        if (onProfileUpdate) {
          onProfileUpdate({ ...userProfile, skinUrl: res.url });
        }
      }
    } catch (e) { }
  };

  const loadAccounts = async () => {
    const accs = await window.electronAPI.getAccounts();
    setAccounts(accs || []);
  };

  const handleSwitch = async (uuid) => {
    const res = await window.electronAPI.switchAccount(uuid);
    if (res.success) {
      if (window.electronAPI.validateSession) {
        const val = await window.electronAPI.validateSession();
        if (val.success) {
          const profile = await window.electronAPI.getProfile();
          onProfileUpdate(profile);
        } else {
          onProfileUpdate(null);
        }
      } else {
        onProfileUpdate(res.profile);
      }
    }
  };

  const { addNotification } = useNotification();

  const handleAddAccount = async () => {
    try {
      const res = await window.electronAPI.login();
      if (res?.success) {
        // login() liefert nur Name + UUID; das volle Profil enthaelt den Token fuer den Skin-Kopf.
        const fullProfile = await window.electronAPI.getProfile().catch(() => null);
        onProfileUpdate(fullProfile?.uuid === res.profile?.uuid ? fullProfile : res.profile);
      } else {
        addNotification(res?.error || t('login.failed'), 'error');
      }
    } catch (e) {
      addNotification(e?.message || t('login.failed'), 'error');
    }
  };

  const handleMinecraftLogout = async () => {
    try {
      await window.electronAPI.logout();
    } catch (e) {
      console.error('[TopBar] Minecraft logout failed:', e);
    }
    onProfileUpdate(null);
  };

  const handleRemove = async (uuid) => {
    const res = await window.electronAPI.removeAccount(uuid);
    if (res.success) {
      if (res.loggedOut) {
        onProfileUpdate(null);
      } else {
        loadAccounts();
      }
    }
  };

  const runningCount = Object.keys(runningInstances).filter(k => runningInstances[k] === 'running').length;
  const activeDownloadEntries = Object.entries(activeDownloads);
  const activeDownloadCount = activeDownloadEntries.length;

  // Everything the status pill can show: running/starting/installing instances and servers,
  // plus installs that only report download progress so far.
  const activityEntries = (() => {
    const map = new Map<string, { name: string; status: string; progress: number | null }>();
    for (const [name, status] of Object.entries(runningInstances || {})) {
      if (!status || status === 'stopped') continue;
      map.set(name, { name, status: String(status), progress: null });
    }
    for (const [name, data] of activeDownloadEntries as [string, any][]) {
      const existing = map.get(name);
      const progress = Number.isFinite(Number(data?.progress)) ? Number(data.progress) : null;
      if (existing) existing.progress = progress;
      else map.set(name, { name, status: 'installing', progress });
    }
    const order = { running: 0, launching: 1, starting: 1, installing: 2 };
    return [...map.values()].sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || a.name.localeCompare(b.name));
  })();
  const busyCount = activityEntries.filter(e => e.status !== 'running').length;

  const activityLabel = (status: string) => {
    switch (status) {
      case 'running': return t('common.running', 'Running');
      case 'launching':
      case 'starting': return t('common.starting', 'Starting...');
      case 'installing': return t('common.installing', 'Installing...');
      case 'stopping': return t('common.stopping', 'Stopping...');
      case 'error': return t('common.error', 'Error');
      default: return status;
    }
  };

  const pillText = runningCount > 0
    ? `${runningCount} ${t('common.running')}`
    : busyCount > 0
      ? activityLabel(activityEntries.find(e => e.status !== 'running')?.status || 'installing')
      : t('common.idle');
  const isClientPageEnabled = isFeatureEnabled('openClientPage');
  const modeButtons = [
    {
      value: 'launcher',
      label: t('common.launcher', 'Launcher'),
      icon: Rocket
    },
    {
      value: 'server',
      label: t('common.server', 'Server'),
      icon: Server
    },
    ...(isClientPageEnabled ? [{
      value: 'client',
      label: t('common.client', 'Client'),
      icon: Gamepad2
    }] : [])
  ];

  const searchButton = (
    <Button
      variant="outline"
      size="sm"
      className="h-10 w-full max-w-[280px] min-w-0 gap-2 rounded-xl border-border/50 bg-background/50 px-2 lg:px-4 text-sm text-muted-foreground justify-start"
      onClick={onOpenCommandPalette}
      disabled={!isCommandPaletteAvailable}
    >
      <Search className="h-4 w-4 shrink-0" />
      <span className="hidden md:inline truncate">{t('dashboard.search_placeholder', 'Search...')}</span>
      <kbd className="hidden lg:inline-flex ml-auto pointer-events-none h-6 select-none items-center gap-1 rounded-md border border-border bg-muted px-2 font-mono text-[11px] font-medium text-muted-foreground">
        Ctrl+K
      </kbd>
    </Button>
  );

  return (
    <div className="h-16 w-full titlebar flex items-center gap-2 px-3 lg:px-5 border-b border-border bg-background/80 backdrop-blur-md flex-none relative z-[60]">
      <div className="flex items-center gap-1.5 lg:gap-2.5 shrink-0">
        <ExtensionSlot name="header.left" className="flex min-w-0 items-center gap-2 overflow-hidden no-drag" />
        <div className="w-10 h-10 bg-primary/15 rounded-xl flex items-center justify-center text-primary font-bold text-base border border-primary/20 overflow-hidden">
          <img src="./icon.png" alt="Lux Launcher" className="w-full h-full object-cover" />
        </div>

        <>
          <TooltipProvider>
            <div className="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 rounded-lg"
                    aria-label={t('common.back', 'Back')}
                    onClick={onNavigateBack}
                    disabled={!canNavigateBack}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p>{t('common.back', 'Back')}</p>
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 rounded-lg"
                    aria-label={t('common.forward', 'Forward')}
                    onClick={onNavigateForward}
                    disabled={!canNavigateForward}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p>{t('common.forward', 'Forward')}</p>
                </TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>

          <TooltipProvider>
            <div data-guide-id="mode-switcher">
              <ToggleGroup
                type="single"
                value={currentMode}
                onValueChange={(value) => value && onModeSelect(value)}
                className="gap-1"
              >
                {modeButtons.map(({ value, label, icon: Icon }) => (
                  <Tooltip key={value}>
                    <TooltipTrigger asChild>
                      <ToggleGroupItem
                        value={value}
                        aria-label={label}
                        data-guide-id={`mode-switch-${value}`}
                        className={cn(
                          "h-8 w-8 rounded-lg px-0",
                          currentMode === value
                            ? "bg-muted text-foreground shadow-sm hover:bg-muted hover:text-foreground"
                            : "text-muted-foreground"
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </ToggleGroupItem>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      <p>{label}</p>
                    </TooltipContent>
                  </Tooltip>
                ))}
              </ToggleGroup>
            </div>
          </TooltipProvider>

          <Button
            variant="ghost"
            size="sm"
            className="h-10 gap-2.5 rounded-xl px-2 lg:px-3.5 text-sm font-semibold text-muted-foreground hidden sm:flex"
            onClick={() => onNavigate('news')}
          >
            <Newspaper className="h-4 w-4" />
            <span className="hidden lg:inline">{t('common.news', 'News')}</span>
          </Button>
        </>

        {searchPosition === 'left' && searchButton}
      </div>

      {/* Kein no-drag auf diesen drei Behaeltern: der mittlere ist flex-1 und damit so
          breit wie die ganze Leiste. Ihn als "nicht ziehbar" zu markieren nahm dem
          Fenster jeden Griff ausser den paar Pixeln ueber und unter den Knoepfen -- und
          die verschwinden, sobald eine Erweiterung ein hohes Element einhaengt. Was
          angeklickt werden soll, meldet sich selbst ab (siehe .titlebar in index.css). */}
      <div className="flex flex-1 min-w-0 items-center justify-center gap-2">
        {searchPosition === 'center' && searchButton}
        <ExtensionSlot name="header.center" className="flex min-w-0 items-center gap-2 overflow-hidden no-drag" />
      </div>

      <div className="flex items-center justify-end gap-1.5 lg:gap-2 shrink-0">
        {searchPosition === 'right' && searchButton}
        <ExtensionSlot name="header.right" className="hidden sm:flex min-w-0 items-center gap-2 overflow-hidden no-drag" />

        {activeDownloadCount > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-10 gap-2 rounded-xl px-3 text-sm">
                <Download className="h-4 w-4 text-primary animate-pulse" />
                <span className="tabular-nums">
                  {Math.round(activeDownloadEntries.reduce((t, [, d]) => t + ((d as any)?.progress || 0), 0) / activeDownloadCount)}%
                </span>
                {activeDownloadCount > 1 && (
                  <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">{activeDownloadCount}</Badge>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="text-[10px] uppercase tracking-wider">{t('common.downloads')}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {activeDownloadEntries.map(([name, data]: [string, any]) => (
                <div key={name} className="px-2 py-1.5 space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium truncate pr-2">{name}</span>
                    <span className="text-primary font-mono text-[10px]">{data.progress}%</span>
                  </div>
                  <div className="h-1 w-full bg-muted rounded-full overflow-hidden">
                    <div className="h-full bg-primary transition-all duration-300 rounded-full" style={{ width: `${data.progress}%` }} />
                  </div>
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-10 gap-2 rounded-xl px-2 lg:px-3 text-sm hidden sm:flex"
              title={t('topbar.activity_hint', 'Show what is running')}
            >
              <div className={cn(
                'w-1.5 h-1.5 rounded-full shrink-0',
                runningCount > 0 ? 'bg-green-500 animate-pulse' : busyCount > 0 ? 'bg-amber-400 animate-pulse' : 'bg-muted-foreground/50'
              )} />
              <span className="text-muted-foreground hidden lg:inline">{pillText}</span>
              <ChevronDown className="h-3 w-3 text-muted-foreground/70 hidden lg:inline" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuLabel className="text-[10px] uppercase tracking-wider">{t('topbar.activity', 'Activity')}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {activityEntries.length === 0 ? (
              <div className="px-2 py-3 text-xs text-muted-foreground">
                {t('topbar.activity_empty', 'Nothing is running or installing right now.')}
              </div>
            ) : (
              activityEntries.map((entry) => (
                <DropdownMenuItem
                  key={entry.name}
                  className="flex-col items-stretch gap-1 py-2 cursor-pointer"
                  onSelect={() => onOpenActivity?.(entry.name)}
                >
                  <div className="flex items-center gap-2">
                    <div className={cn(
                      'w-1.5 h-1.5 rounded-full shrink-0',
                      entry.status === 'running' ? 'bg-green-500' : entry.status === 'error' ? 'bg-red-500' : 'bg-amber-400 animate-pulse'
                    )} />
                    <span className="flex-1 min-w-0 truncate text-sm font-medium">{entry.name}</span>
                    <span className="text-[11px] text-muted-foreground shrink-0">
                      {activityLabel(entry.status)}{entry.progress !== null && entry.status === 'installing' ? ` ${entry.progress}%` : ''}
                    </span>
                    {entry.status === 'running' && onStopActivity && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px] text-destructive hover:text-destructive"
                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onStopActivity(entry.name); }}
                      >
                        {t('common.stop', 'Stop')}
                      </Button>
                    )}
                  </div>
                  {entry.status === 'installing' && entry.progress !== null && (
                    <div className="h-1 w-full bg-muted rounded-full overflow-hidden">
                      <div className="h-full bg-primary transition-all duration-300 rounded-full" style={{ width: `${entry.progress}%` }} />
                    </div>
                  )}
                  <span className="text-[11px] text-muted-foreground">
                    {entry.status === 'running'
                      ? t('topbar.activity_open_console', 'Click to open the instance and its live log')
                      : t('topbar.activity_open_progress', 'Click to follow the progress in the log')}
                  </span>
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <Separator orientation="vertical" className="h-6" />

        <DropdownMenu onOpenChange={(open) => open && loadAccounts()}>
          <DropdownMenuTrigger asChild>
            <button className="flex h-10 items-center gap-1.5 lg:gap-2 rounded-xl px-1.5 lg:px-2.5 py-1.5 hover:bg-accent transition-colors">
              {userProfile ? (
                <>
                  <PlayerHead
                    src={liveSkin}
                    uuid={userProfile?.uuid}
                    name={userProfile?.name}
                    size={28}
                    className="rounded-md shrink-0"
                  />
                  <span className="hidden max-w-[96px] truncate text-sm font-medium text-foreground lg:inline">
                    {userProfile?.name}
                  </span>
                </>
              ) : (
                <div className="flex h-7 w-7 items-center justify-center rounded-md bg-muted shrink-0">
                  <UserPlus className="h-4 w-4 text-muted-foreground" />
                </div>
              )}
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0 hidden sm:block" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {userProfile && (
              <>
                <DropdownMenuLabel>
                  <div className="flex items-center gap-2">
                    <PlayerHead
                      src={liveSkin}
                      uuid={userProfile?.uuid}
                      name={userProfile?.name}
                      size={32}
                      className="rounded-md"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold truncate text-sm">{userProfile?.name}</div>
                      <div className="text-[10px] text-muted-foreground">{userProfile?.type || 'Online'}</div>
                    </div>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
                {t('common.accounts', 'Accounts')}
              </DropdownMenuLabel>
              {accounts.filter(a => a.uuid !== userProfile?.uuid).map(acc => (
                <DropdownMenuItem key={acc.uuid} className="flex items-center justify-between group/acc">
                  <div className="flex items-center gap-2 min-w-0 flex-1" onClick={() => handleSwitch(acc.uuid)}>
                    <AccountHead uuid={acc.uuid} name={acc.name} size={20} className="rounded-sm" />
                    <span className="truncate text-xs">{acc.name}</span>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleRemove(acc.uuid); }}
                    className="opacity-0 group-hover/acc:opacity-100 p-0.5 hover:text-destructive transition-all"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onClick={handleAddAccount} className="text-primary">
                <UserPlus className="h-4 w-4 mr-2" />
                {t('common.add_account', 'Add Account')}
              </DropdownMenuItem>
              {userProfile && (
                <DropdownMenuItem onClick={handleMinecraftLogout}>
                  <LogOut className="h-4 w-4 mr-2" />
                  {t('common.logout_minecraft', 'Sign out of Minecraft')}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>

            <DropdownMenuSeparator />

            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
                {t('common.lux_account', 'Lux Account')}
              </DropdownMenuLabel>

              {luxAccount?.loggedIn ? (
                <>
                  <DropdownMenuItem
                    onClick={() => {
                      onNavigate('settings');
                      setTimeout(() => window.dispatchEvent(
                        new CustomEvent('lux:open-settings-category', { detail: { category: 'account' } })
                      ), 60);
                    }}
                    className="flex items-center gap-2"
                  >
                    {luxAccount.user?.avatar ? (
                      <img
                        src={luxAccount.user.avatar}
                        alt=""
                        className="h-5 w-5 rounded-full object-cover shrink-0"
                      />
                    ) : (
                      <UserCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-xs">{luxAccount.user?.username}</span>
                    {luxAccount.quota && luxAccount.quota.quotaBytes > 0 && (
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {Math.round((luxAccount.quota.usedBytes / luxAccount.quota.quotaBytes) * 100)}%
                      </span>
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => luxAccount.signOut()}
                    className="text-xs text-muted-foreground"
                  >
                    <LogOut className="h-3.5 w-3.5 mr-2" />
                    {t('common.lux_sign_out', 'Sign out of Lux')}
                  </DropdownMenuItem>
                </>
              ) : (
                <DropdownMenuItem
                  onClick={() => luxAccount?.signIn()}
                  disabled={Boolean(luxAccount?.signingIn)}
                  className="text-primary"
                >
                  <CloudIcon className="h-4 w-4 mr-2" />
                  {luxAccount?.signingIn
                    ? t('common.lux_signing_in', 'Waiting for the browser...')
                    : t('common.lux_sign_in', 'Sign in with Lux')}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <Separator orientation="vertical" className="h-5" />
        <NotificationBell />
        <CloudTransferPanel />

        <WindowControls isMaximized={isMaximized} />
      </div>

    </div>
  );
}

export default TopBar;
