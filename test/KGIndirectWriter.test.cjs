const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const { spawnSync } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const { pathToFileURL } = require("node:url")
const { JSDOM } = require("jsdom")
const { minify } = require("terser")

const KGIndirectWriter = require("../KGIndirectWriter.js")

function createDOM(html = "<!doctype html><html><body></body></html>") {
  return new JSDOM(html, { pretendToBeVisual: true, runScripts: "outside-only" })
}

function immediateOptions(document, extra = {}) {
  return {
    frameBudgetMs: Infinity,
    mode: "force",
    root: document,
    scheduler: callback => callback(),
    ...extra,
  }
}

test("classic and CommonJS entry points expose the same API", () => {
  assert.equal(globalThis.KGIndirectWriter, KGIndirectWriter)
  assert.equal(Object.keys(KGIndirectWriter.trackingTable).length, 10876)
  assert.equal(KGIndirectWriter.trackingTable[32], 0.125)
  assert.equal(KGIndirectWriter.trackingTable[65439], 0.3125)
  assert.equal(
    crypto.createHash("sha256").update(JSON.stringify(KGIndirectWriter.trackingTable)).digest("hex"),
    "7d5ea7c2e5f9145237ea1c10b4a53ce4bc00d40e7489daec78b2e0c91e64607f",
  )
})

test("ES module entry point exports the API", async () => {
  const moduleURL = pathToFileURL(path.resolve(__dirname, "../KGIndirectWriter.mjs"))
  const imported = await import(moduleURL.href)
  assert.equal(imported.default, KGIndirectWriter)
  assert.equal(imported.KGIndirectWriter, KGIndirectWriter)
})

test("ES module entry point works in a fresh process", () => {
  const packageRoot = path.resolve(__dirname, "..")
  const code = "const { createRequire } = await import('node:module'); const imported = await import('kg-indirect-writer'); const required = createRequire(import.meta.url)('kg-indirect-writer'); if (imported.default.trackingTable[65] !== -0.125 || required.trackingTable[65] !== -0.125) process.exit(1)"
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", code], {
    cwd: packageRoot,
    encoding: "utf8",
  })

  assert.equal(result.status, 0, result.stderr)
})

test("adjustLetterSpacing preserves whitespace, markup-like text, emoji, and graphemes", () => {
  const dom = createDOM()
  const { document } = dom.window
  const source = "A  B\n\t<img>&🙂 A\u0301 का"
  const host = document.createElement("div")
  host.appendChild(KGIndirectWriter.adjustLetterSpacing(source, document))

  assert.equal(host.textContent, source)
  assert.equal(host.querySelector("img"), null)
  for (const grapheme of [
    "A\u0301",
    "का",
    "\u0600\u0627",
    "ﾊﾟ",
    "A\u{e0020}",
    "ก\u0e33",
    "ກ\u0eb3",
  ]) {
    const graphemeHost = document.createElement("div")
    graphemeHost.appendChild(KGIndirectWriter.adjustLetterSpacing(grapheme, document))
    assert.equal(graphemeHost.textContent, grapheme)
    assert.equal(graphemeHost.querySelectorAll("span").length, 0)
  }
  dom.window.close()
})

test("autoTrackingForAA keeps excluded nodes, comments, and following siblings", () => {
  const dom = createDOM("<!doctype html><body><section id=root><script>A</script><p>A</p><!--note-->B</section></body>")
  const { document } = dom.window
  const root = document.getElementById("root")
  const host = document.createElement("div")
  host.appendChild(KGIndirectWriter.autoTrackingForAA(root))

  assert.equal(host.querySelectorAll("script").length, 1)
  assert.equal(host.querySelectorAll("p").length, 1)
  assert.equal(host.childNodes[2].nodeType, dom.window.Node.COMMENT_NODE)
  assert.equal(host.textContent, "AAB")
  dom.window.close()
})

