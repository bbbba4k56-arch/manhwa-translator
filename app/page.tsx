"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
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

interface ContextEntry {
  original: string;
  translated: string;
}

export default function HomePage() {
  const [url, setUrl] = useState("");
  const [sourceLang, setSourceLang] = useState<"auto" | "en" | "ko">("auto");
  const [apiKey, setApiKey] = useState("");
  const [serverKeyCount, setServerKeyCount] = useState(0);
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
  const queuedSetRef = useRef<Set<number>>(new Set());
  const doneSetRef = useRef<Set<number>>(new Set());
  const retryCountRef = useRef<Record<number, number>>({});
  const contextMemoryRef = useRef<ContextEntry[]>([]);
  const keyCursorRef = useRef(0);
  const lastDispatchAtRef = useRef(0);
  const dispatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const savedKey = localStorage.getItem("gemini_api_key");
    if (savedKey) setApiKey(savedKey);

    fetch("/api/translate-panel")
      .then((r) => r.json())
      .then((d) => {
        if (typeof d.serverKeyCount === "number") {
          setServerKeyCount(d.serverKeyCount);
        }
      })
      .catch(() => {});
  }, []);

  const saveApiKey = (val: string) => {
    setApiKey(val);
    localStorage.setItem("gemini_api_key", val);
  };

  const getUserKeys = useCallback(() => {
    return apiKey
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
  }, [apiKey]);

  const effectiveKeyCount = Math.max(
    1,
    getUserKeys().length > 0 ? getUserKeys().length : serverKeyCount
  );

  const processQueue = useCallback(() => {
    const maxInFlight = Math.min(4, effectiveKeyCount * 2);
    if (activeCountRef.current >= maxInFlight || queueRef.current.length === 0) {
      return;
    }

    // Nhịp khởi động đều đặn: 1 key = 4.1s/lượt, 2 key = 2.05s/lượt (~29 ảnh/phút)
    const minIntervalMs = Math.max(1000, Math.ceil(4100 / effectiveKeyCount));
    const now = Date.now();
    const elapsed = now - lastDispatchAtRef.current;

    if (elapsed < minIntervalMs) {
      if (!dispatchTimerRef.current) {
        dispatchTimerRef.current = setTimeout(() => {
          dispatchTimerRef.current = null;
          processQueue();
        }, minIntervalMs - elapsed);
      }
      return;
    }

    const nextIdx = queueRef.current.shift();
    if (nextIdx === undefined) return;
    if (doneSetRef.current.has(nextIdx)) {
      processQueue();
      return;
    }

    const panel = panels[nextIdx];
    if (!panel) return;

    lastDispatchAtRef.current = Date.now();

    const userKeys = getUserKeys();
    const currentCursor = keyCursorRef.current;
    keyCursorRef.current += 1;

    const chosenUserKey =
      userKeys.length > 0 ? userKeys[currentCursor % userKeys.length] : "";

    activeCountRef.current += 1;
    setPanelStatus((prev) => ({ ...prev, [nextIdx]: "translating" }));

    // Lên lịch phóng ảnh tiếp theo đúng nhịp nếu vẫn còn chỗ trong pipeline
    if (activeCountRef.current < maxInFlight && queueRef.current.length > 0) {
      processQueue();
    }

    (async () => {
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
            context: contextMemoryRef.current.slice(-10),
            apiKey: chosenUserKey,
            keyIndex: currentCursor,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          const errText = String(data.error || "");
          const isTransient =
            res.status === 429 ||
            res.status === 503 ||
            errText.includes("429") ||
            errText.includes("503") ||
            errText.includes("UNAVAILABLE") ||
            errText.includes("high demand");

          const retries = retryCountRef.current[nextIdx] || 0;
          if (isTransient && retries < 3) {
            retryCountRef.current[nextIdx] = retries + 1;
            const waitMs = res.status === 429 ? 10000 : 3000;
            setTimeout(() => {
              queueRef.current.unshift(nextIdx);
              processQueue();
            }, waitMs);
            return;
          }
          throw new Error(data.error || "Lỗi dịch");
        }

        const blocks: TranslationBlock[] = data.blocks || [];
        doneSetRef.current.add(nextIdx);
        setTranslations((prev) => ({ ...prev, [nextIdx]: blocks }));
        setPanelStatus((prev) => ({ ...prev, [nextIdx]: "done" }));

        const newEntries: ContextEntry[] = blocks
          .filter((b) => b.translated)
          .map((b) => ({ original: b.original, translated: b.translated }));

        if (newEntries.length > 0) {
          contextMemoryRef.current = [
            ...contextMemoryRef.current,
            ...newEntries,
          ].slice(-10);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Lỗi dịch";
        setPanelErrors((prev) => ({ ...prev, [nextIdx]: msg }));
        setPanelStatus((prev) => ({ ...prev, [nextIdx]: "error" }));
      } finally {
        activeCountRef.current -= 1;
        processQueue();
      }
    })();
  }, [effectiveKeyCount, getUserKeys, panels, referer, sourceLang]);

  // Tự động xếp hàng dịch trước toàn bộ chương ngay khi mở truyện
  useEffect(() => {
    if (!isReading || !showTranslation || panels.length === 0) return;
    if (getUserKeys().length === 0 && serverKeyCount === 0) return;

    for (let i = 0; i < panels.length; i++) {
      if (!queuedSetRef.current.has(i) && !doneSetRef.current.has(i)) {
        queuedSetRef.current.add(i);
        queueRef.current.push(i);
      }
    }
    processQueue();
  }, [isReading, showTranslation, panels, getUserKeys, serverKeyCount, processQueue]);

  // Nếu người dùng cuộn tới ảnh chưa dịch xong, ưu tiên đẩy lên đầu hàng đợi
  const handlePanelVisible = useCallback(
    (index: number) => {
      if (!showTranslation) return;
      if (getUserKeys().length === 0 && serverKeyCount === 0) return;
      if (doneSetRef.current.has(index)) return;

      const pos = queueRef.current.indexOf(index);
      if (pos > 0) {
        queueRef.current.splice(pos, 1);
        queueRef.current.unshift(index);
      } else if (pos === -1 && !queuedSetRef.current.has(index)) {
        queuedSetRef.current.add(index);
        queueRef.current.unshift(index);
      }
      processQueue();
    },
    [getUserKeys, processQueue, serverKeyCount, showTranslation]
  );

  const resetReaderState = () => {
    setTranslations({});
    setPanelStatus({});
    setPanelErrors({});
    queueRef.current = [];
    activeCountRef.current = 0;
    queuedSetRef.current = new Set();
    doneSetRef.current = new Set();
    retryCountRef.current = {};
    contextMemoryRef.current = [];
    lastDispatchAtRef.current = 0;
    if (dispatchTimerRef.current) {
      clearTimeout(dispatchTimerRef.current);
      dispatchTimerRef.current = null;
    }
  };

  const hasAnyKey = getUserKeys().length > 0 || serverKeyCount > 0;

  const handleStartReading = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!hasAnyKey) {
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
    if (!hasAnyKey) {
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

  const doneCount = Object.values(panelStatus).filter((s) => s === "done").length;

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
              Đã dịch {doneCount}/{panels.length} ảnh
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
            Tự động dịch trước cả chương — tối ưu cho iPhone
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
              Gemini API Key (nhập nhiều key cách nhau bằng dấu phẩy)
            </label>
            {serverKeyCount > 0 && (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 bg-emerald-950/40 border border-emerald-900/60 rounded-lg px-2.5 py-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                Đã gắn sẵn {serverKeyCount} API Key trên Vercel (có thể bỏ trống ô dưới)
              </div>
            )}
            <input
              type="password"
              placeholder={
                serverKeyCount > 0
                  ? "Để trống để dùng Key đã cài trên Vercel..."
                  : "Key1, Key2..."
              }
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
