import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SpriteDesk · Agent CLI",
  description: "작가와 개발자를 위한 로컬 스프라이트 편집 및 검수 작업실",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ko"><body>{children}</body></html>;
}
