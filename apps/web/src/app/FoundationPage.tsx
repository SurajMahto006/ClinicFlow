import { useQuery } from '@tanstack/react-query';
import { fetchApiHealth } from '../lib/apiClient';

export function FoundationPage() {
  const healthQuery = useQuery({
    queryKey: ['api-health'],
    queryFn: ({ signal }) => fetchApiHealth(signal),
    retry: false,
  });

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs">
      <h1 className="text-xl font-semibold text-slate-900">
        ClinicFlow Engineering Foundation
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        Milestone 1 workspace initialized. Patient and doctor workflows will be added in
        subsequent milestones.
      </p>

      <div className="mt-4 rounded-md border border-slate-100 bg-slate-50 p-4 text-sm">
        <span className="font-medium text-slate-700">API Status: </span>
        {healthQuery.isLoading && <span className="text-slate-500">Checking...</span>}
        {healthQuery.isSuccess && (
          <span className="font-medium text-emerald-700">
            {healthQuery.data.status} ({healthQuery.data.service})
          </span>
        )}
        {healthQuery.isError && (
          <span className="font-medium text-amber-700">Unavailable</span>
        )}
      </div>
    </section>
  );
}
