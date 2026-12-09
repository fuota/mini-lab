import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { generateOnServer, type GenerateFailure, type GenerateSuccess } from "./generateClient";
import { fileToApiImage } from "./imageFile";

const MAX_FILES = 3;

export function UploadPanel({ onLoaded, onClose }: { onLoaded: (r: GenerateSuccess, typed?: string) => void; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);
  const [failure, setFailure] = useState<GenerateFailure | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);
  useEffect(() => () => abort.current?.abort(), []);
  // Esc closes the panel wherever the focus is; on a mouse-and-keyboard device, opening it puts the cursor in the text box.
  const textRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { abort.current?.abort(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => { if (window.matchMedia?.("(pointer: fine)").matches) textRef.current?.focus(); }, []);

  const addFiles = (list: FileList | File[]) => {
    const imgs = [...list].filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) { setFormError("That is not an image file."); return; }
    setFormError(null);
    setFiles((prev) => [...prev, ...imgs].slice(0, MAX_FILES));
  };
  const onPaste = (e: ClipboardEvent) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); addFiles(f); } };
  const onDrop = (e: DragEvent) => { e.preventDefault(); addFiles(e.dataTransfer.files); };

  const submit = async () => {
    setFailure(null); setFormError(null); setProgress([]);
    if (!files.length && text.trim().length < 20) { setFormError("Add a photo, or type the problem (at least a sentence)."); return; }
    setRunning(true);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const body = files.length ? { images: await Promise.all(files.map((f) => fileToApiImage(f))) } : { text: text.trim() };
      const out = await generateOnServer(body, { onProgress: (m) => setProgress((p) => [...p, m]), signal: ctl.signal });
      if (out.ok) onLoaded(out, files.length ? undefined : text.trim()); else if (out.error !== "cancelled") setFailure(out);
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setRunning(false);
      abort.current = null;
    }
  };

  return (
    <section aria-label="Upload new problem" onPaste={onPaste} className="upload">
      <div className="upload-head">
        <h2>Upload new problem</h2>
        <button onClick={() => { abort.current?.abort(); onClose(); }} aria-label="Close upload panel">Close</button>
      </div>

      <div onDrop={onDrop} onDragOver={(e) => e.preventDefault()} className="drop">
        <input id="problem-photo" type="file" accept="image/*" multiple disabled={running} style={{ display: "none" }}
          onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
        <label htmlFor="problem-photo" style={{ cursor: running ? "default" : "pointer" }}>Choose a photo</label>
        {" "}of the problem, or drop or paste one here (up to {MAX_FILES}).
        {previews.length > 0 && (
          <div className="previews">
            {previews.map((u, i) => (
              <figure key={u}>
                <img src={u} alt={`problem photo ${i + 1}`} />
                <figcaption><button disabled={running} onClick={() => setFiles((f) => f.filter((_, j) => j !== i))}>Remove</button></figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>

      <label style={{ display: "block" }}>
        …or type the problem:
        <textarea ref={textRef} value={text} onChange={(e) => setText(e.target.value)} disabled={running || files.length > 0} rows={4}
          placeholder={files.length ? "Remove the photo to type instead" : "A 5 kg block slides down a rough 30° incline…"}
          />
      </label>

      <div className="upload-actions">
        <button onClick={submit} disabled={running}>{running ? "Generating…" : "Generate"}</button>
        {running && <button onClick={() => abort.current?.abort()}>Cancel</button>}
        <small>Takes about 20–60 s. The current problem keeps working meanwhile.</small>
      </div>

      {formError && <p role="alert" className="error-text">{formError}</p>}
      {(running || progress.length > 0) && (
        <ul aria-label="Progress" className="upload-progress">
          {progress.map((m, i) => <li key={i}>{m}</li>)}
        </ul>
      )}
      {failure && (
        <div role="alert" className="failure">
          <b>Could not build this problem.</b> {failure.error}
          {failure.transcript && <details><summary>What was read from the photo</summary><pre>{failure.transcript}</pre></details>}
          {failure.attempts.length > 0 && (
            <details open><summary>Attempt log</summary>
              <ol>
                {failure.attempts.map((a) => <li key={a.n}>attempt {a.n} ({a.stages.join(", ")}): {a.notes.join("; ") || "no result"}</li>)}
              </ol>
            </details>
          )}
          <div className="quiet">The problem you were on is unchanged.</div>
        </div>
      )}
    </section>
  );
}
