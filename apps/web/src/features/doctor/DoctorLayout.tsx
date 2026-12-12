import * as React from 'react';
import { CalendarClock, LayoutGrid, User, Users } from 'lucide-react';
import { Outlet } from 'react-router-dom';
import { PortalLayout, type NavItem } from '../../components/clinic/PortalLayout';
import { getDisplayName } from '../auth/authApi';
import { useAuth } from '../auth/AuthContext';

const DOCTOR_NAV_ITEMS: readonly NavItem[] = [
  { to: '/doctor', label: 'Overview', icon: LayoutGrid, end: true },
  { to: '/doctor/queue', label: 'Patient Queue', icon: Users },
  { to: '/doctor/schedule', label: 'My Schedule', icon: CalendarClock },
  { to: '/doctor/profile', label: 'Profile', icon: User },
];

export function DoctorLayout(): React.ReactElement {
  const { user, signOut, isSigningOut } = useAuth();
  const displayName = user ? getDisplayName(user) : 'Doctor';
  const specialization = user?.doctorProfile?.specialization ?? 'Clinic Physician';

  return (
    <PortalLayout
      roleLabel="Doctor Workspace"
      userName={displayName}
      userSubtitle={specialization}
      homeTo="/doctor"
      profileTo="/doctor/profile"
      navItems={DOCTOR_NAV_ITEMS}
      onLogout={() => {
        void signOut();
      }}
      isLoggingOut={isSigningOut}
    >
      <Outlet />
    </PortalLayout>
  );
}