test("process keeps descendant identity, listeners, focus, and form state", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa><button>A</button><input value=kept><textarea>A  B</textarea></section></body>")
  const { document, Event } = dom.window
  const button = document.querySelector("button")
  const input = document.querySelector("input")
  const textarea = document.querySelector("textarea")
  let clicks = 0
  button.addEventListener("click", () => { clicks += 1 })
  input.focus()

  const report = await KGIndirectWriter.process(".aa", immediateOptions(document))
  document.querySelector("button").dispatchEvent(new Event("click"))

  assert.equal(document.querySelector("button"), button)
  assert.equal(document.activeElement, input)
  assert.equal(input.value, "kept")
  assert.equal(textarea.value, "A  B")
  assert.equal(textarea.querySelector("span"), null)
  assert.equal(clicks, 1)
  assert.ok(report.createdSpans > 0)
  dom.window.close()
})

test("process is idempotent and deduplicates nested targets", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa><p class=aa>AA漢字BB</p></section></body>")
  const { document } = dom.window

  const firstReport = await KGIndirectWriter.process(".aa", immediateOptions(document))
  const firstHTML = document.body.innerHTML
  const firstSpanCount = document.querySelectorAll("span").length
  const secondReport = await KGIndirectWriter.process(".aa", immediateOptions(document))

  assert.equal(firstReport.matchedElements, 2)
  assert.equal(firstReport.targetElements, 1)
  assert.equal(document.body.innerHTML, firstHTML)
  assert.equal(document.querySelectorAll("span").length, firstSpanCount)
  assert.equal(secondReport.createdSpans, 0)
  dom.window.close()
})

test("untracked text is left as the original Text node", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa>🙂🙂🙂</section></body>")
  const { document } = dom.window
  const textNode = document.querySelector(".aa").firstChild

  const report = await KGIndirectWriter.process(".aa", immediateOptions(document))

  assert.equal(document.querySelector(".aa").firstChild, textNode)
  assert.equal(document.querySelector("span"), null)
  assert.equal(report.processedTextNodes, 0)
  dom.window.close()
})

test("a grapheme split across adjacent Text nodes is not given an element boundary", async () => {
  const dom = createDOM()
  const { document } = dom.window
  const root = document.createElement("section")
  root.className = "aa"
  const base = document.createTextNode("A")
  const empty = document.createTextNode("")
  const comment = document.createComment("no rendered boundary")
  const mark = document.createTextNode("\u0301")
  root.append(base, empty, comment, mark)
  document.body.appendChild(root)

  const report = await KGIndirectWriter.process(".aa", immediateOptions(document))

  assert.equal(root.textContent, "A\u0301")
  assert.equal(root.querySelector("span"), null)
  assert.equal(root.childNodes[0], base)
  assert.equal(root.childNodes[1], empty)
  assert.equal(root.childNodes[2], comment)
  assert.equal(root.childNodes[3], mark)
  assert.equal(report.processedTextNodes, 0)

  const clonedHost = document.createElement("div")
  clonedHost.appendChild(KGIndirectWriter.autoTrackingForAA(root))
  assert.equal(clonedHost.textContent, "A\u0301")
  assert.equal(clonedHost.querySelector("span"), null)
  dom.window.close()
})

test("concurrent calls do not wrap the same Text node twice", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa><p class=aa>AAAA</p></section></body>")
  const { document } = dom.window
  const scheduled = []
  const options = immediateOptions(document, { scheduler: callback => scheduled.push(callback) })

  const first = KGIndirectWriter.process(".aa", options)
  const second = KGIndirectWriter.process(".aa", options)
  let secondSettled = false
  second.then(() => { secondSettled = true })
  await Promise.resolve()
  assert.equal(secondSettled, false)
  assert.equal(scheduled.length, 1)

  scheduled.shift()()
  const firstReport = await first
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(scheduled.length, 1)
  scheduled.shift()()
  const secondReport = await second
  assert.equal(secondReport.createdSpans, 0)
  assert.equal(firstReport.matchedElements, 2)
  assert.equal(firstReport.targetElements, 1)
  assert.equal(secondReport.matchedElements, 2)
  assert.equal(secondReport.targetElements, 1)
  assert.equal(document.querySelectorAll("span").length, 4)
  assert.equal(document.querySelector("span span"), null)
  dom.window.close()
})

