import { macDesktop } from "../lib/desktop.ts";
import { reviewChatBridge } from "../lib/browserChat.ts";
import { useT, type MessageKey } from "../lib/i18n.ts";
import { useSettings } from "../lib/settings.ts";
import { Dialog } from "./Dialog.tsx";

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
export const modKey = (key: string) => macDesktop
  ? "⌘" + (key === "Enter" ? "↩" : key)
  : mac ? "⌘ " + key : "Ctrl+" + key;
export const clozeKey = macDesktop ? "⇧⌘C" : modKey("Shift+C");
export const toolbarKey = macDesktop ? "⌥F10" : mac ? "⌥ F10" : "Alt+F10";

type Row = [keys: string[], label: MessageKey];
const review: Row[] = [
  [["Space", macDesktop ? "↩" : "Enter"], "keys.reveal"],
  [["1", "2", "3", "4"], "keys.rate"],
  [["Space", macDesktop ? "↩" : "Enter"], "keys.good"],
  [["Z", modKey("Z")], "keys.undo"],
  [["E"], "keys.edit"],
  [["@"], "keys.suspend"],
  [["-"], "keys.bury"],
  [[modKey("1–7")], "keys.flag"],
  [["R", "F5"], "keys.replay"],
  [["I"], "review.info"],
];
const library: Row[] = [
  [macDesktop ? ["A", "⌘N"] : ["A"], "nav.make"],
  [macDesktop ? ["/", "⌘F"] : ["/"], "browse.search"],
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
  [[macDesktop ? clozeKey : mac ? "⌘ ⇧ C" : "Ctrl+Shift+C"], "make.cloze"],
];

export function ShortcutsDialog({ open, onClose, reviewing = false }: {
  open: boolean; onClose(): void; reviewing?: boolean;
}) {
  const t = useT();
  const { chatEnabled } = useSettings();
  const reviewRows: Row[] = chatEnabled && reviewChatBridge ? [...review, [["C"], "review.chat"]] : review;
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
      {group([...(reviewing ? reviewRows : library), [["Esc"], "keys.exit"], [["?"], "keys.help"]])}
      {macDesktop && group([
        [["⌘,"], "nav.settings"],
        ...(!reviewing ? [
          [["⇧⌘N"], "decks.createTitle"],
          [["⌘O"], "import.title"],
          [["⇧⌘E"], "export.title"],
        ] as Row[] : []),
      ])}
      {!reviewing && <>
        <h3 className="keys-heading">{t("keys.editing")}</h3>
        {group(editing)}
      </>}
    </Dialog>
  );
}
