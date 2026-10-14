import { lazy, Suspense } from 'react';
import { createBrowserRouter, useNavigate } from 'react-router';

import LoginScreen from './features/account/LoginScreen';
import RegisterScreen from './features/account/RegisterScreen';
import { EntryRoute, RequireInstalled, RequireSession } from './features/gate/Gate';
import HallRoute from './features/hall/HallRoute';
import HallScreen from './features/hall/HallScreen';
import InstallScreen from './features/install/InstallScreen';
import JoinScreen from './features/join/JoinScreen';
import LayoutEditorScreen from './features/layout-editor/LayoutEditorScreen';
import PlanScreen from './features/plan/PlanScreen';
import AppShell from './features/shell/AppShell';
import ProfileScreen from './features/settings/ProfileScreen';
import StaffScreen from './features/staff/StaffScreen';
import TasksScreen from './features/tasks/TasksScreen';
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
  {
    // Pathless root layout (tech.md §10 v12, T9): the push banner, sound and toast host wrap every
    // route below, not only the hall one, so a push raises its banner on any screen with a session.
    element: <AppShell />,
    children: [
      // tech.md §12 v4, v5: "/" picks install, join or the member's hall.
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
        // tech.md §12 v6: one hall route owns the map, the tasks and the object sheet. The socket and
        // its store now live at the app level (tech.md §9 v12, T26): this route only picks the room.
        path: '/hall/:hallId',
        element: (
          <RequireSession>
            <HallRoute />
          </RequireSession>
        ),
        children: [
          { index: true, element: <HallScreen /> },
          { path: 'tasks', element: <TasksScreen /> },
          { path: 'object/:objectId', element: <HallScreen /> },
        ],
      },
      {
        path: '/settings/layout',
        element: (
          <RequireSession>
            <LayoutEditorScreen />
          </RequireSession>
        ),
      },
      {
        path: '/settings/plan',
        element: (
          <RequireSession>
            <PlanScreen />
          </RequireSession>
        ),
      },
      {
        path: '/settings/staff',
        element: (
          <RequireSession>
            <StaffScreen />
          </RequireSession>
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
    ],
  },
]);
