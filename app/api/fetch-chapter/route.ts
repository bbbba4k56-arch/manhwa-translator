import { NextRequest, NextResponse } from "next/server";
import * as cheerio from "cheerio";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const BLOCKED_IMAGE_PATTERNS = [
  /logo/i,
  /icon/i,
  /avatar/i,
  /banner/i,
  /ads/i,
  /advert/i,
  /spinner/i,
  /loading/i,
  /placeholder/i,
  /emoji/i,
  /badge/i,
  /\.svg(\?|$)/i,
  /\.gif(\?|$)/i,
];

export async function POST(req: NextRequest) {
  try {
    const { url } = await req.json();
    if (!url || typeof url !== "string") {
      return NextResponse.json(
        { error: "Vui lòng nhập URL chương truyện hợp lệ." },
        { status: 400 }
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url.trim());
    } catch {
      return NextResponse.json(
        { error: "URL không đúng định dạng (cần có https://...)." },
        { status: 400 }
      );
    }

    const response = await fetch(parsedUrl.toString(), {
      headers: {
        "User-Agent": IPHONE_UA,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
        Referer: parsedUrl.origin + "/",
      },
      redirect: "follow",
    });

    const html = await response.text();

    if (
      response.status === 403 ||
      response.status === 503 ||
      html.includes("Just a moment...") ||
      html.includes("cf-browser-verification") ||
      html.includes("Enable JavaScript and cookies to continue")
    ) {
      return NextResponse.json(
        {
          error:
            "Trang web này đang bật chống bot (Cloudflare). Bạn hãy lưu ảnh chương truyện về iPhone rồi dùng nút 'Chọn ảnh từ máy' ở trang chủ nhé!",
        },
        { status: 403 }
      );
    }

    if (!response.ok) {
      return NextResponse.json(
        { error: `Không thể tải trang (HTTP ${response.status}).` },
        { status: response.status }
      );
    }

    const $ = cheerio.load(html);
    const seen = new Set<string>();
    const images: string[] = [];

    $("img").each((_, el) => {
      const candidates = [
        $(el).attr("data-src"),
        $(el).attr("data-original"),
        $(el).attr("data-lazy-src"),
        $(el).attr("data-url"),
        $(el).attr("src"),
      ];

      const rawSrc = candidates.find((c) => c && c.trim().length > 0)?.trim();
      if (!rawSrc || rawSrc.startsWith("data:")) return;

      let absoluteUrl: string;
      try {
        absoluteUrl = new URL(rawSrc, parsedUrl.toString()).toString();
      } catch {
        return;
      }

      if (BLOCKED_IMAGE_PATTERNS.some((p) => p.test(absoluteUrl))) return;

      const widthAttr = Number($(el).attr("width") || 0);
      const heightAttr = Number($(el).attr("height") || 0);
      if ((widthAttr > 0 && widthAttr < 150) || (heightAttr > 0 && heightAttr < 150)) {
        return;
      }

      if (!seen.has(absoluteUrl)) {
        seen.add(absoluteUrl);
        images.push(absoluteUrl);
      }
    });

    if (images.length === 0) {
      return NextResponse.json(
        {
          error:
            "Không tìm thấy ảnh truyện trên trang này (có thể trang tải ảnh bằng JavaScript). Bạn hãy thử dùng chế độ 'Chọn ảnh từ máy'.",
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      images,
      referer: parsedUrl.origin + "/",
    });
  } catch (err) {
    console.error("fetch-chapter error:", err);
    return NextResponse.json(
      { error: "Lỗi kết nối khi tải chương truyện." },
      { status: 500 }
    );
  }
}