test("a concurrent call retries after the owner is aborted", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa>AAAA</section></body>")
  const { document, AbortController } = dom.window
  const controller = new AbortController()
  const scheduled = []
  const first = KGIndirectWriter.process(".aa", immediateOptions(document, {
    scheduler: callback => scheduled.push(callback),
    signal: controller.signal,
  }))
  const second = KGIndirectWriter.process(".aa", immediateOptions(document))

  controller.abort()
  const firstReport = await first
  const secondReport = await second

  assert.equal(firstReport.aborted, true)
  assert.equal(scheduled.length, 1)
  assert.equal(secondReport.createdSpans, 4)
  assert.equal(document.querySelectorAll("span").length, 4)
  dom.window.close()
})

test("invalid setup cannot poison later work, and selector errors reject the Promise", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa>A</section></body>")
  const { document } = dom.window

  await assert.rejects(
    KGIndirectWriter.process(".aa", immediateOptions(document, { frameBudgetMs: Symbol("bad") })),
    TypeError,
  )
  await assert.rejects(KGIndirectWriter.process("[", immediateOptions(document)))
  const report = await KGIndirectWriter.process(".aa", immediateOptions(document))

  assert.equal(report.createdSpans, 1)
  dom.window.close()
})

test("pre-aborted work settles without traversal or scheduling", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa>AAAA</section></body>")
  const { document, AbortController } = dom.window
  const controller = new AbortController()
  let scheduled = false
  controller.abort()

  const report = await KGIndirectWriter.process(".aa", immediateOptions(document, {
    scheduler: () => { scheduled = true },
    signal: controller.signal,
  }))

  assert.equal(report.aborted, true)
  assert.equal(scheduled, false)
  assert.equal(document.querySelector("span"), null)
  dom.window.close()
})

test("DOM traversal and text classification start inside the scheduled slice", async () => {
  const dom = createDOM(`<!doctype html><body><section class=aa>${"A".repeat(2000)}</section></body>`)
  const { document } = dom.window
  const scheduled = []
  let fragments = 0
  const originalCreateFragment = document.createDocumentFragment.bind(document)
  document.createDocumentFragment = () => {
    fragments += 1
    return originalCreateFragment()
  }

  const completion = KGIndirectWriter.process(".aa", immediateOptions(document, {
    scheduler: callback => scheduled.push(callback),
  }))
  assert.equal(fragments, 0)
  assert.equal(scheduled.length, 1)

  scheduled.shift()()
  await completion
  assert.equal(fragments, 1)
  dom.window.close()
})

test("the final commit does not require an extra frame", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa>A</section></body>")
  const { document, AbortController } = dom.window
  const controller = new AbortController()
  const scheduled = []
  let clock = 0
  dom.window.performance.now = () => { clock += 10; return clock }

  const completion = KGIndirectWriter.process(".aa", immediateOptions(document, {
    frameBudgetMs: 1,
    scheduler: callback => scheduled.push(callback),
    signal: controller.signal,
  }))
  assert.equal(scheduled.length, 1)
  scheduled.shift()()
  const report = await completion
  controller.abort()

  assert.equal(scheduled.length, 0)
  assert.equal(report.aborted, false)
  assert.equal(report.frames, 1)
  assert.equal(document.querySelectorAll("span").length, 1)
  dom.window.close()
})

test("a scheduled failure releases the target for a later call", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa>A</section></body>")
  const { document } = dom.window
  const scheduled = []
  dom.window.performance.now = () => 0
  const failed = KGIndirectWriter.process(".aa", immediateOptions(document, {
    scheduler: callback => scheduled.push(callback),
  }))

  dom.window.performance.now = () => { throw new Error("clock failed") }
  scheduled.shift()()
  await assert.rejects(failed, /clock failed/)

  dom.window.performance.now = () => 0
  const report = await KGIndirectWriter.process(".aa", immediateOptions(document))
  assert.equal(report.createdSpans, 1)
  dom.window.close()
})

test("detached targets are skipped before commit", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa>AAAA</section></body>")
  const { document } = dom.window
  const root = document.querySelector(".aa")
  let scheduled
  const completion = KGIndirectWriter.process(".aa", immediateOptions(document, {
    scheduler: callback => { scheduled = callback },
  }))

  root.remove()
  scheduled()
  const report = await completion

  assert.equal(root.textContent, "AAAA")
  assert.equal(root.querySelector("span"), null)
  assert.equal(report.processedTextNodes, 0)
  dom.window.close()
})

