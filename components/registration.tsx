import { useRef, useState } from "react";
import { UploadCloud } from "lucide-react";
import { Modal } from "./common";
import { dimensions, message, submitVersion, type Document, type Sheet } from "@/lib/workspace";
import type { SpriteVersion } from "@/lib/types";

export default function Registration({ doc, sheet, close, saved }: {
  doc: Document; sheet: Sheet; close: () => void; saved: (version: SpriteVersion) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef("");
  const parent = doc.parent;
  const [mode, setMode] = useState("revision");
  const [name, setName] = useState(doc.label);
  const { count } = dimensions(sheet);
  return <Modal title="검수 요청" close={() => { if (!busy) close(); }}>
    <form className="dialog-body form" onChange={() => { requestId.current = ""; }}
      onSubmit={async event => {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(event.currentTarget);
        requestId.current ||= crypto.randomUUID();
        data.set("requestId", requestId.current);
        if (parent) data.set(mode === "derived" ? "derivedFrom" : "baseId", parent.id);
        setBusy(true);
        setError("");
        try { saved(await submitVersion(doc, sheet, data)); }
        catch (e) { setError(message(e)); setBusy(false); }
      }}>
      <div className="helper">PNG · {sheet.image.width} × {sheet.image.height} px · {count}프레임 · {sheet.fps} FPS</div>
      <fieldset disabled={busy}>
        {parent && <label>저장 방식<select value={mode} onChange={e => {
          setMode(e.target.value);
          if (name === doc.label || name === doc.label + " 파생본") {
            setName(doc.label + (e.target.value === "derived" ? " 파생본" : ""));
          }
        }}>
          <option value="revision">기존 리소스의 새 버전</option>
          <option value="derived">별도 리소스 만들기 (파생본)</option>
        </select></label>}
        <label>이름<input name="name" required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
        <div className="pair">
          <label>작가<input name="author" required maxLength={100} defaultValue={parent?.author ?? (doc.example ? "SpriteDesk" : "")} placeholder="예: 홍길동" /></label>
          <label>출처<input name="source" required maxLength={500} defaultValue={parent?.source ?? (doc.example ? "내장 예제" : "")} placeholder="직접 제작 또는 URL" /></label>
        </div>
        <label>사용 조건<input name="license" required maxLength={500} placeholder="예: 프로젝트 내부에서만 사용" defaultValue={parent?.license ?? (doc.example ? "시연용" : "")} /></label>
        <label>태그 (선택)<input name="tags" placeholder="쉼표로 구분" defaultValue={parent?.tags.join(", ") ?? (doc.example ? "불꽃, 소품" : "")} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary fill" type="submit"><UploadCloud />{busy ? "저장 중…" : "검수함에 등록"}</button>
      </fieldset>
    </form>
  </Modal>;
}
