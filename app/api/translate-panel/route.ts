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
            description: "[ymin, xmin, ymax, xmax] normalized 0-1000",
          },
          bg_color: {
            type: Type.STRING,
            description: "Hex background color of the speech bubble, e.g. #ffffff or #000000",
          },
          text_color: {
            type: Type.STRING,
            description: "Hex text color contrasting with bg_color, e.g. #000000 or #ffffff",
          },
        },
        required: ["original", "translated", "box_2d", "bg_color", "text_color"],
      },
    },
  },
  required: ["blocks"],
};

export async function POST(req: NextRequest) {
  try {
    const { imageUrl, imageBase64, mimeType, referer, sourceLang, context, apiKey } =
      await req.json();

    if (!apiKey || typeof apiKey !== "string") {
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
        ? `Ngữ cảnh ${context.length} câu thoại tiếng Việt liền trước để giữ thống nhất xưng hô và văn phong:\n- ${context.join("\n- ")}`
        : "Chưa có ngữ cảnh trước đó.";

    const prompt = `Bạn là chuyên gia dịch truyện tranh Manhwa/Manga sang tiếng Việt tự nhiên, mượt mà, đúng văn phong truyện.
Hãy phát hiện tất cả các khung thoại / hộp chữ chứa ngôn ngữ ${langHint} trong ảnh này (bỏ qua nếu chữ đã là tiếng Việt hoặc chỉ là hiệu ứng âm thanh nhỏ không quan trọng).
Với mỗi khung chữ:
- Trích xuất nội dung gốc ("original").
- Dịch sang tiếng Việt tự nhiên, sát ngữ cảnh ("translated").
- Trả về tọa độ "box_2d": [ymin, xmin, ymax, xmax] theo thang chuẩn hóa 0-1000 bao trọn vùng chữ trong khung thoại.
- Trả về "bg_color" (màu nền hex của khung thoại để che chữ gốc, thường là #ffffff hoặc #000000) và "text_color" (màu chữ hex tương phản tốt với nền).

${contextText}`;

    const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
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
        temperature: 0.2,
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
