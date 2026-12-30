import { useState } from "react";
import { Check, Download, FolderOpen, Pencil, Pause, Play, RefreshCw, Search, Terminal } from "lucide-react";
import { fileUrl, message, review } from "@/lib/workspace";
import type { SpriteVersion } from "@/lib/types";
import { Modal, usePlayback } from "./common";

const status = { pending: "검수 대기", approved: "승인", rejected: "반려" };
const count = (v: SpriteVersion) => (v.width / v.frameWidth) * (v.height / v.frameHeight);

function Poster({ v, frame = 0 }: { v: SpriteVersion; frame?: number }) {
  const columns = v.width / v.frameWidth;
  const rows = v.height / v.frameHeight;
  const x = (frame % columns) * 100 / Math.max(1, columns - 1);
  const y = Math.floor(frame / columns) * 100 / Math.max(1, rows - 1);
  return <div className="poster">
    <div role="img" aria-label={v.name} style={{
      backgroundImage: "url(" + fileUrl(v.id) + ")",
      backgroundSize: columns * 100 + "% " + rows * 100 + "%",
      backgroundPosition: x + "% " + y + "%",
      width: "min(85cqw, " + 85 * v.frameWidth / v.frameHeight + "cqh)",
      aspectRatio: v.frameWidth + "/" + v.frameHeight,
    }} />
  </div>;
}

type Props = {
  versions: SpriteVersion[];
  queue: boolean;
  refresh: () => void;
  open: () => void;
  edit: (version: SpriteVersion) => Promise<void>;
  update: (v: SpriteVersion) => void;
  cli: (version: SpriteVersion) => void;
};

export default function Catalog({ versions, queue, refresh, open, edit, update, cli }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"pending" | "rejected">("pending");
  const [id, setId] = useState("");
  const selected = versions.find(v => v.id === id);
  const latest = new Map<string, SpriteVersion>();
  for (const v of versions) {
    if (v.status === "approved" && v.version > (latest.get(v.assetId)?.version ?? 0)) latest.set(v.assetId, v);
  }
  const list = queue ? versions.filter(v => v.status === filter) : [...latest.values()];
  const matched = list.filter(v =>
    [v.name, v.author, ...v.tags, v.frameWidth + "x" + v.frameHeight, v.assetId]
      .some(s => s.toLowerCase().includes(query.trim().toLowerCase())));
  return <>
    <div className="page-title"><div><h1>{queue ? "검수함" : "보관함"}</h1>
      <p>{queue ? "등록한 후보를 비교하고 승인하거나 반려하세요." : "승인된 스프라이트와 이전 버전을 관리하세요."}</p></div>
      <div className="actions"><button onClick={refresh} aria-label="새로고침"><RefreshCw /></button>
        <button onClick={open} className="primary"><FolderOpen />PNG 열기</button></div>
    </div>
    <div className="library-tools">
      <label className="search"><Search /><input type="search" placeholder="이름, 작가, 태그, 규격 검색" value={query} onChange={e => setQuery(e.target.value)} /></label>
      {queue && <div className="segment">
        <button aria-pressed={filter === "pending"} onClick={() => setFilter("pending")}>검수 대기</button>
        <button aria-pressed={filter === "rejected"} onClick={() => setFilter("rejected")}>반려</button>
      </div>}
    </div>
    {!matched.length && <div className="panel empty"><FolderOpen /><h2>{query ? "검색 결과가 없습니다." :
      queue ? "해당 상태의 후보가 없습니다." : "승인된 스프라이트가 없습니다."}</h2>
      <p>{query ? "검색어를 바꿔보세요." : "편집기에서 검수를 요청한 후 검수함에서 승인하세요."}</p></div>}
    <div className="cards">
      {matched.map(v => <button className="panel card" key={v.id} onClick={() => setId(v.id)}>
        <Poster v={v} />
        <span className="card-name"><b>{v.name}</b><span className="badge">v{v.version}</span></span>
        <span className="meta">{v.frameWidth} × {v.frameHeight} px · {count(v)}프레임 · {v.author}</span>
      </button>)}
    </div>
    {selected && <Detail key={selected.id} version={selected} versions={versions}
      close={() => setId("")} select={setId} edit={edit} cli={v => {setId(""); cli(v);}}
      update={v => { setId(""); update(v); }} />}
  </>;
}