test("text moved into an excluded subtree during a slice is not committed", async () => {
  const source = "A".repeat(200)
  const dom = createDOM(`<!doctype html><body><section class=aa><script></script>${source}</section></body>`)
  const { document } = dom.window
  const root = document.querySelector(".aa")
  const script = root.querySelector("script")
  const textNode = root.lastChild
  const scheduled = []
  let clock = 0
  dom.window.performance.now = () => { clock += 10; return clock }
  const completion = KGIndirectWriter.process(".aa", immediateOptions(document, {
    frameBudgetMs: 1,
    scheduler: callback => scheduled.push(callback),
  }))

  scheduled.shift()()
  script.appendChild(textNode)
  while (scheduled.length > 0) scheduled.shift()()
  const report = await completion

  assert.equal(script.textContent, source)
  assert.equal(script.querySelector("span"), null)
  assert.equal(report.processedTextNodes, 0)
  assert.equal(report.skippedTextNodes, 1)
  dom.window.close()
})

test("a grapheme boundary introduced during a slice prevents commit", async () => {
  const source = "A".repeat(200)
  const dom = createDOM(`<!doctype html><body><section class=aa>${source}</section></body>`)
  const { document } = dom.window
  const root = document.querySelector(".aa")
  const scheduled = []
  let clock = 0
  dom.window.performance.now = () => { clock += 10; return clock }
  const completion = KGIndirectWriter.process(".aa", immediateOptions(document, {
    frameBudgetMs: 1,
    scheduler: callback => scheduled.push(callback),
  }))

  scheduled.shift()()
  root.appendChild(document.createTextNode("\u0301"))
  while (scheduled.length > 0) scheduled.shift()()
  const report = await completion

  assert.equal(root.textContent, `${source}\u0301`)
  assert.equal(root.querySelector("span"), null)
  assert.equal(report.processedTextNodes, 0)
  assert.equal(report.skippedTextNodes, 1)
  dom.window.close()
})

test("contenteditable and non-HTML text are left alone by default", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa><div contenteditable=TRUE>A</div><svg><text>A</text></svg><p>A</p></section></body>")
  const { document } = dom.window
  await KGIndirectWriter.process(".aa", immediateOptions(document))

  assert.equal(document.querySelector("[contenteditable] span"), null)
  assert.equal(document.querySelector("svg span"), null)
  assert.equal(document.querySelectorAll("p span").length, 1)
  dom.window.close()

  const xml = new JSDOM("<root>A</root>", { contentType: "application/xml" })
  const xmlDocument = xml.window.document
  const report = await KGIndirectWriter.process(
    xmlDocument.documentElement,
    immediateOptions(xmlDocument),
  )
  assert.equal(report.targetElements, 0)
  assert.equal(xmlDocument.documentElement.textContent, "A")
  xml.window.close()
})

test("process supports a ShadowRoot query scope", async () => {
  const dom = createDOM("<!doctype html><body><div id=host></div></body>")
  const { document } = dom.window
  const shadowRoot = document.getElementById("host").attachShadow({ mode: "open" })
  shadowRoot.innerHTML = "<pre class=aa>A  B</pre>"

  const report = await KGIndirectWriter.process(".aa", immediateOptions(document, { root: shadowRoot }))

  assert.equal(shadowRoot.querySelector(".aa").textContent, "A  B")
  assert.ok(shadowRoot.querySelectorAll("span").length > 0)
  assert.equal(report.targetElements, 1)
  dom.window.close()
})

test("a direct Element uses its owner Document by default", async () => {
  const dom = createDOM("<!doctype html><body><section>A</section></body>")
  const { document } = dom.window
  const element = document.querySelector("section")
  const originalDetection = KGIndirectWriter.isDirectWriteEnabled
  let detectedDocument
  KGIndirectWriter.isDirectWriteEnabled = targetDocument => {
    detectedDocument = targetDocument
    return true
  }

  try {
    const report = await KGIndirectWriter.process(element, {
      frameBudgetMs: Infinity,
      scheduler: callback => callback(),
    })
    assert.equal(detectedDocument, document)
    assert.equal(report.createdSpans, 1)
  } finally {
    KGIndirectWriter.isDirectWriteEnabled = originalDetection
    dom.window.close()
  }
})

