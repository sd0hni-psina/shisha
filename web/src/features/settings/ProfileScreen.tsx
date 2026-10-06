import { ru } from '../../i18n/ru';
import { AppBar, Screen } from '../../ui';

/** Profile screen: the GET /me vertical lands here next. */
export default function ProfileScreen() {
  return (
    <Screen scroll>
      <AppBar title={ru.profile.title} />
    </Screen>
  );
}
