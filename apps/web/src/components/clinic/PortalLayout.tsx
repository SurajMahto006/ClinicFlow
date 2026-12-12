import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Activity, LogOut, Menu, X } from 'lucide-react';
import { Link, NavLink } from 'react-router-dom';
import { cn } from '../../lib/cn';
import { getTodayIstDateString, formatIstDate } from '../../lib/timezone';
import { Avatar } from './Avatar';
import { Button } from '../ui/Button';

export interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
}

export interface PortalLayoutProps {
  roleLabel: string;
  userName: string;
  userSubtitle?: string;
  homeTo: string;
  profileTo: string;
  navItems: readonly NavItem[];
  onLogout: () => void;
  isLoggingOut?: boolean;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export function PortalLayout({
  roleLabel,
  userName,
  userSubtitle,
  homeTo,
  profileTo,
  navItems,
  onLogout,
  isLoggingOut = false,
  maxWidthClass = 'max-w-[1380px]',
  children,
}: PortalLayoutProps): React.ReactElement {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const todayIstLabel = formatIstDate(getTodayIstDateString());

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-full focus:bg-primary focus:text-on-primary focus:font-label focus:text-label-md focus:shadow-lg"
      >
        Skip to main content
      </a>
      {/* Top Pill Navigation Header (Stitch Pattern) */}
      <header className="w-full px-4 lg:px-8 py-4 sticky top-0 z-30 bg-background/95 backdrop-blur-xs border-b border-outline-variant/60">
        <div className={cn(maxWidthClass, 'mx-auto flex items-center justify-between gap-4')}>
          <Link
            to={homeTo}
            className="flex items-center gap-2.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-full"
          >
            <span className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center">
              <Activity className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="flex flex-col leading-none">
              <span className="font-headline text-headline-sm text-on-surface">ClinicFlow</span>
              <span className="text-[11px] font-label text-outline">{roleLabel}</span>
            </div>
          </Link>

          {/* Centered Black Pill Nav (Desktop) */}
          <nav
            aria-label={`${roleLabel} navigation`}
            className="hidden lg:flex items-center gap-1 p-1.5 rounded-full bg-primary text-on-primary shadow-sm"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex items-center gap-2 px-4 py-2 rounded-full font-label text-label-md transition-colors duration-120',
                      isActive
                        ? 'bg-surface text-on-surface'
                        : 'text-on-primary/75 hover:text-on-primary',
                    )
                  }
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          {/* Right Controls */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden xl:flex items-center px-3.5 py-2 rounded-full bg-surface border border-outline-variant">
              <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                {todayIstLabel} • IST
              </span>
            </div>

            <Link
              to={profileTo}
              className="hidden sm:flex items-center gap-2.5 pl-1.5 pr-3.5 py-1.5 rounded-full bg-surface border border-outline-variant hover:bg-surface-container-low transition-colors duration-120"
            >
              <Avatar name={userName} size="sm" tone="blue" />
              <div className="flex flex-col leading-tight">
                <span className="font-label text-label-md text-on-surface max-w-[140px] truncate">
                  {userName}
                </span>
                {userSubtitle ? (
                  <span className="text-label-sm text-outline max-w-[140px] truncate">
                    {userSubtitle}
                  </span>
                ) : null}
              </div>
            </Link>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoggingOut}
              onClick={onLogout}
              aria-label="Sign out"
              className="hidden sm:inline-flex"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isLoggingOut ? 'Signing out...' : 'Sign out'}</span>
            </Button>

            <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
              <DialogPrimitive.Trigger asChild>
                <button
                  type="button"
                  aria-label="Open navigation menu"
                  className="lg:hidden w-10 h-10 rounded-full bg-primary text-on-primary flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Menu className="w-4 h-4" aria-hidden="true" />
                </button>
              </DialogPrimitive.Trigger>
              <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-on-surface/40" />
                <DialogPrimitive.Content
                  aria-label="Mobile navigation drawer"
                  className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-surface border-r border-outline-variant p-5 flex flex-col justify-between shadow-xl focus:outline-none"
                >
                  <div className="flex flex-col gap-6">
                    <div className="flex items-center justify-between">
                      <DialogPrimitive.Title className="font-headline text-headline-sm text-on-surface">
                        ClinicFlow
                      </DialogPrimitive.Title>
                      <DialogPrimitive.Close
                        aria-label="Close navigation menu"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low cursor-pointer"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </DialogPrimitive.Close>
                    </div>
                    <DialogPrimitive.Description className="sr-only">
                      Navigate between ClinicFlow {roleLabel} views.
                    </DialogPrimitive.Description>

                    <div className="flex items-center gap-3 p-3 rounded-[12px] bg-surface-container-low border border-outline-variant">
                      <Avatar name={userName} size="md" tone="blue" />
                      <div className="min-w-0">
                        <p className="font-label text-label-md text-on-surface truncate">
                          {userName}
                        </p>
                        <p className="text-label-sm text-outline truncate">
                          {userSubtitle ?? roleLabel}
                        </p>
                      </div>
                    </div>

                    <nav aria-label={`Mobile ${roleLabel} navigation`} className="flex flex-col gap-1">
                      {navItems.map((item) => {
                        const Icon = item.icon;
                        return (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            end={item.end}
                            onClick={() => setMobileOpen(false)}
                            className={({ isActive }) =>
                              cn(
                                'flex items-center gap-3 px-4 py-2.5 rounded-full font-label text-label-md transition-colors duration-120',
                                isActive
                                  ? 'bg-primary text-on-primary'
                                  : 'text-on-surface-variant hover:bg-surface-container-low',
                              )
                            }
                          >
                            <Icon className="w-4 h-4" aria-hidden="true" />
                            <span>{item.label}</span>
                          </NavLink>
                        );
                      })}
                    </nav>
                  </div>

                  <div className="pt-4 border-t border-outline-variant flex flex-col gap-3">
                    <p className="font-mono text-mono-sm text-outline text-center">
                      Asia/Kolkata (IST)
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isLoggingOut}
                      onClick={() => {
                        setMobileOpen(false);
                        onLogout();
                      }}
                    >
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                      <span>{isLoggingOut ? 'Signing out...' : 'Sign out'}</span>
                    </Button>
                  </div>
                </DialogPrimitive.Content>
              </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
          </div>
        </div>
      </header>

      <div id="main-content" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        {children}
      </div>

      <footer className="py-4 px-4 border-t border-outline-variant/60 text-center">
        <p className="text-body-sm text-outline">
          ClinicFlow Healthcare Platform • Mon–Sat, 09:00 AM–05:00 PM • Clinic Timezone: Asia/Kolkata (IST)
        </p>
      </footer>
    </div>
  );
}
