import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft, ChevronRight, Download, FolderOpen, Grid3X3,
  Minus, Pause, Play, Plus, Redo2, Undo2, Upload, SquareDashed
} from "lucide-react";
import { paint } from "@/lib/browser-png";
import { splitSheet, type Raster } from "@/lib/pixels";
import { dimensions, downloadPng, message, palette, pixelHex, type Document, type Sheet } from "@/lib/workspace";
import type { SpriteVersion } from "@/lib/types";
import EditTools from "./edit-tools";
import { usePlayback } from "./common";
import Registration from "./registration";

function PixelView({ image, pick, zoom = 1, grid = false }: {
  image: Raster; pick?: (color: string) => void; zoom?: number; grid?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) paint(ref.current, image); }, [image]);
  return <div className={"pixels" + (grid ? " grid" : "")}
    style={{ aspectRatio: image.width + "/" + image.height,
      width: "min(100cqw, " + 100 * image.width / image.height + "cqh)",
      transform: "scale(" + zoom + ")", backgroundSize: 100/image.width + "% " + 100/image.height + "%" }}>
    <canvas ref={ref} aria-label="픽셀 미리보기" onClick={pick ? event => {
      const bounds = event.currentTarget.getBoundingClientRect();
      const x = Math.floor((event.clientX - bounds.left) * image.width / bounds.width);
      const y = Math.floor((event.clientY - bounds.top) * image.height / bounds.height);
      const i = 4 * (y * image.width + x);
      if (image.data[i + 3]) pick(pixelHex(image.data, i));
    } : undefined} />
  </div>;
}

type Props = {
  doc: Document;
  open: (multiple: boolean) => void;
  notify: (s: string) => void;
  saved: (v: SpriteVersion) => void;
  dirty: (value: boolean) => void;
};

