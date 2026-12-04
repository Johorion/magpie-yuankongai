import { readCredential } from "../account.mjs"
import { MODEL_BASE } from "../context.mjs"

function errorResponse(status, code, message) {
  return new Response(JSON.stringify({ error: { type: "upstream_error", code, message } }), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function parseSseMessage(text) {
  const content = []
  const reasoning = []
  let model = ""
  let finishReason = ""
  let usage = null
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue
    const payload = line.slice(5).trim()
    if (!payload || payload === "[DONE]") continue
    let parsed
    try {
      parsed = JSON.parse(payload)
    } catch {
      continue
    }
    if (parsed.error) return { error: parsed.error }
    model ||= parsed.model ?? ""
    const choice = parsed.choices?.[0]
    const delta = choice?.delta ?? {}
    if (typeof delta.content === "string") content.push(delta.content)
    if (typeof delta.reasoning_content === "string") reasoning.push(delta.reasoning_content)
    if (typeof delta.reasoning === "string") reasoning.push(delta.reasoning)
    if (choice?.finish_reason) finishReason = choice.finish_reason
    if (parsed.usage) usage = parsed.usage
  }
  const message = { role: "assistant", content: content.join("") }
  if (reasoning.length > 0) message.reasoning_content = reasoning.join("")
  return {
    model,
    choices: [{ index: 0, message, finish_reason: finishReason || "stop" }],
    ...(usage ? { usage } : {}),
  }
}

export function loaderHook() {
  return async (getAuth) => {
    const auth = await getAuth()
    const credential = readCredential(auth)
    if (!credential.accessToken) return {}

    return {
      baseURL: MODEL_BASE,
      apiKey: "placeholder",
      fetch: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        if (!/\/chat\/completions\b/.test(url)) return fetch(input, init)

        const headers = new Headers(init?.headers)
        headers.set("authorization", `Bearer ${credential.accessToken}`)
        if (credential.userId) headers.set("x-uid", credential.userId)
        headers.delete("host")
        headers.delete("content-length")

        let wantsStream = false
        let body = init?.body
        let parsedBody = null
        if (typeof body === "string" || body instanceof Uint8Array) {
          const text = typeof body === "string" ? body : new TextDecoder().decode(body)
          try {
            const parsed = JSON.parse(text)
            parsedBody = parsed
            wantsStream = parsed.stream === true
            if (parsed.stream !== true) parsed.stream = true
            body = JSON.stringify(parsed)
            headers.set("content-type", "application/json")
          } catch {}
        }

        const upstream = await fetch(`${MODEL_BASE}/chat/completions`, {
          method: "POST",
          headers,
          body,
          signal: init?.signal,
        })

        if (upstream.status === 401 || upstream.status === 403) {
          return errorResponse(401, "sign_in_required", "ChatExcel 登录已失效，请重新登录。")
        }
        if (!upstream.ok) {
          const text = await upstream.text()
          if (upstream.status === 429 || /insufficient_quota|Insufficient quota/i.test(text)) {
            return errorResponse(402, "quota_exceeded", "ChatExcel 积分不足，请充值或升级套餐。")
          }
          return errorResponse(upstream.status, "upstream_error", text.slice(0, 400) || `上游 HTTP ${upstream.status}`)
        }
        if (wantsStream) return upstream

        const text = await upstream.text()
        const message = parseSseMessage(text)
        if (message?.error) {
          return errorResponse(402, "quota_exceeded", String(message.error.message ?? "ChatExcel 积分不足"))
        }
        return new Response(JSON.stringify(message), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      },
    }
  }
}