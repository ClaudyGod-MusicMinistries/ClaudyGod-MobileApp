import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { MaterialIcons } from '@expo/vector-icons';

import { ConfirmModal } from '../components/ui/ConfirmModal';
import { useAppTheme } from '../util/colorScheme';
import { sanitizeUserErrorMessage } from '../util/errorSanitizer';

type AppModalTone = 'success' | 'error' | 'info' | 'warning' | 'danger';

type AppModalAction = {
  label: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost';
};

type AppModalPayload = {
  title: string;
  message?: string;
  tone?: AppModalTone;
  icon?: React.ComponentProps<typeof MaterialIcons>['name'];
  primaryAction?: AppModalAction;
  secondaryAction?: AppModalAction;
  dismissible?: boolean;
};

type AppModalContextValue = {
  showModal: (_payload: AppModalPayload) => void;
  hideModal: () => void;
};

const AppModalContext = createContext<AppModalContextValue | undefined>(undefined);

function resolveIcon(
  tone: AppModalTone,
  override?: React.ComponentProps<typeof MaterialIcons>['name'],
): React.ComponentProps<typeof MaterialIcons>['name'] {
  if (override) return override;
  if (tone === 'success')  return 'check-circle';
  if (tone === 'error')    return 'error-outline';
  if (tone === 'warning')  return 'priority-high';
  if (tone === 'danger')   return 'report-gmailerrorred';
  return 'info-outline';
}

function resolveIconColor(tone: AppModalTone, colors: ReturnType<typeof useAppTheme>['colors']): string {
  if (tone === 'success') return colors.success;
  if (tone === 'error' || tone === 'danger') return colors.danger;
  if (tone === 'warning') return colors.warning;
  if (tone === 'info') return colors.info;
  return colors.primary;
}

export function AppModalProvider({ children }: { children: ReactNode }) {
  const theme = useAppTheme();
  const [modal, setModal] = useState<AppModalPayload | null>(null);

  const hideModal = useCallback(() => setModal(null), []);
  const showModal = useCallback((payload: AppModalPayload) => {
    const tone = payload.tone ?? 'info';
    const safeMessage = payload.message && (tone === 'error' || tone === 'danger' || tone === 'warning')
      ? sanitizeUserErrorMessage(payload.message)
      : payload.message;
    setModal({ dismissible: true, tone, ...payload, message: safeMessage });
  }, []);

  const value = useMemo(() => ({ showModal, hideModal }), [hideModal, showModal]);

  const runAction = (action?: AppModalAction) => {
    hideModal();
    action?.onPress?.();
  };

  const tone = modal?.tone ?? 'info';
  const isDanger = tone === 'danger' || tone === 'error';

  return (
    <AppModalContext.Provider value={value}>
      {children}
      {modal ? (
        <ConfirmModal
          visible
          brandMark
          icon={resolveIcon(tone, modal.icon)}
          iconColor={resolveIconColor(tone, theme.colors)}
          title={modal.title}
          body={modal.message}
          primaryLabel={modal.primaryAction?.label ?? 'Done'}
          primaryTone={isDanger ? 'danger' : 'primary'}
          secondaryLabel={
            modal.secondaryAction
              ? modal.secondaryAction.label
              : undefined
          }
          onPrimary={() => runAction(modal.primaryAction)}
          onSecondary={
            modal.secondaryAction
              ? () => runAction(modal.secondaryAction)
              : undefined
          }
          onDismiss={() => {
            if (modal.dismissible !== false) hideModal();
          }}
        />
      ) : null}
    </AppModalContext.Provider>
  );
}

export function useAppModal() {
  const context = useContext(AppModalContext);
  if (!context) {
    throw new Error('useAppModal must be used inside AppModalProvider');
  }
  return context;
}
