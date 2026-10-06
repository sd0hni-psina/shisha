import { lazy, Suspense } from 'react';
import { createBrowserRouter, useNavigate } from 'react-router';

import LoginScreen from './features/account/LoginScreen';
import RegisterScreen from './features/account/RegisterScreen';
import { EntryRoute, RequireInstalled, RequireSession } from './features/gate/Gate';
import InstallScreen from './features/install/InstallScreen';
import JoinScreen from './features/join/JoinScreen';
import ProfileScreen from './features/settings/ProfileScreen';
import { ru } from './i18n/ru';
import { EmptyState, Screen, Spinner } from './ui';

// The kitchen sink exists only in the dev build: import.meta.env.DEV is false in production, so the
// bundler drops this import and the screen never ships (tech.md §12).
const KitchenSinkScreen = import.meta.env.DEV ? lazy(() => import('./features/kitchen-sink/KitchenSinkScreen')) : null;

function NotFound() {
  const navigate = useNavigate();
  const t = ru.common.notFound;
  return (
    <Screen>
      <EmptyState icon="alert" title={t.title} message={t.message} actionTitle={t.action} onAction={() => void navigate('/')} />
    </Screen>
  );
}

export const router = createBrowserRouter([
  // tech.md §12 v4: "/" picks install, join or the profile; the hall replaces the profile in slice 3.
  { path: '/', element: <EntryRoute /> },
  { path: '/install', element: <InstallScreen /> },
  {
    path: '/join',
    element: (
      <RequireInstalled>
        <JoinScreen />
      </RequireInstalled>
    ),
  },
  {
    path: '/login',
    element: (
      <RequireInstalled>
        <LoginScreen />
      </RequireInstalled>
    ),
  },
  {
    path: '/register',
    element: (
      <RequireInstalled>
        <RegisterScreen />
      </RequireInstalled>
    ),
  },
  {
    path: '/settings/profile',
    element: (
      <RequireSession>
        <ProfileScreen />
      </RequireSession>
    ),
  },
  ...(KitchenSinkScreen === null
    ? []
    : [
        {
          path: '/kitchen-sink',
          element: (
            <Suspense fallback={<Spinner size={32} />}>
              <KitchenSinkScreen />
            </Suspense>
          ),
        },
      ]),
  { path: '*', element: <NotFound /> },
]);
