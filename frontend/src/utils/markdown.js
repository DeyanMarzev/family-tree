// A small, safe Markdown subset for person notes:
//   **bold**  *italic*  `code`  [text](https://…)
//   # / ## / ### headings, "- " or "* " bullet lists, "1. " numbered lists,
//   blank line = new paragraph, single line break kept.
//
// Safety: the whole text is HTML-escaped first, so the only tags in the output
// are the ones added here, and links only allow http(s) and mailto addresses.
// That makes the result safe for v-html.

function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Text in here is already escaped.
function inline(text) {
  // Pull out code spans and links first, so * inside them isn't turned into emphasis
  const held = []
  const hold = html => `\u0000${held.push(html) - 1}\u0000`

  text = text.replace(/`([^`]+)`/g, (_, code) => hold(`<code>${code}</code>`))
  text = text.replace(
    /\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g,
    (_, label, url) => hold(`<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`)
  )
  text = text.replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^*\w])\*(\S(?:.*?\S)?)\*(?![*\w])/g, '$1<em>$2</em>')

  // \u0000 marks placeholders for already-built HTML (see hold() above)
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)])
}

export function renderMarkdown(source) {
  if (!source) return ''
  const lines = escapeHtml(source.replace(/\r\n?/g, '\n')).split('\n')
  const out = []
  let para = []
  let list = null   // { tag: 'ul' | 'ol', items: [] }

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`)
    para = []
  }
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`)
    list = null
  }

  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line)

    if (!line.trim()) {
      flushPara()
      flushList()
    } else if (heading) {
      flushPara()
      flushList()
      out.push(`<h${heading[1].length + 3}>${inline(heading[2])}</h${heading[1].length + 3}>`)
    } else if (bullet || numbered) {
      flushPara()
      const tag = bullet ? 'ul' : 'ol'
      if (list && list.tag !== tag) flushList()
      if (!list) list = { tag, items: [] }
      list.items.push((bullet || numbered)[1])
    } else {
      flushList()
      para.push(line)
    }
  }
  flushPara()
  flushList()
  return out.join('')
}
