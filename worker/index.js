import { SamLocRoom } from "./rooms.js";
export { SamLocRoom };
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (!u.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const error = (error, status = 400) =>
      Response.json(
        { error },
        { status, headers: { "Cache-Control": "no-store" } },
      );
    if (
      (request.headers.get("Origin") &&
        request.headers.get("Origin") !== u.origin) ||
      request.headers.get("Sec-Fetch-Site") === "cross-site"
    )
      return error("Nguồn truy cập không hợp lệ", 403);
    try {
      if (u.pathname === "/api/rooms" && request.method === "POST") {
        const text = await request.text();
        if (text.length > 4096) return error("Yêu cầu quá lớn", 413);
        const data = JSON.parse(text);
        for (let i = 0; i < 5; i++) {
          const code = Array.from(
            crypto.getRandomValues(new Uint8Array(6)),
            (n) => alphabet[n % 32],
          ).join("");
          const response = await env.ROOMS.get(
            env.ROOMS.idFromName(code),
          ).fetch(
            new Request("https://room/create", {
              method: "POST",
              body: JSON.stringify({ ...data, code }),
            }),
          );
          if (response.status !== 409) return response;
        }
        return error("Chưa tạo được phòng", 503);
      }
      const m = u.pathname.match(
        /^\/api\/rooms\/([A-HJ-NP-Z2-9]{6})\/(join|socket)$/,
      );
      if (!m) return error("Mã phòng không hợp lệ", 404);
      return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(
        new Request(`https://room/${m[2]}`, request),
      );
    } catch {
      return error("Chưa xử lý được yêu cầu");
    }
  },
};
