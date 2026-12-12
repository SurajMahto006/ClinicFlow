import * as React from 'react';
import {
  CalendarDays,
  CalendarPlus,
  LayoutGrid,
  Stethoscope,
  User,
} from 'lucide-react';
import { Outlet } from 'react-router-dom';
import { PortalLayout, type NavItem } from '../../components/clinic/PortalLayout';
import { getDisplayName } from '../auth/authApi';
import { useAuth } from '../auth/AuthContext';

const PATIENT_NAV_ITEMS: readonly NavItem[] = [
  { to: '/patient', label: 'Overview', icon: LayoutGrid, end: true },
  { to: '/patient/doctors', label: 'Find Doctors', icon: Stethoscope },
  { to: '/patient/book', label: 'Book Appointment', icon: CalendarPlus },
  { to: '/patient/appointments', label: 'My Appointments', icon: CalendarDays },
  { to: '/patient/profile', label: 'Profile', icon: User },
];

export function PatientLayout(): React.ReactElement {
  const { user, signOut, isSigningOut } = useAuth();
  const displayName = user ? getDisplayName(user) : 'Patient';

  return (
    <PortalLayout
      roleLabel="Patient Portal"
      userName={displayName}
      userSubtitle="Patient"
      homeTo="/patient"
      profileTo="/patient/profile"
      navItems={PATIENT_NAV_ITEMS}
      onLogout={() => {
        void signOut();
      }}
      isLoggingOut={isSigningOut}
    >
      <Outlet />
    </PortalLayout>
  );
}
