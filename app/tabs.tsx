import { useId, type KeyboardEvent, type ReactNode } from "react";

export function navigateTabs(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]:enabled'));
  const index = buttons.findIndex(button => button === document.activeElement);
  if (index < 0) return;
  const offsets: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buttons.length - 1 };
  event.preventDefault();
  const next = buttons[(offsets[event.key] + buttons.length) % buttons.length];
  next.focus();
  next.click();
}

type Props<T extends string> = {
  label: string;
  tabs: readonly T[];
  value: T;
  onChange: (value: T) => void;
  children: ReactNode;
};

export default function Tabs<T extends string>({ label, tabs, value, onChange, children }: Props<T>) {
  const id = useId();
  return <div className="workspace-tabset">
    <div className="tabs" role="tablist" onKeyDown={navigateTabs} aria-label={label}>
      {tabs.map((tab, index) => <button key={tab} type="button" role="tab" id={`${id}-${index}`}
        aria-selected={tab === value} aria-controls={`${id}-panel`} tabIndex={tab === value ? 0 : -1}
        className={tab === value ? "active" : ""} onClick={() => onChange(tab)}>{tab}</button>)}
    </div>
    <div id={`${id}-panel`} role="tabpanel" tabIndex={0} aria-labelledby={`${id}-${tabs.indexOf(value)}`}>{children}</div>
  </div>;
}
