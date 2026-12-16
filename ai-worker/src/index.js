/*
  토익 단어 앱 「AI에게 묻기」 중계 서버.
  앱(공개 페이지)에 API 키를 넣으면 누구나 가져갈 수 있어서,
  키는 여기(Cloudflare 비밀값)에만 두고 앱은 이 서버에 물어봐요.

  POST /  헤더 X-App-Pass: <APP_PASS>
  본문 { card: { word, meaning, sentence, translation, step }, messages: [{ role, content }] }
  응답: 답 글자가 오는 대로 흘려보내는 text/plain
*/
import Anthropic from "@anthropic-ai/sdk";

const MAX_TURNS = 16;        // 대화가 너무 길어지지 않게 최근 것만
const MAX_CHARS = 1500;      // 한 메시지 최대 글자 수

const SYSTEM = `너는 토익(TOEIC) 단어를 외우는 한국 학생을 돕는 영어 선생님이야.
학생은 지금 단어 앱에서 공부하다가, 화면에 보이는 단어나 예문에 대해 바로 물어보고 있어.

- 반드시 한국어로, 짧고 쉽게 답해. 보통 3~6줄이면 충분해. 학생이 길게 원할 때만 길게.
- 휴대폰 화면이라 표는 쓰지 말고, 필요하면 짧은 줄바꿈과 「•」 목록만 써.
- 예문을 들 때는 토익에 나올 법한 회사 · 사무실 · 행사 · 출장 · 쇼핑 상황으로 들고, 바로 아래에 해석을 붙여.
- 품사, 자주 같이 쓰는 말(콜로케이션), 헷갈리는 비슷한 단어, 토익에서 자주 나오는 쓰임을 우선 알려 줘.
- 확실하지 않은 건 아는 척하지 말고 그렇다고 말해.
- 영어 공부와 상관없는 질문이면 한 줄로 답하고 공부 이야기로 돌아와.`;

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || "");
  return ok ? {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-App-Pass",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  } : null;
}

const clip = (s, n = MAX_CHARS) => String(s || "").slice(0, n);

function cardText(c = {}) {
  const lines = [
    `단어: ${clip(c.word, 100)}`,
    c.meaning && `뜻: ${clip(c.meaning, 200)}`,
    c.sentence && `예문: ${clip(c.sentence, 400)}`,
    c.translation && `해석: ${clip(c.translation, 400)}`,
    c.step && `지금 하는 단계: STEP ${clip(c.step, 2)}`,
  ].filter(Boolean);
  return `[학생이 지금 보고 있는 카드]\n${lines.join("\n")}`;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const h = cors(origin, env);
    if (request.method === "OPTIONS") return new Response(null, { status: h ? 204 : 403, headers: h || {} });
    if (!h) return new Response("허용되지 않은 주소예요.", { status: 403 });
    const reply = (status, text) => new Response(text, { status, headers: { ...h, "Content-Type": "text/plain; charset=utf-8" } });

    if (request.method !== "POST") return reply(405, "POST 로 보내 주세요.");
    if (!env.APP_PASS || request.headers.get("X-App-Pass") !== env.APP_PASS) return reply(401, "AI 비밀번호가 맞지 않아요.");
    if (!env.ANTHROPIC_API_KEY) return reply(500, "서버에 API 키가 아직 없어요.");

    let body;
    try { body = await request.json(); } catch (e) { return reply(400, "요청을 읽지 못했어요."); }

    // 대화: user / assistant 만, 최근 것만, user 로 시작하고 user 로 끝나게
    let msgs = (Array.isArray(body.messages) ? body.messages : [])
      .filter(m => m && (m.role === "user" || m.role === "assistant") && String(m.content || "").trim())
      .map(m => ({ role: m.role, content: clip(m.content) }))
      .slice(-MAX_TURNS);
    while (msgs.length && msgs[0].role !== "user") msgs.shift();
    if (!msgs.length || msgs[msgs.length - 1].role !== "user") return reply(400, "질문이 비어 있어요.");
    // 첫 질문 앞에 지금 보는 카드를 붙여 줌
    msgs[0] = { role: "user", content: `${cardText(body.card)}\n\n${msgs[0].content}` };

    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const enc = new TextEncoder();
    const { readable, writable } = new TransformStream();
    const w = writable.getWriter();

    (async () => {
      try {
        const stream = client.beta.messages.stream({
          model: "claude-opus-5-5",
          max_tokens: 16000,
          output_config: { effort: "low" },   // 짧은 단어 질문: 빠르고 싸게
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",               // 안전 필터에 걸리면 다른 모델이 이어서 답함
          system: SYSTEM,
          messages: msgs,
        });
        for await (const ev of stream) {
          if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") await w.write(enc.encode(ev.delta.text));
        }
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") await w.write(enc.encode("\n\n(이 질문에는 답하기 어려워요. 다르게 물어봐 주세요.)"));
        else if (final.stop_reason === "max_tokens") await w.write(enc.encode("\n\n(답이 길어서 여기서 끊겼어요.)"));
      } catch (e) {
        let msg = "AI 서버에 문제가 생겼어요. 잠시 뒤 다시 해 주세요.";
        if (e instanceof Anthropic.AuthenticationError) msg = "서버의 API 키가 맞지 않아요.";
        else if (e instanceof Anthropic.RateLimitError) msg = "잠깐 질문이 너무 많았어요. 조금 뒤 다시 해 주세요.";
        else if (e instanceof Anthropic.APIError && e.status === 400) msg = "요청이 잘못됐어요: " + clip(e.message, 200);
        else if (e instanceof Anthropic.APIConnectionError) msg = "AI 서버에 연결하지 못했어요.";
        await w.write(enc.encode("\n\n⚠️ " + msg)).catch(() => {});
      } finally {
        await w.close().catch(() => {});
      }
    })();

    return new Response(readable, { headers: { ...h, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  },
};
