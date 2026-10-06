import { useState, useSyncExternalStore } from 'react';
import { Navigate, useNavigate } from 'react-router';

import { ru } from '../../i18n/ru';
import { canPromptInstall, currentPlatform, onInstallPromptChange, promptInstall } from '../../push/install';
import { AppBar, Button, Card, Icon, Screen } from '../../ui';
import { bypassInstallForDev, isInstalled } from '../gate/installGate';
import styles from './InstallScreen.module.css';

const t = ru.install;

/**
 * /install (tech.md §12 v4): the instruction for this browser and why it matters. In a tab the screen
 * leads nowhere else: notifications reach only the installed app, so installing is part of the login.
 */
export default function InstallScreen() {
  const navigate = useNavigate();
  const platform = currentPlatform();
  const canPrompt = useSyncExternalStore(onInstallPromptChange, canPromptInstall);
  const [accepted, setAccepted] = useState(false);

  if (isInstalled()) {
    return <Navigate to="/" replace />;
  }

  const install = async () => {
    setAccepted((await promptInstall()) === 'accepted');
  };

  return (
    <Screen scroll>
      <AppBar title={t.title} subtitle={t.subtitle} />
      <div className={styles.body}>
        <Card>
          <p className={styles.why}>
            <span className={styles.whyIcon}>
              <Icon name="alert" size={20} />
            </span>
            <span>{t.why}</span>
          </p>
        </Card>
        <h2 className={styles.heading}>{t.stepsTitle}</h2>
        <Card>
          <ol className={styles.steps}>
            {t.steps[platform].map((text, i) => (
              <li key={text} className={styles.step}>
                <span className={styles.number}>{i + 1}</span>
                <span>
                  {text}
                  {platform === 'ios-safari' && i === 0 && (
                    <span className={styles.share}>
                      <span className={styles.shareIcon}>
                        <Icon name="share" size={20} />
                      </span>
                      {t.shareHint}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </Card>
        {accepted ? (
          <p className={styles.done} role="status">
            {t.installed}
          </p>
        ) : (
          canPrompt && <Button title={t.installButton} onClick={() => void install()} variant="pri" size="lg" icon="plus" />
        )}
        {import.meta.env.DEV && (
          <Button
            title={t.devContinue}
            onClick={() => {
              bypassInstallForDev();
              void navigate('/', { replace: true });
            }}
            variant="ghost"
            size="sm"
          />
        )}
      </div>
    </Screen>
  );
}
