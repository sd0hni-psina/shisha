import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, useNavigate } from 'react-router';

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
  // Slice 0 has one real screen; slice 1 turns "/" into install, join or the hall.
  { path: '/', element: <Navigate to="/settings/profile" replace /> },
  { path: '/settings/profile', element: <ProfileScreen /> },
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
