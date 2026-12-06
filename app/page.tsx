"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Eye,
  EyeOff,
  ImagePlus,
  Languages,
  Loader2,
  Sparkles,
} from "lucide-react";
import ManhwaPanel, { TranslationBlock } from "@/components/ManhwaPanel";

interface PanelItem {
  src: string;
  rawUrl?: string;
  base64?: string;
  mimeType?: string;
}

export default function HomePage() {
  const [url, setUrl] = useState("");
  const [sourceLang, setSourceLang] = useState<"auto" | "en" | "ko">("auto");
  const [apiKey, setApiKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Reader state
  const [panels, setPanels] = useState<PanelItem[]>([]);
  const [referer, setReferer] = useState("");
  const [isReading, setIsReading] = useState(false);
  const [showToolbar, setShowToolbar] = useState(true);
  const [showTranslation, setShowTranslation] = useState(true);
  const [isPeekingOriginal, setIsPeekingOriginal] = useState(false);

  // Translation state
  const [translations, setTranslations] = useState<
    Record<number, TranslationBlock[]>
  >({});
  const [panelStatus, setPanelStatus] = useState<
    Record<number, "idle" | "translating" | "done" | "error">
  >({});
  const [panelErrors, setPanelErrors] = useState<Record<number, string>>({});

  // Queue & Context Memory refs
  const queueRef = useRef<number[]>([]);
  const activeCountRef = useRef(0);
  const startedSetRef = useRef<Set<number>>(new Set());
  const contextMemoryRef = useRef<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const savedKey = localStorage.getItem("gemini_api_key");
    if (savedKey) setApiKey(savedKey);
  }, []);

  const saveApiKey = (val: string) => {
    setApiKey(val);
    localStorage.setItem("gemini_api_key", val);
  };

  const processQueue = useCallback(async () => {
    if (activeCountRef.current >= 1 || queueRef.current.length === 0) return;

    const nextIdx = queueRef.current.shift();
    if (nextIdx === undefined) return;

    const panel = panels[nextIdx];
    if (!panel) return;

    activeCountRef.current += 1;
    setPanelStatus((prev) => ({ ...prev, [nextIdx]: "translating" }));

    try {
      const res = await fetch("/api/translate-panel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageUrl: panel.rawUrl,
          imageBase64: panel.base64,
          mimeType: panel.mimeType,
          referer,
          sourceLang,
          context: contextMemoryRef.current.slice(-8),
          apiKey,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 429 || (data.error && String(data.error).includes("429"))) {
          // Vượt giới hạn 15 ảnh/phút của bản miễn phí -> tự động đợi 15s rồi dịch lại
          setTimeout(() => {
            queueRef.current.unshift(nextIdx);
            processQueue();
          }, 15000);
          return;
        }
        throw new Error(data.error || "Lỗi dịch");
      }

      const blocks: TranslationBlock[] = data.blocks || [];
      setTranslations((prev) => ({ ...prev, [nextIdx]: blocks }));
      setPanelStatus((prev) => ({ ...prev, [nextIdx]: "done" }));

      const newLines = blocks.map((b) => b.translated).filter(Boolean);
      if (newLines.length > 0) {
        contextMemoryRef.current = [
          ...contextMemoryRef.current,
          ...newLines,
        ].slice(-8);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Lỗi dịch";
      setPanelErrors((prev) => ({ ...prev, [nextIdx]: msg }));
      setPanelStatus((prev) => ({ ...prev, [nextIdx]: "error" }));
    } finally {
      // Giãn cách 4.2 giây giữa các ảnh để không vượt quá 15 ảnh/phút (Free Tier)
      setTimeout(() => {
        activeCountRef.current -= 1;
        processQueue();
      }, 4200);
    }
  }, [apiKey, panels, referer, sourceLang]);

  const handlePanelVisible = useCallback(
    (index: number) => {
      if (!showTranslation || !apiKey) return;
      if (startedSetRef.current.has(index)) return;

      startedSetRef.current.add(index);
      queueRef.current.push(index);
      processQueue();
    },
    [apiKey, processQueue, showTranslation]
  );

  const resetReaderState = () => {
    setTranslations({});
    setPanelStatus({});
    queueRef.current = [];
    activeCountRef.current = 0;
    startedSetRef.current = new Set();
    contextMemoryRef.current = [];
  };

  const handleStartReading = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!apiKey.trim()) {
      setError("Vui lòng nhập Gemini API Key trước.");
      return;
    }
    if (!url.trim()) {
      setError("Vui lòng nhập link chương truyện.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/fetch-chapter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Không thể tải chương truyện.");
        return;
      }

      const ref = data.referer || "";
      const items: PanelItem[] = (data.images as string[]).map((imgUrl) => ({
        rawUrl: imgUrl,
        src: `/api/image-proxy?url=${encodeURIComponent(imgUrl)}&referer=${encodeURIComponent(ref)}`,
      }));

      resetReaderState();
      setReferer(ref);
      setPanels(items);
      setIsReading(true);
      setShowToolbar(true);
    } catch {
      setError("Lỗi kết nối tới server.");
    } finally {
      setLoading(false);
    }
  };

  const handleLocalFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    if (!apiKey.trim()) {
      setError("Vui lòng nhập Gemini API Key trước khi chọn ảnh.");
      return;
    }

    setError("");
    const items: PanelItem[] = await Promise.all(
      Array.from(files).map(
        (file) =>
          new Promise<PanelItem>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => {
              const dataUrl = reader.result as string;
              const base64 = dataUrl.split(",")[1] || "";
              resolve({
                src: dataUrl,
                base64,
                mimeType: file.type || "image/jpeg",
              });
            };
            reader.readAsDataURL(file);
          })
      )
    );

    resetReaderState();
    setPanels(items);
    setIsReading(true);
    setShowToolbar(true);
  };

  if (isReading) {
    return (
      <div
        className="min-h-screen w-full bg-black relative"
        onClick={() => setShowToolbar((v) => !v)}
        onTouchStart={() => setIsPeekingOriginal(true)}
        onTouchEnd={() => setIsPeekingOriginal(false)}
        onMouseDown={() => setIsPeekingOriginal(true)}
        onMouseUp={() => setIsPeekingOriginal(false)}
      >
        {/* Floating Top Toolbar */}
        {showToolbar && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-4 py-3 bg-zinc-950/85 backdrop-blur-md border-b border-zinc-800"
          >
            <button
              onClick={() => setIsReading(false)}
              className="flex items-center gap-1.5 text-sm font-medium text-zinc-200 active:scale-95"
            >
              <ArrowLeft className="w-4 h-4" />
              Quay lại
            </button>

            <span className="text-xs text-zinc-400">
              Giữ màn hình để soi bản gốc
            </span>

            <button
              onClick={() => setShowTranslation((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                showTranslation
                  ? "bg-amber-500 text-black"
                  : "bg-zinc-800 text-zinc-300"
              }`}
            >
              {showTranslation ? (
                <>
                  <Eye className="w-3.5 h-3.5" /> Đang dịch
                </>
              ) : (
                <>
                  <EyeOff className="w-3.5 h-3.5" /> Tắt dịch
                </>
              )}
            </button>
          </div>
        )}

        {/* Seamless Vertical Panels */}
        <div className="w-full max-w-2xl mx-auto flex flex-col">
          {panels.map((panel, idx) => (
            <ManhwaPanel
              key={idx}
              index={idx}
              src={panel.src}
              showTranslation={showTranslation}
              isPeekingOriginal={isPeekingOriginal}
              blocks={translations[idx]}
              status={panelStatus[idx] || "idle"}
              errorMsg={panelErrors[idx]}
              onVisible={handlePanelVisible}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 mb-1">
            <Sparkles className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">
            Manhwa AI Translator
          </h1>
          <p className="text-sm text-zinc-400">
            Cuộn tới đâu dịch tới đó — tối ưu cho iPhone
          </p>
        </div>

        <form
          onSubmit={handleStartReading}
          className="space-y-4 bg-zinc-900/70 border border-zinc-800 rounded-2xl p-5"
        >
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">
              Link chương truyện (URL)
            </label>
            <input
              type="url"
              placeholder="https://..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
              <Languages className="w-3.5 h-3.5 text-amber-400" />
              Ngôn ngữ gốc
            </label>
            <select
              value={sourceLang}
              onChange={(e) =>
                setSourceLang(e.target.value as "auto" | "en" | "ko")
              }
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500"
            >
              <option value="auto">Tự động (Anh / Hàn)</option>
              <option value="en">Tiếng Anh (English)</option>
              <option value="ko">Tiếng Hàn (Korean)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">
              Gemini API Key (lưu trên máy bạn)
            </label>
            <input
              type="password"
              placeholder="AIza..."
              value={apiKey}
              onChange={(e) => saveApiKey(e.target.value)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
            />
          </div>

          {error && (
            <div className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-xl p-3">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-black font-semibold py-3 text-sm transition flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Đang tải chương...
              </>
            ) : (
              "Bắt đầu đọc"
            )}
          </button>
        </form>

        <div className="text-center space-y-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleLocalFiles}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 py-3 text-sm text-zinc-300 font-medium flex items-center justify-center gap-2"
          >
            <ImagePlus className="w-4 h-4 text-amber-400" />
            Hoặc chọn ảnh trực tiếp từ iPhone
          </button>
          <p className="text-[11px] text-zinc-500">
            Dùng nút này nếu trang web truyện bật chặn Cloudflare.
          </p>
        </div>
      </div>
    </main>
  );
}
