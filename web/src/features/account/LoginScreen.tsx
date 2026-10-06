import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';

import { ru } from '../../i18n/ru';
import { useSessionStore } from '../../store/session';
import { AppBar, Button, Input, Screen } from '../../ui';
import { formErrors, type FormErrors } from './fieldErrors';
import styles from './AccountScreen.module.css';

const t = ru.account;
const none: FormErrors = { fields: {}, form: null };

/** /login (tech.md §12 v4): the owner enters with email and password. */
export default function LoginScreen() {
  const navigate = useNavigate();
  const status = useSessionStore((s) => s.status);
  const login = useSessionStore((s) => s.login);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FormErrors>(none);
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') {
    return <Navigate to="/" replace />;
  }

  const submit = async () => {
    setBusy(true);
    setErrors(none);
    try {
      await login(email, password);
    } catch (err) {
      setErrors(formErrors(err));
      setBusy(false);
    }
  };

  return (
    <Screen scroll>
      <AppBar title={t.loginTitle} />
      <div className={styles.body}>
        <Input label={t.email} value={email} onChange={setEmail} type="email" inputMode="email" autoComplete="username" error={errors.fields.email} />
        <Input label={t.password} value={password} onChange={setPassword} type="password" autoComplete="current-password" error={errors.fields.password} />
        {errors.form !== null && (
          <p className={styles.error} role="alert">
            {errors.form}
          </p>
        )}
        <div className={styles.actions}>
          <Button title={t.login} onClick={() => void submit()} variant="pri" size="lg" loading={busy} disabled={email.trim() === '' || password === ''} />
          <Button title={t.toRegister} onClick={() => void navigate('/register')} variant="ghost" size="md" />
          <Button title={t.toJoin} onClick={() => void navigate('/join')} variant="ghost" size="md" />
        </div>
      </div>
    </Screen>
  );
}