test("metric detection works without body, avoids fixed IDs, caches, and cleans up", () => {
  const dom = createDOM()
  const { document, HTMLElement } = dom.window
  document.body.remove()
  const collision = document.createElement("div")
  collision.id = "__kg-exclamation__"
  document.documentElement.appendChild(collision)

  let matching = true
  const originalRect = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    const widths = matching ? { "!": 3.5, ";": 3.25 } : { "!": 4, ";": 4 }
    return { width: widths[this.textContent] || 0 }
  }

  assert.equal(KGIndirectWriter.isDirectWriteEnabled(document, { refresh: true }), true)
  matching = false
  assert.equal(KGIndirectWriter.isDirectWriteEnabled(document), true)
  assert.equal(KGIndirectWriter.isDirectWriteEnabled(document, { refresh: true }), false)
  assert.equal(document.getElementById("__kg-exclamation__"), collision)
  assert.equal(document.querySelectorAll("[style*='-10000px']").length, 0)

  HTMLElement.prototype.getBoundingClientRect = originalRect
  dom.window.close()
})

test("indeterminate metrics are not cached, and missing selectors skip detection", async () => {
  const dom = createDOM("<!doctype html><body><section class=aa>A</section></body>")
  const { document, HTMLElement } = dom.window
  const originalRect = HTMLElement.prototype.getBoundingClientRect
  let measurable = false
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    const widths = { "!": 3.5, ";": 3.25 }
    return { width: measurable ? (widths[this.textContent] || 0) : 0 }
  }

  assert.equal(KGIndirectWriter.isDirectWriteEnabled(document, { refresh: true }), false)
  measurable = true
  assert.equal(KGIndirectWriter.isDirectWriteEnabled(document), true)

  KGIndirectWriter.clearDetectionCache(document)
  const originalDetection = KGIndirectWriter.isDirectWriteEnabled
  let detectionCalls = 0
  KGIndirectWriter.isDirectWriteEnabled = () => {
    detectionCalls += 1
    return true
  }
  try {
    const report = await KGIndirectWriter.process(".missing", { root: document })
    assert.equal(report.matchedElements, 0)
    assert.equal(detectionCalls, 0)

    KGIndirectWriter.isDirectWriteEnabled = () => false
    const noOpReport = await KGIndirectWriter.process(".aa", { root: document })
    assert.equal(noOpReport.matchedElements, 1)
    assert.equal(noOpReport.applied, false)
    assert.equal(document.querySelector("span"), null)
  } finally {
    KGIndirectWriter.isDirectWriteEnabled = originalDetection
    HTMLElement.prototype.getBoundingClientRect = originalRect
    dom.window.close()
  }
})

test("minified build is up to date", async () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../KGIndirectWriter.js"), "utf8")
  const expected = await minify(source, {
    compress: true,
    ecma: 2020,
    format: { comments: /^!/ },
    mangle: true,
  })
  const actual = fs.readFileSync(path.resolve(__dirname, "../KGIndirectWriter.min.js"), "utf8")
  assert.ok(actual === expected.code, "KGIndirectWriter.min.js is stale; run pnpm run build")
})

test("source and minified browser builds expose matching tables and output", () => {
  const outputs = []
  for (const filename of ["KGIndirectWriter.js", "KGIndirectWriter.min.js"]) {
    const dom = createDOM()
    const source = fs.readFileSync(path.resolve(__dirname, `../${filename}`), "utf8")
    dom.window.eval(source)
    assert.equal(Object.keys(dom.window.KGIndirectWriter.trackingTable).length, 10876)
    assert.equal(dom.window.KGIndirectWriter.trackingTable[65], -0.125)
    assert.equal(
      crypto.createHash("sha256").update(JSON.stringify(dom.window.KGIndirectWriter.trackingTable)).digest("hex"),
      "7d5ea7c2e5f9145237ea1c10b4a53ce4bc00d40e7489daec78b2e0c91e64607f",
    )
    const host = dom.window.document.createElement("div")
    host.appendChild(dom.window.KGIndirectWriter.adjustLetterSpacing("A  B🙂 A\u0301", dom.window.document))
    outputs.push(host.innerHTML)
    dom.window.close()
  }
  assert.equal(outputs[0], outputs[1])
})
