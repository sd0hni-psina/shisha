import { ru } from '../i18n/ru';
import { Button } from './Button';
import { Sheet } from './Sheet';
import styles from './ConfirmDialog.module.css';

export type ConfirmDialogProps = {
  open: boolean;
  title: string;
  message: string;
  confirmTitle: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** Red confirm button for actions that cannot be undone, such as finishing a hookah. */
  destructive?: boolean;
};

export function ConfirmDialog({ open, title, message, confirmTitle, onConfirm, onCancel, destructive = false }: ConfirmDialogProps) {
  return (
    <Sheet
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <>
          <Button title={confirmTitle} onClick={onConfirm} variant={destructive ? 'dan' : 'pri'} size="lg" />
          <Button title={ru.ui.cancel} onClick={onCancel} variant="ghost" size="md" />
        </>
      }
    >
      <p className={styles.message}>{message}</p>
    </Sheet>
  );
}
