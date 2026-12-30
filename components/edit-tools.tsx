import { useMemo, useState } from "react";
import { ArrowRight, Blend, Eraser, Grid2X2, Maximize2, Pipette, Plus, Scaling } from "lucide-react";
import { dimensions, message, palette, type Sheet } from "@/lib/workspace";
import { mergeSheet, recolor, removeBackground, resize, splitSheet } from "@/lib/pixels";

const tools = [
  ["color", "색상 교체", Blend],
  ["resize", "크기 조절", Scaling],
  ["sheet", "시트 편집", Grid2X2],
  ["erase", "배경 제거", Eraser],
] as const;

type Props = { sheet: Sheet; change: (next: Sheet) => void; merge: () => void;
  from: string; pick: (value: string) => void; notify: (text: string) => void };

export default function EditTools({ sheet, change, merge, from, pick, notify }: Props) {
  const [tool, setTool] = useState<typeof tools[number][0]>("color");
  const [tolerance, setTolerance] = useState(0);
  const [to, setTo] = useState("#4583ff");
  const { image, frameWidth, frameHeight } = sheet;
  const { columns, rows, count } = dimensions(sheet);
  const colors = useMemo(() => palette(image), [image]);
  const erase = tool === "erase";
  return <aside className="panel tools">
    <h2>편집 도구</h2>
    <div className="tool-grid">
      {tools.map(([key, label, Icon]) =>
        <button key={key} aria-pressed={tool === key} onClick={() => setTool(key)}><Icon />{label}</button>
      )}
    </div>
    <hr />
    {tool === "color" || erase ? <>
      <div className="section-line"><h3>{erase ? "배경 색상" : "색상 팔레트"}</h3>
        <Pipette aria-label="캔버스에서 색상 선택" size={16} /></div>
      <div className="swatches">
        {colors.map(color => <button key={color} style={{ background: color }} aria-label={color}
          title={color} aria-pressed={from === color} onClick={() => pick(color)} />)}
      </div>
      <p>{erase ? "바깥 테두리에서 이어진 색만 투명해집니다." : "캔버스를 클릭해 원하는 색을 추출하세요."}</p>
      <div className="color-pair">
        <Color label={erase ? "제거할 색" : "원본 색상"} value={from} set={pick} />
        {!erase && <><ArrowRight size={15} /><Color label="변경 색상" value={to} set={setTo} /></>}
      </div>
      <div className="section-line"><label htmlFor="tolerance">허용 오차</label><output>{tolerance}</output></div>
      <input id="tolerance" type="range" min={0} max={255} value={tolerance}
        onChange={e => setTolerance(e.target.valueAsNumber)} />
      <button className="primary fill bottom" onClick={() => {
        try {
          const next = erase ? removeBackground(image, from, tolerance) : recolor(image, from, to, tolerance);
          if (!next.data.some((v,i) => image.data[i] !== v)) {
            notify("바뀐 픽셀이 없습니다. 색상이나 허용 오차를 확인하세요.");
            return;
          }
          change({ ...sheet, image: next });
          if (!erase) pick(to);
          notify(erase ? "배경을 제거했습니다." : "전체 시트에 색상을 적용했습니다.");
        } catch (e) { notify(message(e)); }
      }}>{erase ? "배경 제거 적용" : "색상 교체 적용"}</button>
    </> : tool === "resize" ?
      <form className="form" key={"resize-" + frameWidth + "-" + frameHeight} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const w = Number(form.get("width")), h = Number(form.get("height"));
        try {
          change({ ...sheet, frameWidth: w, frameHeight: h, image: resize(image, w * columns, h * rows) });
        } catch (e) { notify(message(e)); }
      }}>
        <h3>프레임 크기</h3>
        <p>모든 프레임을 최근접 방식으로 확대하거나 축소합니다.</p>
        <Sizes w={frameWidth} h={frameHeight} />
        <button className="primary fill"><Maximize2 />크기 적용</button>
      </form> :
      <div className="form" key={"sheet-" + frameWidth + "-" + frameHeight + "-" + columns}>
        <form className="form" onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const next = { ...sheet, frameWidth: Number(form.get("width")), frameHeight: Number(form.get("height")) };
          try { dimensions(next); change(next); } catch (e) { notify(message(e)); }
        }}>
          <h3>프레임 분할</h3>
          <p>시트 {image.width} × {image.height} px · 좌상단부터 행 순서로 나눕니다.</p>
          <Sizes w={frameWidth} h={frameHeight} />
          <button className="primary fill">시트 분할</button>
        </form>
        {count > 1 && <form className="form" onSubmit={event => {
          event.preventDefault();
          const value = Number(new FormData(event.currentTarget).get("columns"));
          try { change({ ...sheet, image: mergeSheet(splitSheet(image, frameWidth, frameHeight), value) }); }
          catch (e) { notify(message(e)); }
        }}>
          <label>병합 열 수<select name="columns" defaultValue={columns}>
            {Array.from({length: count}, (_,i) => i+1).filter(n => count % n === 0).map(n =>
              <option key={n} value={n}>{n}열 × {count/n}행</option>)}
          </select></label>
          <button className="fill">프레임 재배치</button>
        </form>}
        <button className="fill" onClick={merge}><Plus />여러 PNG로 새 시트 만들기</button>
      </div>}
  </aside>;
}

function Sizes({ w, h }: { w: number; h: number }) {
  return <div className="pair">
    <label>가로 (px)<input required type="number" min={1} max={4096} name="width" defaultValue={w} /></label>
    <label>세로 (px)<input required type="number" min={1} max={4096} name="height" defaultValue={h} /></label>
  </div>;
}

function Color({label, value, set}: {label: string; value: string; set: (color: string) => void}) {
  return <div className="color-control"><label>{label}
    <span className="color-field">
      <input aria-label={label + " 선택"} type="color" value={value} onChange={e => set(e.target.value)} />
      <input aria-label={label} key={value} defaultValue={value.toUpperCase()} maxLength={7}
        onFocus={e => e.target.select()}
        onChange={e => {
          const hex = e.target.value.trim();
          if (/^#[a-f0-9]{6}$/i.test(hex)) set(hex.toLowerCase());
        }}
        onBlur={e => { e.target.value = value.toUpperCase(); }} />
    </span>
  </label></div>;
}
