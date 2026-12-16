import { useT, type MessageKey } from "../lib/i18n.ts";
import { Dialog } from "./Dialog.tsx";
import { Icon } from "./Icon.tsx";

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
export const modKey = (key: string) => mac ? "⌘ " + key : "Ctrl+" + key;
export const toolbarKey = mac ? "⌥ F10" : "Alt+F10";

type Row = [keys: string[], label: MessageKey];
const review: Row[] = [
  [["Space", "Enter"], "keys.reveal"],
  [["1", "2", "3", "4"], "keys.rate"],
  [["Space", "Enter"], "keys.good"],
  [["Z", modKey("Z")], "keys.undo"],
  [["E"], "keys.edit"],
  [["@"], "keys.suspend"],
  [["-"], "keys.bury"],
  [[modKey("1–7")], "keys.flag"],
  [["R", "F5"], "keys.replay"],
  [["I"], "keys.why"],
];
const library: Row[] = [
  [["A"], "nav.make"],
  [["/"], "browse.search"],
  [["Space"], "keys.study"],
  [["↑ ↓", "K J"], "keys.move"],
  [["Home", "End"], "keys.ends"],
];
const editing: Row[] = [
  [[modKey("Enter")], "make.submit"],
  [[modKey("S"), modKey("Enter")], "keys.saveNote"],
  [["Tab"], "keys.nextField"],
  [[toolbarKey], "editor.tools"],
  [["← →"], "keys.moveTool"],
  [[modKey("B"), modKey("I"), modKey("U")], "keys.format"],
  [[mac ? "⌘ ⇧ C" : "Ctrl+Shift+C"], "make.cloze"],
];

export function ShortcutButton({ onOpen }: { onOpen(): void }) {
  const t = useT();
  return (
    <button type="button" className="icon-btn shortcuts-button" title={t("keys.title") + " (?)"}
      aria-label={t("keys.title")} aria-keyshortcuts="?" aria-haspopup="dialog" onClick={onOpen}>
      <Icon name="keyboard" size={20} />
      <kbd aria-hidden="true">?</kbd>
    </button>
  );
}

export function ShortcutsDialog({ open, onClose, reviewing = false }: {
  open: boolean; onClose(): void; reviewing?: boolean;
}) {
  const t = useT();
  const group = (rows: Row[]) => (
    <dl className="keys">
      {rows.map(([keys, label]) => (
        <div key={label}>
          <dt>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dt>
          <dd>{t(label)}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <Dialog open={open} title={t("keys.title")} onClose={onClose} width="md">
      {group([...(reviewing ? review : library), [["Esc"], "keys.exit"], [["?"], "keys.help"]])}
      {!reviewing && <>
        <h3 className="keys-heading">{t("keys.editing")}</h3>
        {group(editing)}
      </>}
    </Dialog>
  );
}
