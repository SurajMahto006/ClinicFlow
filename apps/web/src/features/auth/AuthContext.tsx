import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthenticatedUserDto } from '@clinicflow/shared';
import { ApiClientError, registerSessionExpiredListener } from '../../lib/apiClient';
import { authKeys, fetchCurrentUser, logoutRequest } from './authApi';

export interface AuthContextValue {
  user: AuthenticatedUserDto | null;
  isLoading: boolean;
  isError: boolean;
  sessionExpired: boolean;
  passwordUpdated: boolean;
  clearSessionExpired: () => void;
  clearPasswordUpdated: () => void;
  setAuthenticatedUser: (user: AuthenticatedUserDto) => void;
  completePasswordChange: () => void;
  signOut: () => Promise<void>;
  isSigningOut: boolean;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const queryClient = useQueryClient();
  const [sessionExpired, setSessionExpired] = React.useState(false);
  const [passwordUpdated, setPasswordUpdated] = React.useState(false);
  const wasAuthenticatedRef = React.useRef(false);

  const meQuery = useQuery<AuthenticatedUserDto | null, ApiClientError>({
    queryKey: authKeys.me,
    queryFn: async ({ signal }) => {
      try {
        return await fetchCurrentUser(signal);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    retry: false,
    staleTime: 60_000,
  });

  const user = meQuery.data ?? null;

  React.useEffect(() => {
    if (user) {
      wasAuthenticatedRef.current = true;
      setSessionExpired(false);
      setPasswordUpdated(false);
    }
  }, [user]);

  React.useEffect(() => {
    registerSessionExpiredListener(() => {
      if (wasAuthenticatedRef.current) {
        wasAuthenticatedRef.current = false;
        setSessionExpired(true);
        queryClient.removeQueries({
          predicate: (query) => query.queryKey[0] !== 'auth',
        });
        queryClient.setQueryData(authKeys.me, null);
      }
    });
    return () => {
      registerSessionExpiredListener(null);
    };
  }, [queryClient]);

  const logoutMutation = useMutation({
    mutationFn: logoutRequest,
    onSettled: () => {
      wasAuthenticatedRef.current = false;
      setSessionExpired(false);
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== 'auth',
      });
      queryClient.setQueryData(authKeys.me, null);
    },
  });

  const setAuthenticatedUser = React.useCallback(
    (nextUser: AuthenticatedUserDto) => {
      wasAuthenticatedRef.current = true;
      setSessionExpired(false);
      setPasswordUpdated(false);
      queryClient.setQueryData(authKeys.me, nextUser);
    },
    [queryClient],
  );

  const clearSessionExpired = React.useCallback(() => {
    setSessionExpired(false);
  }, []);

  const clearPasswordUpdated = React.useCallback(() => {
    setPasswordUpdated(false);
  }, []);

  const completePasswordChange = React.useCallback(() => {
    wasAuthenticatedRef.current = false;
    setSessionExpired(false);
    setPasswordUpdated(true);
    queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] !== 'auth',
    });
    queryClient.setQueryData(authKeys.me, null);
  }, [queryClient]);

  const signOut = React.useCallback(async () => {
    setPasswordUpdated(false);
    await logoutMutation.mutateAsync();
  }, [logoutMutation]);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading: meQuery.isLoading,
      isError: meQuery.isError,
      sessionExpired,
      passwordUpdated,
      clearSessionExpired,
      clearPasswordUpdated,
      setAuthenticatedUser,
      completePasswordChange,
      signOut,
      isSigningOut: logoutMutation.isPending,
    }),
    [
      user,
      meQuery.isLoading,
      meQuery.isError,
      sessionExpired,
      passwordUpdated,
      clearSessionExpired,
      clearPasswordUpdated,
      setAuthenticatedUser,
      completePasswordChange,
      signOut,
      logoutMutation.isPending,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
