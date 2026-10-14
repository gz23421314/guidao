import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "轨道 · 工作台数据服务",
  description: "项目与任务工作台的安全数据服务和管理员初始化。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
