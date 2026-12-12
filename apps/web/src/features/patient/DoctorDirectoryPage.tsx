import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, SearchX, Stethoscope } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../components/clinic/Avatar';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { Input } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import { listActiveDoctors, patientKeys } from './patientApi';

export function DoctorDirectoryPage(): React.ReactElement {
  const [searchTerm, setSearchTerm] = React.useState('');

  const doctorsQuery = useQuery({
    queryKey: patientKeys.doctors,
    queryFn: ({ signal }) => listActiveDoctors(signal),
  });

  const doctors = doctorsQuery.data ?? [];
  const normalizedQuery = searchTerm.trim().toLowerCase();

  const filteredDoctors = React.useMemo(() => {
    if (!normalizedQuery) {
      return doctors;
    }
    return doctors.filter((doc) => {
      const searchable = [
        doc.fullName,
        doc.specialization,
        doc.qualifications ?? '',
        doc.bio ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return searchable.includes(normalizedQuery);
    });
  }, [doctors, normalizedQuery]);

  return (
    <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 lg:px-8 py-8 flex flex-col gap-6">
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Find a Doctor
          </h1>
          <p className="text-body-md text-on-surface-variant">
            Select a clinic physician to view their 30-minute availability in Asia/Kolkata (IST).
          </p>
        </div>

        <label className="w-full sm:w-80">
          <span className="sr-only">Search doctors</span>
          <div className="relative flex items-center">
            <span aria-hidden="true" className="absolute left-4 text-outline pointer-events-none">
              <Search className="w-4 h-4" />
            </span>
            <Input
              type="search"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Search by name or specialization..."
              className="rounded-full pl-10 pr-4"
            />
          </div>
        </label>
      </section>

      {doctorsQuery.isLoading ? (
        <section
          aria-label="Loading doctors"
          className="grid grid-cols-1 md:grid-cols-2 gap-6"
        >
          {[0, 1, 2, 3].map((item) => (
            <Card key={item} className="p-6 flex flex-col gap-5">
              <div className="flex items-center gap-4">
                <Skeleton className="w-16 h-16 rounded-full" />
                <div className="flex-1 flex flex-col gap-2">
                  <Skeleton className="h-5 w-48" />
                  <Skeleton className="h-4 w-32" />
                </div>
              </div>
              <Skeleton className="h-10 w-full" />
            </Card>
          ))}
        </section>
      ) : doctorsQuery.isError ? (
        <Alert tone="error" title="Unable to load clinic doctors">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {doctorsQuery.error instanceof ApiClientError
                ? doctorsQuery.error.message
                : 'Please check your connection and try again.'}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void doctorsQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        </Alert>
      ) : doctors.length === 0 ? (
        <EmptyState
          icon={Stethoscope}
          title="No active clinic doctors available"
          description="Clinic administrators have not published active doctor profiles yet."
        />
      ) : filteredDoctors.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title="No doctors match your search"
          description="Clear the search field to view all clinic doctors."
          action={
            <Button variant="outline" onClick={() => setSearchTerm('')}>
              Clear search
            </Button>
          }
        />
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          {filteredDoctors.map((doctor) => (
            <Card
              key={doctor.id}
              as="article"
              className="h-full p-6 flex flex-col justify-between gap-5"
            >
              <div className="flex flex-col gap-3">
                <header className="flex items-center gap-4">
                  <Avatar name={doctor.fullName} size="xl" tone="blue" />
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <h2 className="font-title text-title-md text-on-surface truncate">
                      {doctor.fullName}
                    </h2>
                    <p className="text-body-sm text-on-surface-variant">
                      {doctor.specialization}
                    </p>
                    {doctor.qualifications ? (
                      <p className="text-body-sm text-outline truncate">
                        {doctor.qualifications}
                      </p>
                    ) : null}
                  </div>
                </header>
                {doctor.bio ? (
                  <p className="text-body-sm text-on-surface-variant line-clamp-2">
                    {doctor.bio}
                  </p>
                ) : null}
              </div>

              <footer className="pt-4 border-t border-outline-variant flex items-center justify-between gap-3">
                <span className="text-body-sm text-on-surface-variant">
                  {doctor.isAcceptingBookings
                    ? '30-minute consultations'
                    : 'Not accepting new bookings'}
                </span>
                {doctor.isAcceptingBookings ? (
                  <Button asChild size="md">
                    <Link to={`/patient/doctors/${doctor.id}`}>
                      View availability
                    </Link>
                  </Button>
                ) : (
                  <span className="px-3 py-1 rounded-full bg-surface-container text-outline font-label text-label-sm">
                    Unavailable
                  </span>
                )}
              </footer>
            </Card>
          ))}
        </section>
      )}
    </main>
  );
}
