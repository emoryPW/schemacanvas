import { APP_INFO } from '@/model/io';
import { useT } from '@/i18n';
import { Button, Dialog } from '../../components';
import type { DialogComponentProps } from '../../dialogs/registry';

export const APP_VERSION = APP_INFO.version;

export function AboutDialog({ onClose }: DialogComponentProps) {
  const t = useT();
  return (
    <Dialog title={t('shell.about.title')} size="sm" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t('common.close')}</Button>}>
      <p className="shell-p">
        <strong>SchemaCanvas Pro</strong> {APP_VERSION}
      </p>
      <p className="shell-p">{t('shell.about.description')}</p>
      <p className="shell-p shell-muted">{t('shell.about.privacy')}</p>
      <p className="shell-p">
        <a href={`${import.meta.env.BASE_URL}student/`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--fk-ink)' }}>
          {t('shell.about.student')}
        </a>
      </p>
    </Dialog>
  );
}
