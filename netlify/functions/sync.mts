import type { Config, Context } from "@netlify/functions"
import { getStore } from "@netlify/blobs"

// 스터디룸 기기 동기화 — 학습 체크(checks)와 단어장 별표(docs.vocab_en·vocab_ja)를 동기화 코드별로 저장한다.
// 클라이언트는 동기화 코드를 SHA-256으로 바꾼 64자리 키(k)만 보낸다.
// 서버는 그 키를 한 번 더 해시해서 저장 이름으로 쓴다.

type Item = { at?: string; [k: string]: unknown }
type Doc = { checks: Record<string, Item>; docs?: Record<string, Item>; updated?: string }
const DOC_NAMES = new Set(["vocab_en", "vocab_ja"])

const KEY_RE = /^[0-9a-f]{64}$/

async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("sr-sync:" + t))
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("")
}

function merge(a: Record<string, Item>, b: Record<string, Item>) {
  const out: Record<string, Item> = { ...a }
  for (const [k, v] of Object.entries(b || {})) {
    if (typeof k !== "string" || k.length > 40 || !v || typeof v !== "object") continue
    const cur = out[k]
    if (!cur || String(v.at || "") > String(cur.at || "")) out[k] = v
  }
  return out
}

export default async (req: Request, context: Context) => {
  const store = getStore({ name: "studyroom-sync", consistency: "strong" })
  const url = new URL(req.url)
  let k = url.searchParams.get("k") || ""
  let body: { k?: string; checks?: Record<string, Item>; docs?: Record<string, Item> } = {}
  if (req.method === "POST") {
    try { body = await req.json() } catch { return Response.json({ error: "bad_json" }, { status: 400 }) }
    k = body.k || k
  }
  if (!KEY_RE.test(k)) return Response.json({ error: "bad_key" }, { status: 400 })
  const id = "u/" + (await sha256(k))
  const cur = ((await store.get(id, { type: "json" })) as Doc | null) || { checks: {} }
  if (req.method === "GET") return Response.json(cur, { headers: { "cache-control": "no-store" } })
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 })
  const docsIn: Record<string, Item> = {}
  for (const [n, v] of Object.entries(body.docs || {})) if (DOC_NAMES.has(n)) docsIn[n] = v
  const raw = JSON.stringify(body.checks || {}) + JSON.stringify(docsIn)
  if (raw.length > 500_000) return Response.json({ error: "too_large" }, { status: 413 })
  const next: Doc = { checks: merge(cur.checks || {}, body.checks || {}), docs: merge(cur.docs || {}, docsIn), updated: new Date().toISOString() }
  await store.setJSON(id, next)
  return Response.json(next, { headers: { "cache-control": "no-store" } })
}

export const config: Config = { path: "/api/sync", method: ["GET", "POST"] }
