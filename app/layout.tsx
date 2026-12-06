import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Manhwa AI Translator - Đọc & Dịch Truyện Trực Tiếp",
  description: "Trình đọc truyện tranh Manhwa/Manga dịch đồng bộ theo thời gian thực bằng Gemini AI",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi">
      <body className="antialiased select-none">{children}</body>
    </html>
  );
}
