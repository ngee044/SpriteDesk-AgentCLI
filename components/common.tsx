import { useEffect, useRef, useState } from "react";
import { Check, Copy, Terminal, X } from "lucide-react";
import type { SpriteVersion } from "@/lib/types";

export function Modal({ title, close, children, wide = false }: {
  title: string; close: () => void; children: React.ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return <dialog ref={ref} className={wide ? "wide" : ""} aria-label={title}
    onCancel={e => { e.preventDefault(); close(); }}>
    <div className="modal-header"><h2>{title}</h2>
      <button className="icon" aria-label="닫기" onClick={close}><X /></button></div>
    {children}
  </dialog>;
}

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="command"><code>{text}</code>
    <button aria-label="명령 복사" className="icon" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      } catch { window.prompt("명령어를 복사하세요.", text); }
    }}>{copied ? <Check /> : <Copy />}</button></div>;
}

export function CliHelp({ version, close }: { version?: SpriteVersion; close: () => void }) {
  return <Modal title="Agent CLI" close={close}>
    <div className="dialog-body help">
      <div className="helper"><Terminal /> Rust CLI · 로컬 명령 모드</div>
      <p>웹 서버를 실행한 상태로 프로젝트 폴더에서 한 번 설치합니다.</p>
      <Command text="cargo install --path cli --locked" />
      <h3>승인된 스프라이트 검색</h3>
      <Command text='sprite find "횃불"' />
      <h3>색상 변경과 파생본 등록 계획</h3>
      <Command text={'sprite assist ' + (version?.assetId ?? '"횃불"') + ' --from ff8628 --to 4583ff --name "얼음 횃불"' +
        (version ? ' --expect-id ' + version.id : '')} />
      <p>예시 색상과 이름을 바꿔 실행하세요. 계획과 원본을 확인한 뒤 출력된 실행 옵션을 추가하면 검수함에 제출됩니다.</p>
      {version && <>
        <h3>{version.name} · v{version.version} 다운로드</h3>
        <Command text={"sprite pull " + version.assetId + " --version " + version.version + " --out sprite.png"} />
      </>}
      <h3>지정 색상 교체</h3>
      <Command text="sprite recolor sprite.png --from ff8628 --to 4984ff --out ice.png" />
      <p>자연어 모델은 아직 연결하지 않았습니다. 사용 가능한 명령은 <code>sprite --help</code>에서 확인하세요.</p>
    </div>
  </Modal>;
}

export function usePlayback(count: number, fps: number) {
  const [index, setIndex] = useState(0);
  const [playing, play] = useState(false);
  const active = playing && count > 1;
  useEffect(() => {
    if (!active) return;
    const interval = setInterval(() => setIndex(p => (p + 1) % count), 1000 / fps);
    return () => clearInterval(interval);
  }, [count, active, fps]);
  return { index: index % count, active, play, select: (i: number) => {
    play(false);
    setIndex((i + count) % count);
  } };
}
