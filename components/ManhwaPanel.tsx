"use client";

import React, { useEffect, useRef, useState } from "react";

export interface TranslationBlock {
  original: string;
  translated: string;
  box_2d: [number, number, number, number]; // [ymin, xmin, ymax, xmax] 0-1000
  bg_color: string;
  text_color: string;
}

interface ManhwaPanelProps {
  index: number;
  src: string;
  isLocal?: boolean;
  showTranslation: boolean;
  isPeekingOriginal: boolean;
  blocks?: TranslationBlock[];
  status: "idle" | "translating" | "done" | "error";
  errorMsg?: string;
  onVisible: (index: number) => void;
}

export default function ManhwaPanel({
  index,
  src,
  showTranslation,
  isPeekingOriginal,
  blocks = [],
  status,
  errorMsg,
  onVisible,
}: ManhwaPanelProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [imgSize, setImgSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          onVisible(index);
        }
      },
      { rootMargin: "400px 0px" }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [index, onVisible]);

  const updateSize = () => {
    if (containerRef.current) {
      setImgSize({
        width: containerRef.current.clientWidth,
        height: containerRef.current.clientHeight,
      });
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full bg-zinc-950 overflow-hidden"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={`Trang ${index + 1}`}
        className="w-full h-auto block select-none pointer-events-none"
        loading="lazy"
        onLoad={updateSize}
      />

      {status === "translating" && showTranslation && (
        <div className="absolute top-2 right-2 px-2 py-1 rounded-full bg-black/70 text-[11px] text-amber-300 backdrop-blur-sm pointer-events-none">
          Đang dịch...
        </div>
      )}

      {status === "error" && showTranslation && (
        <div className="absolute top-2 right-2 max-w-[80%] px-2.5 py-1 rounded-lg bg-red-950/90 border border-red-700 text-[11px] text-red-200 backdrop-blur-sm pointer-events-none">
          Lỗi dịch: {errorMsg || "Không xác định"}
        </div>
      )}

      {showTranslation &&
        blocks.map((block, bIdx) => {
          const [ymin, xmin, ymax, xmax] = block.box_2d;
          // Nới nhẹ khung che thêm ~1.5% mỗi chiều để che kín các nét chữ gốc ở rìa
          const padY = 1.2;
          const padX = 1.5;
          const topPct = Math.max(0, (ymin / 1000) * 100 - padY);
          const leftPct = Math.max(0, (xmin / 1000) * 100 - padX);
          const rawHeight = Math.max(((ymax - ymin) / 1000) * 100, 2);
          const rawWidth = Math.max(((xmax - xmin) / 1000) * 100, 4);
          const heightPct = Math.min(100 - topPct, rawHeight + padY * 2);
          const widthPct = Math.min(100 - leftPct, rawWidth + padX * 2);

          // Tính font-size ước lượng vừa khít hộp thoại
          const boxPxW = (widthPct / 100) * (imgSize.width || 390);
          const boxPxH = (heightPct / 100) * (imgSize.height || 600);
          const area = boxPxW * boxPxH;
          const charCount = Math.max(block.translated.length, 1);
          const estimatedFont = Math.sqrt(area / (charCount * 1.4));
          const fontSize = Math.max(9, Math.min(17, Math.floor(estimatedFont)));

          return (
            <div
              key={bIdx}
              style={{
                top: `${topPct}%`,
                left: `${leftPct}%`,
                width: `${widthPct}%`,
                height: `${heightPct}%`,
                backgroundColor: block.bg_color || "#ffffff",
                color: block.text_color || "#000000",
                fontSize: `${fontSize}px`,
                lineHeight: 1.2,
              }}
              className={`absolute flex items-center justify-center text-center font-semibold p-1.5 rounded-md transition-opacity duration-150 pointer-events-none overflow-hidden ${
                isPeekingOriginal ? "opacity-0" : "opacity-100"
              }`}
            >
              <span className="break-words w-full">{block.translated}</span>
            </div>
          );
        })}
    </div>
  );
}
