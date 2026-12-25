/** A small dropdown menu: button + list of actions, keyboard navigable, closes on Escape / outside click. */
import { macDesktop } from "../lib/desktop.ts";
import { useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode } from "react";

export interface MenuItem {
  label: string;
  onSelect(): void;
  icon?: ReactNode;
  disabled?: boolean;
  hint?: string;
  checked?: boolean;
}

export function Menu(props: { label: string; trigger: ReactNode; items: MenuItem[]; align?: "start" | "end"; className?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const openAtEnd = useRef(false);

  useLayoutEffect(() => {
    if (!open || !list.current || !root.current) return;
    const rect = root.current.getBoundingClientRect();
    const bottom = document.getElementById("main")?.getBoundingClientRect().bottom ?? innerHeight;
    const below = bottom - rect.bottom - 10;
    const above = rect.top - 10;
    const up = list.current.offsetHeight > below && above > below;
    list.current.classList.toggle("open-up", up);
    list.current.style.maxHeight = `${Math.max(80, up ? above : below)}px`;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    buttons?.[openAtEnd.current ? buttons.length - 1 : 0]?.focus();
    openAtEnd.current = false;
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
      root.current?.querySelector<HTMLButtonElement>(".menu-trigger")?.focus();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (macDesktop && !open) {
        openAtEnd.current = e.key === "ArrowUp";
        setOpen(true);
        return;
      }
      const buttons = Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length];
      next?.focus();
    }
  };

  return (
    <div className={`menu ${props.className ?? ""}`} ref={root} onKeyDown={onKey}
      onBlur={macDesktop ? e => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      } : undefined}>
      <button
        type="button"
        className="icon-btn menu-trigger"
        aria-label={props.label}
        title={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        {props.trigger}
      </button>
      {open && (
        <ul className={`menu-list menu-${props.align ?? "end"}`} role="menu" id={id} ref={list}>
          {props.items.map((it) => (
            <li key={it.label} role="none">
              <button
                type="button"
                role={it.checked === undefined ? "menuitem" : "menuitemradio"}
                aria-checked={it.checked}
                disabled={it.disabled}
                onClick={() => {
                  if (macDesktop) root.current?.querySelector<HTMLButtonElement>(".menu-trigger")?.focus();
                  setOpen(false);
                  it.onSelect();
                }}
              >
                {it.checked !== undefined && <i className="menu-check" aria-hidden="true">{it.checked ? "✓" : ""}</i>}
                {it.icon}
                <span>{it.label}</span>
                {it.hint && <kbd>{it.hint}</kbd>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
