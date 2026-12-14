import { useEffect, useRef, useState } from "react";
import { profile } from "../lib/account.ts";
import { useApp } from "../lib/app.tsx";
import { useT, type MessageKey } from "../lib/i18n.ts";
import { captureVoice, type Capture } from "../lib/voice.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";

const maxMiB = profile ? 32 : 128;
const limit = maxMiB * 1024 * 1024;
export const audioFile = (file: File) => file.type.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i.test(file.name);
const clock = (seconds: number) => [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(x => String(x).padStart(2, "0")).join(":");

export function AudioDialog({ initial, onClose, insert }: {
  initial: File | null;
  onClose(): void;
  insert(name: string): void;
}) {
  const t = useT();
  const { db, media } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const capture = useRef<Capture | null>(null);
  const [recording, setRecording] = useState<number | null>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const supported = typeof navigator.mediaDevices?.getUserMedia === "function" && typeof AudioContext === "function" && typeof AudioWorkletNode === "function";

  function select(next: File) {
    setError(null);
    setReady(false);
    setUrl("");
    setFile(null);
    if (next.size > limit) return setError("audio.large");
    if (!audioFile(next) || !next.size) return setError("audio.invalid");
    setFile(next);
  }
  useEffect(() => {
    if (initial) select(initial);
    return () => capture.current?.cancel();
  }, [initial]);
  useEffect(() => {
    if (!file) return;
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);

  function record() {
    if (capture.current) return;
    setFile(null);
    setUrl("");
    setReady(false);
    setError(null);
    setRecording(-1);
    setLevels(Array(31).fill(0));
    capture.current = captureVoice(limit, (seconds, peak) => {
      setRecording(Math.floor(seconds));
      setLevels(values => [...values.slice(1), peak]);
    }, clip => {
      capture.current = null;
      setRecording(null);
      select(clip);
    }, reason => {
      capture.current = null;
      setRecording(null);
      setError(reason instanceof DOMException && reason.name === "NotAllowedError" ? "audio.denied" : "audio.failed");
    });
  }
  async function add() {
    if (!file || !ready || busy) return;
    setBusy(true);
    try {
      const name = file.name.replace(/[\[\]&]/g, "_");
      const stored = await db.putMedia(name, new Uint8Array(await file.arrayBuffer()));
      media.remember(stored, file);
      insert(stored);
      onClose();
    } catch {
      setError("audio.saveFailed");
      setBusy(false);
    }
  }

  return (
    <Dialog open width="sm" title={t("audio.add")} onClose={onClose} locked={busy} className="audio-dialog"
      footer={file && <>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setFile(null); setUrl(""); setError(null); }}>
          {t("audio.chooseAgain")}
        </button>
        <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={() => void add()}>
          {t("audio.insert")}
        </button>
      </>}>
      <input ref={input} type="file" hidden accept="audio/*,.m4a,.opus,.ogg,.webm" data-testid="audio-file"
        onChange={e => { const f = e.target.files?.[0]; if (f) select(f); e.target.value = ""; }} />
      {recording !== null ? (
        <div className="voice-live">
          <div className="voice-meter" aria-hidden="true">
            {levels.map((peak, i) => <i key={i} style={{ height: 4 + Math.min(1, Math.sqrt(peak) * 1.7) * 44 }} />)}
          </div>
          <strong>{recording < 0 ? t("audio.waiting") : clock(recording)}</strong>
          <div className="voice-controls">
            <button type="button" className="btn btn-ghost" onClick={onClose}>{t("common.cancel")}</button>
            <button type="button" className="btn btn-primary" disabled={recording < 0} onClick={() => capture.current?.stop()}>
              <span className="voice-stop" />{t("audio.stop")}
            </button>
          </div>
        </div>
      ) : file ? (
        <div className="voice-preview">
          <strong>{file.name.startsWith("voice-") ? t("audio.recording") : file.name}</strong>
          {url && <audio src={url} controls preload="auto" onCanPlay={() => setReady(true)}
            onError={() => { setReady(false); setError("audio.invalid"); }} />}
        </div>
      ) : (
        <>
          <div className="voice-options">
            <button type="button" disabled={!supported} onClick={record}><Icon name="mic" size={23} />{t("audio.record")}</button>
            <button type="button" onClick={() => input.current?.click()}><Icon name="export" size={23} />{t("audio.upload")}</button>
          </div>
          {!error && <p className="muted small">{supported ? t("audio.hint", { n: maxMiB }) : t("audio.unavailable")}</p>}
        </>
      )}
      {error && <p role="alert" className="voice-error">{t(error, { n: maxMiB })}</p>}
    </Dialog>
  );
}
