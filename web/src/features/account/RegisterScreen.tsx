import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';

import { ru } from '../../i18n/ru';
import { useSessionStore } from '../../store/session';
import { AppBar, Button, Input, Screen } from '../../ui';
import { formErrors, type FormErrors } from './fieldErrors';
import styles from './AccountScreen.module.css';

const t = ru.account;
const none: FormErrors = { fields: {}, form: null };

/** /register (tech.md §12 v4): the owner creates the venue; it gets the default plan and a join code. */
export default function RegisterScreen() {
  const navigate = useNavigate();
  const status = useSessionStore((s) => s.status);
  const register = useSessionStore((s) => s.register);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [venue, setVenue] = useState('');
  const [errors, setErrors] = useState<FormErrors>(none);
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') {
    return <Navigate to="/" replace />;
  }

  const submit = async () => {
    setBusy(true);
    setErrors(none);
    try {
      await register({ email, password, display_name: name, venue_name: venue });
    } catch (err) {
      setErrors(formErrors(err));
      setBusy(false);
    }
  };

  const filled = email.trim() !== '' && password !== '' && name.trim() !== '' && venue.trim() !== '';

  return (
    <Screen scroll>
      <AppBar title={t.registerTitle} />
      <div className={styles.body}>
        <Input label={t.venueName} value={venue} onChange={setVenue} autoComplete="organization" maxLength={80} error={errors.fields.venue_name} />
        <Input label={t.name} value={name} onChange={setName} autoComplete="name" maxLength={40} error={errors.fields.display_name} />
        <Input label={t.email} value={email} onChange={setEmail} type="email" inputMode="email" autoComplete="username" error={errors.fields.email} />
        <Input label={t.password} value={password} onChange={setPassword} type="password" autoComplete="new-password" maxLength={128} error={errors.fields.password} />
        {errors.form !== null && (
          <p className={styles.error} role="alert">
            {errors.form}
          </p>
        )}
        <div className={styles.actions}>
          <Button title={t.register} onClick={() => void submit()} variant="pri" size="lg" loading={busy} disabled={!filled} />
          <Button title={t.toLogin} onClick={() => void navigate('/login')} variant="ghost" size="md" />
        </div>
      </div>
    </Screen>
  );
}