function Detail({ version: v, versions, select, close, edit, update, cli }: Pick<Props,"versions"|"edit"|"update"|"cli"> & {
  version: SpriteVersion; select: (id: string) => void; close: () => void;
}) {
  const previous = versions.find(row => row.id === (v.baseId ?? v.derivedFrom));
  const siblings = versions.filter(row => row.assetId === v.assetId);
  const sameCount = !previous || count(previous) === count(v);
  const { index, play, active, select: selectFrame } = usePlayback(count(v), v.fps);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [declining, setDeclining] = useState(false);
  const [busy, setBusy] = useState(false);
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  return <Modal wide title={v.name + " · v" + v.version} close={() => { if (!busy) close(); }}>
    <div className="dialog-body form">
      <div className="compare">
        {previous && <div><Poster v={previous} frame={sameCount ? index : 0} /><p>원본 · {previous.name} v{previous.version}</p></div>}
        <div><Poster v={v} frame={index} /><p>{status[v.status]} · {v.name} v{v.version}</p></div>
      </div>
      {!sameCount && <p>프레임 개수가 달라 원본의 첫 프레임만 표시합니다.</p>}
      {count(v) > 1 && <div className="actions">
        <button aria-label={active ? "정지" : "재생"} onClick={() => play(!active)}>{active ? <Pause /> : <Play />}</button>
        <input type="range" aria-label="비교 프레임" min="0" max={count(v) - 1} value={index} onChange={e => selectFrame(e.target.valueAsNumber)} />
        <output>{index+1}/{count(v)}</output>
      </div>}
      <dl>
        <dt>작가</dt><dd>{v.author}</dd>
        <dt>출처</dt><dd>{v.source}</dd>
        <dt>사용 조건</dt><dd>{v.license}</dd>
        <dt>규격</dt><dd>{v.width} × {v.height} px · {v.frameWidth} × {v.frameHeight} px/프레임 · {v.fps} FPS</dd>
        <dt>태그</dt><dd>{v.tags.join(", ") || "없음"}</dd>
        {v.reason && <><dt>반려 사유</dt><dd>{v.reason}</dd></>}
      </dl>
      {siblings.length > 1 && <label>버전 이력<select disabled={busy} value={v.id} onChange={e => select(e.target.value)}>
        {siblings.map(row => <option key={row.id} value={row.id}>v{row.version} · {status[row.status]} · {new Date(row.createdAt).toLocaleString("ko-KR")}</option>)}
      </select></label>}
      {declining && <label>반려 사유<input maxLength={500} value={reason} placeholder="수정할 부분과 프레임 번호" onChange={e => setReason(e.target.value)} /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions end">
        {v.status === "rejected" &&
          <a className="button" href={fileUrl(v.id) + "?download=1"} download><Download />반려본 PNG 저장</a>}
        {v.status === "approved" && <>
          <button onClick={() => cli(v)}><Terminal />CLI</button>
          <a className="button" href={fileUrl(v.id) + "?download=1"} download><Download />PNG 다운로드</a>
          <button className="primary" disabled={busy} onClick={() => perform(() => edit(v))}><Pencil />편집하기</button>
        </>}
        {v.status === "pending" && (declining ? <>
          <button onClick={() => setDeclining(false)} disabled={busy}>취소</button>
          <button disabled={busy || !reason.trim()} onClick={() => perform(async () => update(await review(v.id,"rejected",reason)))}>반려 확정</button>
        </> : <>
          <button disabled={busy} onClick={() => setDeclining(true)}>반려</button>
          <button className="primary" disabled={busy} onClick={() => perform(async () => update(await review(v.id,"approved","")))}><Check />승인</button>
        </>)}
      </div>
    </div>
  </Modal>;
}