export default function Editor({ doc, open, saved, notify, dirty }: Props) {
  const [past, setPast] = useState<Sheet[]>([]);
  const [sheet, setSheet] = useState(doc.sheet);
  const [future, setFuture] = useState<Sheet[]>([]);
  const [register, setRegister] = useState(false);
  const [overview, setOverview] = useState(false);
  const [grid, setGrid] = useState(false);
  const [background, setBackground] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [from, setFrom] = useState(() => doc.example ? "#ff8628" : palette(doc.sheet.image)[0] ?? "#ffffff");
  const { image, frameWidth, frameHeight, fps } = sheet;
  const { count } = dimensions(sheet);
  const playback = usePlayback(count, fps);
  const { index, active, select, play } = playback;
  const frames = useMemo(() => image.width === frameWidth && image.height === frameHeight ? [image] :
    splitSheet(image, frameWidth, frameHeight), [image, frameWidth, frameHeight]);

  function change(next: Sheet) {
    const limit = Math.min(20, Math.max(1, Math.floor(64 * 1024 * 1024 / image.data.byteLength)));
    setPast([...past, sheet].slice(-limit));
    setFuture([]);
    setSheet(next);
    select(Math.min(index, dimensions(next).count - 1));
    dirty(true);
  }

  function step(undo: boolean) {
    const source = undo ? past : future;
    const next = source.at(-1);
    if (!next) return;
    if (undo) { setPast(source.slice(0,-1)); setFuture([...future, sheet]); }
    else { setFuture(source.slice(0,-1)); setPast([...past, sheet]); }
    setSheet(next);
    select(0);
    dirty(next !== doc.sheet);
  }

  function download(frame: boolean) {
    const name = doc.label + (frame ? "-" + (index + 1) : "");
    void downloadPng(frame ? frames[index] : image, name).catch(e => notify(message(e)));
  }

  return <>
    <div className="page-title">
      <div><div className="heading"><h1>{doc.label}</h1>
        <span className="badge">{doc.example ? "예제" : doc.parent ? "v" + doc.parent.version : "로컬 파일"}</span>
      </div>
      <div className="meta">PNG <i /> {image.width} × {image.height} px <i /> {count}프레임</div></div>
      <div className="actions">
        <button onClick={() => open(false)}><FolderOpen />PNG 열기</button>
        <button onClick={() => download(false)}><Download />다운로드</button>
        <button className="primary" onClick={() => { play(false); setRegister(true); }}><Upload />검수 요청</button>
      </div>
    </div>
    <div className="workbench">
      <section className="panel viewport" aria-label="캔버스">
        <div className="tool-row">
          <div className="segment">
            <button aria-pressed={!overview} onClick={() => setOverview(false)}>프레임</button>
            <button aria-pressed={overview} onClick={() => { setOverview(true); play(false); }}>전체 시트</button>
          </div>
          <div className="actions compact">
            <button className="icon" aria-label="실행 취소" title="실행 취소" disabled={!past.length} onClick={() => step(true)}><Undo2 /></button>
            <button className="icon" aria-label="다시 실행" title="다시 실행" disabled={!future.length} onClick={() => step(false)}><Redo2 /></button>
            <span className="divider" />
            <button className="icon" aria-label="배경 전환" title="배경 전환" onClick={() => setBackground((background + 1) % 3)}><SquareDashed /></button>
            <button className="icon" aria-label="픽셀 격자" title="픽셀 격자" aria-pressed={grid} onClick={() => setGrid(!grid)}><Grid3X3 /></button>
          </div>
        </div>
        <div className={"stage bg-" + background}>
          <div className="fit">
            <PixelView image={overview ? image : frames[index]} pick={setFrom} zoom={zoom} grid={grid} />
          </div>
          <div className="zoom">
            <button className="icon" aria-label="축소" disabled={zoom <= 0.25} onClick={() => setZoom(zoom - 0.25)}><Minus /></button>
            <button title="화면 맞춤" onClick={() => setZoom(1)}>{zoom === 1 ? "맞춤" : Math.round(zoom * 100) + "%"}</button>
            <button className="icon" aria-label="확대" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.25)}><Plus /></button>
          </div>
          <span className="size-info">{overview ? image.width : frameWidth} × {overview ? image.height : frameHeight} px</span>
        </div>
        <div className="timeline">
          <div className="tool-row">
            <div className="actions compact">
              <button className="icon" aria-label="이전 프레임" disabled={count < 2} onClick={() => {setOverview(false); select(index-1);}}><ChevronLeft /></button>
              <button className="icon play" aria-label={active ? "정지" : "재생"} disabled={count < 2}
                onClick={() => { setOverview(false); play(!active); }}>{active ? <Pause /> : <Play />}</button>
              <button className="icon" aria-label="다음 프레임" disabled={count < 2} onClick={() => {setOverview(false); select(index+1);}}><ChevronRight /></button>
              <span className="counter">{index + 1} <em>/ {count}</em></span>
            </div>
            <div className="actions">
              <label className="fps"><input type="number" min="1" max="60" key={fps} defaultValue={fps} aria-label="재생 속도"
                onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
                onBlur={e => {
                  const n = e.target.valueAsNumber;
                  if (!Number.isInteger(n) || n < 1 || n > 60) {
                    e.target.value = String(fps);
                    notify("재생 속도는 1~60 사이의 정수로 입력하세요.");
                  } else if (fps !== n) change({ ...sheet, fps: n });
                }} />FPS</label>
              <button className="icon" title="현재 프레임 다운로드" aria-label="현재 프레임 다운로드" onClick={() => download(true)}><Download /></button>
            </div>
          </div>
          <div className="film">
            {frames.map((frame, i) =>
              <button className="thumb" aria-label={"프레임 " + (i+1)} aria-pressed={index === i && !overview}
                key={i} onClick={() => { setOverview(false); select(i); }}>
                <PixelView image={frame} /><span>{i+1}</span>
              </button>)}
            <button className="add" aria-label="여러 PNG로 새 시트 만들기" title="여러 PNG로 새 시트 만들기" onClick={() => open(true)}><Plus /></button>
          </div>
        </div>
      </section>
      <EditTools sheet={sheet} change={change} merge={() => open(true)} from={from} pick={setFrom} notify={notify} />
    </div>
    {register && <Registration doc={doc} sheet={sheet} close={() => setRegister(false)} saved={v => {
      setRegister(false); dirty(false); saved(v);
    }} />}
  </>;
}
