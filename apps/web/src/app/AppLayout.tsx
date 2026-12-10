import { Outlet } from 'react-router-dom';
import { CLINIC_TIMEZONE } from '@clinicflow/shared';

export function AppLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <span className="text-lg font-semibold tracking-tight text-slate-900">
            ClinicFlow
          </span>
          <span className="text-xs font-medium text-slate-500">
            Clinic Timezone: {CLINIC_TIMEZONE}
          </span>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
