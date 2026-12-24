/**
 * @module web/ui/page-disabled
 *
 * Unified read-only / admin-only disabled context for non-form-associated controls
 * (`ButtonGroup`, `Chips`, `SplitButton`, `Tabs`) that ignore `<fieldset disabled>`.
 */
import { createContext, useContext, type ReactNode } from 'react';

const PageDisabledContext = createContext(false);

export interface PageDisabledProviderProps {
  disabled: boolean;
  children: ReactNode;
}

export function PageDisabledProvider({ disabled, children }: PageDisabledProviderProps) {
  const parentDisabled = useContext(PageDisabledContext);
  return (
    <PageDisabledContext.Provider value={parentDisabled || disabled}>
      {children}
    </PageDisabledContext.Provider>
  );
}

export function usePageDisabled(): boolean {
  return useContext(PageDisabledContext);
}

export interface DisabledFieldsetProps {
  disabled: boolean;
  children: ReactNode;
  className?: string;
}

export function DisabledFieldset({ disabled, children, className }: DisabledFieldsetProps) {
  if (!disabled) {
    return <PageDisabledProvider disabled={false}>{children}</PageDisabledProvider>;
  }
  const fieldsetClass = className ? `readonly-page ${className}` : 'readonly-page';
  return (
    <PageDisabledProvider disabled>
      <fieldset disabled className={fieldsetClass}>
        {children}
      </fieldset>
    </PageDisabledProvider>
  );
}
