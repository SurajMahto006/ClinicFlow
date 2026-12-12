import * as React from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { cn } from '../../lib/cn';

const SCHEDULE_TABS = [
  { to: '/doctor/schedule', label: 'Weekly Hours', end: true },
  { to: '/doctor/schedule/exceptions', label: 'Exceptions', end: false },
  { to: '/doctor/schedule/holidays', label: 'Holidays & Blocks', end: false },
] as const;

export function DoctorScheduleLayout(): React.ReactElement {
  return (
    <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg text-on-surface">My Schedule</h1>
          <p className="text-body-md text-on-surface-variant">
            Monday – Saturday clinic hours (09:00 AM – 05:00 PM) • 30-minute intervals in Asia/Kolkata (IST)
          </p>
        </div>

        <nav
          aria-label="Schedule sections"
          className="inline-flex flex-wrap p-1 rounded-full bg-surface-container-low border border-outline-variant"
        >
          {SCHEDULE_TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                cn(
                  'px-4 py-1.5 rounded-full font-label text-label-md transition-colors duration-120',
                  isActive
                    ? 'bg-primary text-on-primary'
                    : 'text-on-surface-variant hover:text-on-surface',
                )
              }
            >
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </div>

      <Outlet />
    </main>
  );
}
