/**
 * Conserva los saltos de línea sueltos de lo que escribe el usuario al pintarlo como markdown
 * (saltos «duros»: dos espacios al final). Los bloques de código no se tocan.
 */
export function preserveLineBreaks(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let fence: string | null = null
  let inList = false
  let blankBefore = true

  lines.forEach((line, i) => {
    // Dentro de un bloque de código (también citado con «>») se copia tal cual.
    const body = line.replace(/^(\s{0,3}>\s?)+/, '')
    if (fence) {
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(body)
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null
      out.push(line)
      return
    }
    const blank = !line.trim()
    const indent = /^[ \t]*/.exec(line)![0]
    const isItem = /^\s*([-*+]|\d{1,9}[.)])\s/.test(line)
    if (isItem && indent.length < 4) inList = true
    else if (!blank && blankBefore && !indent) inList = false
    blankBefore = blank

    const open = /^\s*(`{3,}(?=[^`]*$)|~{3,})/.exec(body)
    if (open && (inList || indent.length < 4)) {
      fence = open[1]
      out.push(line)
      return
    }
    if (blank) {
      out.push('')
      return
    }
    // Fuera de las listas, la sangría se pinta con espacios duros: así no crea bloques de código.
    const kept = inList || !indent ? line : indent.replace(/\t/g, '    ').replace(/ /g, '\u00a0') + line.slice(indent.length)
    out.push(lines[i + 1]?.trim() ? `${kept.replace(/\s+$/, '')}  ` : kept)
  })
  return out.join('\n')
}
