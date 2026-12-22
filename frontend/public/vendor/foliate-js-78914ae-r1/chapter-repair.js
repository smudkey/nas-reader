// Some converted books have one split closing tag and an orphaned end of
// a paragraph immediately before </body>. Never guess a missing character:
// when the split falls inside UTF-8, put the original bytes back together.
export function damagedChapter(text) {
    return /<div>\s*<\/\s*[\r\n]/i.test(text) && /\sdiv>\s*<\/body>/i.test(text)
        || text.includes('\uFFFD') && /\uFFFD(?:<p\b|[^<]{0,20}<\/p>)/i.test(text)
}

export async function repairChapter(original, bytes) {
    if (!damagedChapter(original)) return { text: original }
    let text = original
    // A standalone encoded UTF-16 surrogate is not a Unicode character.
    // Only ignore it between intact Han glyphs when the source bytes prove
    // this exact defect; never erase literal replacement signs in the book.
    let artifact
    if (/[\u3400-\u9fff]���[\u3400-\u9fff]/u.test(text)) {
        const raw = new Uint8Array(await bytes())
        for (let i = 3; i + 6 <= raw.length; i++) {
            if (raw[i] !== 0xed || (raw[i+1] & 224) !== 160 || (raw[i+2] & 192) !== 128) continue
            const sample = new TextDecoder().decode(raw.slice(i-3,i+6))
            if (!/^[\u3400-\u9fff]���[\u3400-\u9fff]$/u.test(sample) ||
                text.indexOf(sample) < 0 || text.indexOf(sample) !== text.lastIndexOf(sample)) continue
            artifact = sample
            text = text.replace(sample, sample[0] + sample[4])
            break
        }
    }
    const broken = /<div>\s*<\/\s*[\r\n]/i.test(text) && /\sdiv>\s*<\/body>/i.test(text)
    if (broken) text = text.replace(/<div>\s*<\/\s*(?=<)/i, '<div>\n')
        .replace(/\sdiv>(?=\s*<\/body>)/i, '\n</div>')
    // Only join an unclosed block and a single, short, untagged tail.
    const seams = [...text.matchAll(/([^\s<>])<(?:p|div)(?=[\s>])/gi)]
    // A superscript note reference may itself be the split run.
    if (broken && seams.length === 1 && seams[0][1] === '[') {
        const note = /<\/(?:p|div)>\s*(\d{1,4}\])<\/a>\s*<\/sup><\/p>\s*<\/div>\s*<\/body>/i.exec(text)
        const cut = seams[0].index + 1
        if (note && note.index > cut && /<sup><a\b[^>]*>\[$/i.test(text.slice(0, cut))) {
            const start = note.index + note[0].indexOf(note[1])
            const end = text.indexOf('</p>', start) + 4
            return { text: text.slice(0, cut) + text.slice(start, end) + text.slice(cut, start) + text.slice(end),
                join: { left: '[', loose: note[1], suffix: note[1], trim: 0 } }
        }
    }
    const tail = /<\/(?:p|div)>\s*([^<>]{1,28}?)<\/p>(?:\s*<\/div>)*\s*<\/body>/i.exec(text)
    if (seams.length !== 1 || !tail || tail.index <= seams[0].index) return { text }
    const cut = seams[0].index + 1
    const at = text.indexOf(tail[1], tail.index)
    const head = text.slice(0, cut)
    if (!/<p(?:\s[^<>]*)?>[^<>]+$/i.test(head)) return { text }
    const left = head.slice(head.lastIndexOf('>') + 1).trim().slice(-28)
    const loose = tail[1].trim()
    let suffix = loose.replace(/\r?\n/g, '')
    if (!left || !suffix || !/[\u3400-\u9fff]/u.test(left) || !broken && !(left.endsWith('�') && suffix.startsWith('�'))) return { text }
    if (left.endsWith('�') || suffix.startsWith('�')) {
        if (!left.endsWith('�') || !suffix.startsWith('�')) return { text }
        // Latin-1 is used only for matching ASCII markup at byte offsets.
        const raw = new Uint8Array(await bytes())
        const ascii = new TextDecoder('latin1').decode(raw)
        const edges = [...ascii.matchAll(/[^\s<>]<(?:p|div)(?=[\s>])/gi)]
        const end = /<\/(?:p|div)>\s*([^<>]{1,80}?)<\/p>(?:\s*<\/div>)*\s*(?:div>)?\s*<\/body>/i.exec(ascii)
        if (edges.length !== 1 || !end) return { text }
        const stop = edges[0].index + 1
        let start = stop - 1
        while (start > 0 && stop - start < 4 && (raw[start] & 192) === 128) start--
        const offset = ascii.indexOf(end[1], end.index)
        try {
            suffix = new TextDecoder('utf-8', { fatal: true }).decode(
                new Uint8Array([...raw.slice(start, stop), ...raw.slice(offset, offset + end[1].length)])
            ).trim().replace(/\r?\n/g, '')
        } catch { return { text } }
    }
    const trim = left.endsWith('�') ? 1 : 0
    // A block ending can travel with the detached paragraph ending. Move
    // it only when the quotation is still open, all intervening wrappers
    // balance, and the next paragraph explicitly resumes normal prose.
    const middle = text.slice(cut, at)
    const rest = text.slice(at + tail[1].length + 4)
    const close = /^\s*<\/div>(?=\s*<\/div>\s*<\/body>)/i.exec(rest)
    let quoteEnd = false
    if (close && /^<p class=["']content["']>/i.test(middle) &&
        /^<div class=["']quotation["']>/i.test(head.slice(head.lastIndexOf('<div'))) &&
        head.lastIndexOf('<div') > head.lastIndexOf('</div>')) {
        let depth = 0
        for (const token of middle.matchAll(/<\/?div\b[^>]*>/gi)) {
            depth += token[0][1] === '/' ? -1 : 1
            if (depth < 0) break
        }
        quoteEnd = depth === 0
    }
    return {
        text: text.slice(0, cut - trim) + suffix + '</p>' + (quoteEnd ? '</div>' : '') + '\n'
            + middle + (quoteEnd ? rest.slice(close[0].length) : rest),
        artifact, join: { left, loose, suffix, trim, quoteEnd },
    }
}

// Older NAS indexes retain both fragments as separate source paragraphs.
// Keep the original row numbers, and only patch an unambiguous exact match.
export async function recoverIndexed(section, book) {
    const item = book.sections[section.n]
    if (!item || !book.readChapter || !/(?:\ndiv>\s*$|\n�[^\n]{0,20}$)/u.test(section.text)) return section
    const { join, artifact } = await book.readChapter(item.id)
    if (!join) return section
    const lines = section.text.match(/[^\n]+/g) ?? []
    const tail = join.loose.split(/\r?\n/)
    const end = lines.length - (lines.at(-1)?.trim() === 'div>' ? 1 : 0)
    const from = end - tail.length
    if (from < 1 || !tail.every((v, i) => lines[from + i]?.trim() === v.trim())) return section
    const matches = lines.slice(0, from).flatMap((line, i) => line.trimEnd().endsWith(join.left) ? [i] : [])
    if (matches.length !== 1) return section
    const at = matches[0]
    const restored = lines[at].trimEnd().slice(0, lines[at].trimEnd().length - join.trim) + join.suffix
    const hints = new Map((section.structure ?? []).map(h => [h.paragraph, h]))
    for (let i = from; i < end; i++) hints.set(i, { ...hints.get(i), paragraph: i, relocated: true })
    if (join.quoteEnd) {
        for (let i = at + 1; i < from; i++) {
            const hint = hints.get(i)
            if (hint?.italic && hint.kind === 'paragraph' && hint.fontScale > 1 && hint.align === 'justify')
                hints.set(i, { ...hint, italic: false })
        }
    }
    let index = 0
    const text = artifact ? section.text.replace(artifact, artifact[0] + artifact[4]) : section.text
    return { ...section, structure: [...hints.values()], text: text.replace(/[^\n]+/g, line => index++ === at ? restored : line) }
}
