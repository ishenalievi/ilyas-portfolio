"use client";

// Everything that gets things into the universe, in one sheet:
// files and folders, pasted links / colours / thoughts, someone's account, an Are.na channel, and backups.

import { useEffect, useRef, useState } from "react";
import { Torn } from "@/components/collage";
import { PLATFORMS, PLATFORM_IDS, type PlatformId } from "@/lib/universe/platforms";

type Props = {
  busy: string | null;
  onClose: () => void;
  onFiles: (files: File[]) => void;
  onText: (text: string) => void;
  onArena: (channel: string) => void;
  onAccount: (platform: PlatformId, handle: string) => void;
  onExport: () => void;
};

export function ImportSheet({ busy, onClose, onFiles, onText, onArena, onAccount, onExport }: Props) {
  const [text, setText] = useState("");
  const [channel, setChannel] = useState("");
  const [platform, setPlatform] = useState<PlatformId>("instagram");
  const [handle, setHandle] = useState("");
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    first.current?.focus();
    // the folder picker isn't a standard attribute, so React won't set it
    folder.current?.setAttribute("webkitdirectory", "");
  }, []);

  const picked = (list: FileList | null) => {
    if (list?.length) onFiles([...list]);
  };

  return (
    <div className="uv-import" role="dialog" aria-modal="false" aria-labelledby="uv-import-h">
      <Torn className="uv-import-sheet paper" seed="uv-import" amp={7}>
        <button type="button" className="uv-x" onClick={onClose} aria-label="Close">
          ×
        </button>
        <p className="eyebrow">Import</p>
        <h2 id="uv-import-h" className="uv-import-h">
          Feed the universe.
        </h2>

        <section className="uv-import-part">
          <h3 className="uv-h">Paste</h3>
          <p className="uv-quiet">
            Links (YouTube channels and videos, Instagram and TikTok accounts and posts included), #hex colours (a line of them becomes a palette), are.na channel links, or a stray
            thought. One per line.
          </p>
          <textarea ref={first} rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={"https://fontsinuse.com/…\n#9b1d30 #1b6b73 #d9a441\nBrutalism, but make it cosy"} />
          <button
            type="button"
            className="btn"
            disabled={!text.trim() || !!busy}
            onClick={() => {
              onText(text);
              setText("");
            }}
          >
            Add it
          </button>
        </section>

        <section className="uv-import-part">
          <h3 className="uv-h">Files</h3>
          <p className="uv-quiet">Pictures, GIFs, clips (MP4, WebM, MOV), fonts (TTF, OTF, WOFF), Markdown notes, or a backup. Or just drop them anywhere.</p>
          <div className="uv-row">
            <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => files.current?.click()}>
              Choose files
            </button>
            <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => folder.current?.click()}>
              An Obsidian vault
            </button>
          </div>
          <input ref={files} type="file" multiple hidden accept="image/*,video/mp4,video/webm,video/quicktime,.ttf,.otf,.woff,.woff2,.md,.markdown,.txt,.json" onChange={(e) => picked(e.target.files)} />
          <input ref={folder} type="file" multiple hidden onChange={(e) => picked(e.target.files)} />
        </section>

        <section className="uv-import-part">
          <h3 className="uv-h">An account</h3>
          <p className="uv-quiet">Someone worth following. Their name and picture come along where the platform shares them; their posts tie themselves to the card.</p>
          <form
            className="uv-row uv-account-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (handle.trim()) onAccount(platform, handle.trim());
              setHandle("");
            }}
          >
            <select value={platform} onChange={(e) => setPlatform(e.target.value as PlatformId)} aria-label="Platform">
              {PLATFORM_IDS.map((id) => (
                <option key={id} value={id}>
                  {PLATFORMS[id].name}
                </option>
              ))}
            </select>
            <input className="uv-grow" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@handle" aria-label="Handle" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <button type="submit" className="btn" disabled={!handle.trim() || !!busy}>
              Add them
            </button>
          </form>
        </section>

        <section className="uv-import-part">
          <h3 className="uv-h">Are.na</h3>
          <p className="uv-quiet">A public channel. Its first 100 blocks come over, pictures included.</p>
          <form
            className="uv-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (channel.trim()) onArena(channel.trim());
              setChannel("");
            }}
          >
            <input className="uv-grow" value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="are.na/someone/a-channel" aria-label="Are.na channel" />
            <button type="submit" className="btn" disabled={!channel.trim() || !!busy}>
              Pull it in
            </button>
          </form>
        </section>

        <section className="uv-import-part">
          <h3 className="uv-h">Backup</h3>
          <p className="uv-quiet">The list of everything and every red string, as one file. Pictures stay in the private store. Drop the file back in to merge it.</p>
          <button type="button" className="btn btn-ghost" onClick={onExport}>
            Download backup
          </button>
        </section>
      </Torn>
    </div>
  );
}
