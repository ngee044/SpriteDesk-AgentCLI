"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Boxes, CheckCheck, Database, FolderOpen, PanelsTopLeft, Terminal, X } from "lucide-react";
import Editor from "@/components/editor";
import Catalog from "@/components/catalog";
import { CliHelp } from "@/components/common";
import { decodePng } from "@/lib/browser-png";
import { maxFrames, mergeSheet, type Raster } from "@/lib/pixels";
import { history, loadVersion, message, sample, type Document } from "@/lib/workspace";
import type { SpriteVersion } from "@/lib/types";

const tabs = [
  ["edit", "편집기", PanelsTopLeft],
  ["library", "보관함", Boxes],
  ["review", "검수함", CheckCheck],
] as const;

async function readFiles(files: File[]): Promise<Document> {
  if (!files.length || files.length > maxFrames) throw new Error("PNG를 1~256개까지 선택하세요.");
  const image = await decodePng(files[0]);
  const label = files[0].name.replace(/\.png$/i, "").slice(0, 100);
  const common = { frameWidth: image.width, frameHeight: image.height, fps: 8 };
  if (files.length === 1) return { label, original: files[0], sheet: { ...common, image } };
  let columns = Math.min(files.length, Math.floor(4096 / image.width));
  while (files.length % columns) columns--;
  if (files.length / columns * image.height > 4096) throw new Error("합친 시트가 4096px 한도를 넘습니다.");
  const frames: Raster[] = [image];
  for (const file of files.slice(1)) {
    const next = await decodePng(file);
    if (next.width !== image.width || next.height !== image.height) throw new Error("같은 크기의 PNG만 병합할 수 있습니다.");
    frames.push(next);
  }
  return { label, sheet: { ...common, image: mergeSheet(frames, columns) } };
}

export default function Home() {
  const [tab, setTab] = useState<typeof tabs[number][0]>("edit");
  const [doc, setDoc] = useState(sample);
  const [session, setSession] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [versions, setVersions] = useState<SpriteVersion[]>([]);
  const [help, setHelp] = useState<SpriteVersion | true | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const submitted = useRef<string | null>(null);
  const pending = versions.filter(v => v.status === "pending").length;
  const syncApproval = useCallback((rows: SpriteVersion[]) => {
    const approved = rows.find(row => row.id === submitted.current && row.status === "approved");
    if (!approved) return;
    setDoc(current => ({ ...current, parent: approved, label: approved.name, example: false }));
    submitted.current = null;
  }, []);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const result = await history();
      if (generation.current === current) { setOffline(false); setVersions(result); syncApproval(result); }
    } catch (e) {
      if (generation.current === current) { setOffline(true); setNotice(message(e)); }
    }
  }, [syncApproval]);
  useEffect(() => {
    const sync = () => { void refresh(); };
    const id = setTimeout(sync, 0);
    window.addEventListener("focus", sync);
    return () => { clearTimeout(id); window.removeEventListener("focus", sync); };
  }, [refresh]);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function confirmReplace() {
    return !dirty || window.confirm("아직 등록하지 않은 편집 내용이 사라집니다. 계속할까요?");
  }
  function replace(next: Document) {
    submitted.current = null;
    setDoc(next); setTab("edit"); setDirty(false); setSession(n => n + 1);
  }
  async function read(files: File[]) {
    if (busy || !files.length || !confirmReplace()) return;
    setBusy(true);
    try { replace(await readFiles(files)); }
    catch (e) { setNotice(message(e)); }
    finally { setBusy(false); }
  }
  function open(multiple: boolean) {
    if (fileInput.current) {
      fileInput.current.multiple = multiple;
      fileInput.current.click();
    }
  }
  function update(v: SpriteVersion) {
    ++generation.current;
    setVersions(rows => [v, ...rows.filter(row => row.id !== v.id)]);
    if (v.status === "pending") {
      submitted.current = v.id;
      setTab("review");
    }
    if (v.status === "approved") {
      syncApproval([v]);
      setTab("library");
    }
    setNotice({ pending: "검수함에 등록했습니다.", approved: "승인했습니다. 보관함에서 확인하세요.", rejected: "반려 사유를 저장했습니다." }[v.status]);
    void refresh();
  }
  return <div className="app" onDragOver={e => {
    e.preventDefault();
    if (e.dataTransfer.types.includes("Files")) setDrag(true);
  }} onDragLeave={e => { if (!e.relatedTarget) setDrag(false); }}
  onDrop={e => { e.preventDefault(); setDrag(false); void read(Array.from(e.dataTransfer.files)); }}>
    <header><div className="nav">
      <div className="brand"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#6741de" />
        <path fill="#fff" d="M7 8h16v4H11v2h10v2h4v6h-2v2H7v-4h14v-2H9v-2H7z" />
        <path fill="#a9ffd8" d="M21 4h4v4h-4z" />
      </svg>SpriteDesk</div>
      <nav>{tabs.map(([key, title, Icon]) => <button key={key} aria-current={key === tab ? "page" : undefined}
        onClick={() => { setTab(key); void refresh(); }}><Icon />{title}
        {key === "review" && pending > 0 && <strong>{pending}</strong>}</button>)}</nav>
      <div className="actions"><span className={"local" + (offline ? " offline" : "")}><Database />{offline ? "연결 오류" : "로컬 저장소"}</span>
        <button className="cli" onClick={() => setHelp(doc.parent ?? true)}><Terminal />Agent CLI</button></div>
    </div></header>
    <input ref={fileInput} aria-label="PNG 파일 선택" type="file" accept="image/png,.png" hidden
      onChange={e => { void read(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    <main>
      <div hidden={tab !== "edit"}>
        <Editor key={session} doc={doc} saved={update} notify={setNotice} open={open} dirty={setDirty} />
      </div>
      {tab !== "edit" && <Catalog key={tab} versions={versions} queue={tab === "review"}
        open={() => open(false)} refresh={refresh} update={update} cli={setHelp}
        edit={async v => { if (confirmReplace()) replace(await loadVersion(v)); }} />}
      <footer><span>SpriteDesk · v0.1.0</span><button onClick={() => { if (confirmReplace()) replace(sample()); }}>예제 다시 열기</button></footer>
    </main>
    {help && <CliHelp version={help === true ? undefined : help} close={() => setHelp(null)} />}
    {notice && <div className="toast" role="status">{notice}<button className="icon" aria-label="알림 닫기" onClick={() => setNotice("")}><X /></button></div>}
    {(drag || busy) && <div className="drop"><FolderOpen />{busy ? "PNG를 여는 중…" : "여기에 PNG를 놓으세요"}</div>}
  </div>;
}
