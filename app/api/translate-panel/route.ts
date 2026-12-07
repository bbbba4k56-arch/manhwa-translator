import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const responseSchema = {
  type: Type.OBJECT,
  properties: {
    blocks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          original: { type: Type.STRING },
          translated: { type: Type.STRING },
          box_2d: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
            description:
              "[ymin, xmin, ymax, xmax] normalized 0-1000, generously covering the entire text area",
          },
          bg_color: {
            type: Type.STRING,
            description:
              "Hex background color of the speech bubble, e.g. #ffffff or #000000",
          },
          text_color: {
            type: Type.STRING,
            description:
              "Hex text color contrasting with bg_color, e.g. #000000 or #ffffff",
          },
        },
        required: ["original", "translated", "box_2d", "bg_color", "text_color"],
      },
    },
  },
  required: ["blocks"],
};

function getServerKeys(): string[] {
  const raw = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || "";
  return raw
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

export async function GET() {
  const keys = getServerKeys();
  return NextResponse.json({ serverKeyCount: keys.length });
}

export async function POST(req: NextRequest) {
  try {
    const {
      imageUrl,
      imageBase64,
      mimeType,
      referer,
      sourceLang,
      context,
      apiKey,
      keyIndex = 0,
    } = await req.json();

    let resolvedKey = typeof apiKey === "string" ? apiKey.trim() : "";
    if (!resolvedKey) {
      const serverKeys = getServerKeys();
      if (serverKeys.length > 0) {
        resolvedKey = serverKeys[keyIndex % serverKeys.length];
      }
    }

    if (!resolvedKey) {
      return NextResponse.json(
        { error: "Thiếu Gemini API Key." },
        { status: 400 }
      );
    }

    let base64Data = imageBase64;
    let resolvedMime = mimeType || "image/jpeg";

    if (!base64Data && imageUrl) {
      const imgRes = await fetch(imageUrl, {
        headers: {
          "User-Agent": IPHONE_UA,
          ...(referer ? { Referer: referer } : {}),
        },
      });
      if (!imgRes.ok) {
        return NextResponse.json(
          { error: `Không tải được ảnh để dịch (${imgRes.status})` },
          { status: 502 }
        );
      }
      resolvedMime = imgRes.headers.get("content-type") || "image/jpeg";
      const buf = Buffer.from(await imgRes.arrayBuffer());
      base64Data = buf.toString("base64");
    }

    if (!base64Data) {
      return NextResponse.json(
        { error: "Không có dữ liệu ảnh." },
        { status: 400 }
      );
    }

    const langHint =
      sourceLang === "en"
        ? "English"
        : sourceLang === "ko"
        ? "Korean"
        : "English or Korean (auto-detect)";

    const contextText =
      Array.isArray(context) && context.length > 0
        ? `Ngữ cảnh ${context.length} câu thoại liền trước để giữ đúng xưng hô và mạch truyện:\n${context
            .map((c: string | { original?: string; translated?: string }) =>
              typeof c === "string"
                ? `- ${c}`
                : `- "${c.original || ""}" => "${c.translated || ""}"`
            )
            .join("\n")}`
        : "Chưa có ngữ cảnh trước đó.";

    const prompt = `Bạn là biên dịch viên truyện tranh Manhwa/Manga chuyên nghiệp sang tiếng Việt.
Hãy phát hiện tất cả các khung thoại / hộp chữ chứa ngôn ngữ ${langHint} trong ảnh này (bỏ qua nếu chữ đã là tiếng Việt hoặc chỉ là hiệu ứng âm thanh nhỏ).

QUY TẮC DỊCH & XƯNG HÔ:
1. **Nhìn kỹ tranh trước khi dịch:** Quan sát đuôi bong bóng thoại (speech bubble tail) trỏ vào nhân vật nào (nam hay nữ, tuổi tác, mối quan hệ, biểu cảm trên mặt) để chọn đại từ xưng hô tiếng Việt thật tự nhiên, có cảm xúc (ví dụ: nữ nói với nam thường là em/anh hoặc tớ/cậu; người lạ lịch sự dùng tôi/anh/cô; bạn thân hoặc cãi nhau dùng tao/mày...). Tuyệt đối tránh nhầm giới tính người nói.
2. **Dịch mượt mà theo văn phong thoại truyện tranh**, đúng cảm xúc, không dịch khô cứng kiểu Google Dịch.

QUY TẮC TỌA ĐỘ CHE CHỮ:
- "box_2d": [ymin, xmin, ymax, xmax] (thang 0-1000) phải **bao trọn toàn bộ vùng chữ gốc** bên trong khung thoại (thà hơi rộng hơn chữ gốc một chút để che kín hết nét chữ gốc, không để chữ gốc lòi ra hai bên).
- "bg_color": màu nền hex của khung thoại (thường là #ffffff hoặc #000000).
- "text_color": màu chữ hex tương phản rõ với bg_color.

${contextText}`;

    const ai = new GoogleGenAI({ apiKey: resolvedKey });
    const result = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: resolvedMime,
                data: base64Data,
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema,
        temperature: 0.25,
      },
    });

    const text = result.text || '{"blocks":[]}';
    const parsed = JSON.parse(text);
    return NextResponse.json({ blocks: parsed.blocks || [] });
  } catch (err: unknown) {
    console.error("translate-panel error:", err);
    const message =
      err instanceof Error ? err.message : "Lỗi khi gọi Gemini API.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
