//! Lectura mínima de PDF para los proveedores que no aceptan el archivo tal cual
//! (OpenAI-compatibles locales, Ollama…): cuenta páginas y saca el texto de los
//! flujos de contenido. No interpreta fuentes CID ni hace OCR: en un PDF escaneado
//! o con fuentes raras devuelve poco o nada, y quien llama lo avisa.

use std::io::Read;

/// Número de páginas (objetos `/Type /Page`, sin contar `/Pages`).
pub fn page_count(bytes: &[u8]) -> usize {
    let re = regex::bytes::Regex::new(r"/Type\s*/Page[^s]").expect("regex válida");
    re.find_iter(bytes).count()
}

/// Texto plano aproximado del documento, en el orden de los flujos.
pub fn extract_text(bytes: &[u8]) -> String {
    let mut out = String::new();
    for stream in streams(bytes) {
        let text = text_from_content(&stream);
        if !text.trim().is_empty() {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(text.trim_end());
        }
    }
    // Colapsa líneas vacías repetidas.
    let mut clean = String::with_capacity(out.len());
    let mut blank = 0;
    for line in out.lines() {
        if line.trim().is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        clean.push_str(line.trim_end());
        clean.push('\n');
    }
    clean.trim().to_string()
}

/// Contenido de cada `stream … endstream`, descomprimido si va con FlateDecode.
fn streams(bytes: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut pos = 0;
    while let Some(start) = find(bytes, b"stream", pos) {
        // Evita confundir "endstream" con el inicio.
        if start >= 3 && &bytes[start - 3..start] == b"end" {
            pos = start + 6;
            continue;
        }
        let mut data_start = start + 6;
        if bytes.get(data_start) == Some(&b'\r') {
            data_start += 1;
        }
        if bytes.get(data_start) == Some(&b'\n') {
            data_start += 1;
        }
        let Some(end) = find(bytes, b"endstream", data_start) else { break };
        // El diccionario del objeto está justo antes de "stream".
        let dict_from = start.saturating_sub(600);
        let dict = &bytes[dict_from..start];
        let dict = match rfind(dict, b"obj") {
            Some(i) => &dict[i..],
            None => dict,
        };
        let raw = &bytes[data_start..end];
        let skip = contains(dict, b"/Image") || contains(dict, b"/FontFile") || contains(dict, b"/XRef") || contains(dict, b"/Metadata");
        if !skip {
            if contains(dict, b"/FlateDecode") {
                let mut dec = Vec::new();
                if flate2::read::ZlibDecoder::new(raw).read_to_end(&mut dec).is_ok() || !dec.is_empty() {
                    out.push(dec);
                }
            } else if !contains(dict, b"/Filter") {
                out.push(raw.to_vec());
            }
        }
        pos = end + 9;
    }
    out
}

/// Interpreta los operadores de texto de un flujo de contenido (Tj, TJ, ', ", Td, T*, ET).
fn text_from_content(content: &[u8]) -> String {
    if !contains(content, b"BT") {
        return String::new();
    }
    let mut out = String::new();
    let mut operands: Vec<String> = Vec::new();
    let mut i = 0;
    let n = content.len();
    while i < n {
        let c = content[i];
        match c {
            b'(' => {
                let (s, next) = literal_string(content, i + 1);
                operands.push(s);
                i = next;
            }
            b'<' if content.get(i + 1) != Some(&b'<') => {
                let end = content[i + 1..].iter().position(|&b| b == b'>').map(|p| i + 1 + p).unwrap_or(n);
                operands.push(hex_string(&content[i + 1..end]));
                i = end + 1;
            }
            b'[' => {
                // Array de TJ: cadenas y desplazamientos; un desplazamiento grande es un espacio.
                let mut s = String::new();
                i += 1;
                while i < n && content[i] != b']' {
                    match content[i] {
                        b'(' => {
                            let (t, next) = literal_string(content, i + 1);
                            s.push_str(&t);
                            i = next;
                        }
                        b'<' => {
                            let end = content[i + 1..].iter().position(|&b| b == b'>').map(|p| i + 1 + p).unwrap_or(n);
                            s.push_str(&hex_string(&content[i + 1..end]));
                            i = end + 1;
                        }
                        b'-' | b'0'..=b'9' | b'.' => {
                            let st = i;
                            while i < n && matches!(content[i], b'-' | b'0'..=b'9' | b'.') {
                                i += 1;
                            }
                            let v: f32 = std::str::from_utf8(&content[st..i]).ok().and_then(|x| x.parse().ok()).unwrap_or(0.0);
                            if v < -200.0 && !s.ends_with(' ') {
                                s.push(' ');
                            }
                        }
                        _ => i += 1,
                    }
                }
                operands.push(s);
                i += 1;
            }
            b'%' => {
                while i < n && content[i] != b'\n' && content[i] != b'\r' {
                    i += 1;
                }
            }
            c if c.is_ascii_alphabetic() || c == b'\'' || c == b'"' || c == b'*' => {
                let st = i;
                while i < n && (content[i].is_ascii_alphabetic() || matches!(content[i], b'\'' | b'"' | b'*')) {
                    i += 1;
                }
                match &content[st..i] {
                    b"Tj" | b"TJ" => {
                        if let Some(s) = operands.last() {
                            out.push_str(s);
                        }
                    }
                    b"'" | b"\"" => {
                        out.push('\n');
                        if let Some(s) = operands.last() {
                            out.push_str(s);
                        }
                    }
                    b"Td" | b"TD" | b"T*" | b"Tm" => {
                        if !out.is_empty() && !out.ends_with('\n') {
                            out.push('\n');
                        }
                    }
                    b"ET" => {
                        if !out.ends_with('\n') {
                            out.push('\n');
                        }
                    }
                    _ => {}
                }
                operands.clear();
            }
            _ => i += 1,
        }
    }
    out
}

fn literal_string(b: &[u8], mut i: usize) -> (String, usize) {
    let mut bytes = Vec::new();
    let mut depth = 1;
    while i < b.len() {
        let c = b[i];
        match c {
            b'\\' => {
                i += 1;
                match b.get(i) {
                    Some(b'n') => bytes.push(b'\n'),
                    Some(b'r') => bytes.push(b'\r'),
                    Some(b't') => bytes.push(b'\t'),
                    Some(b'b' | b'f') => {}
                    Some(d @ b'0'..=b'7') => {
                        let mut v = (d - b'0') as u32;
                        let mut k = 1;
                        while k < 3 && matches!(b.get(i + 1), Some(b'0'..=b'7')) {
                            i += 1;
                            v = v * 8 + (b[i] - b'0') as u32;
                            k += 1;
                        }
                        bytes.push(v as u8);
                    }
                    Some(b'\r' | b'\n') => {}
                    Some(&o) => bytes.push(o),
                    None => {}
                }
            }
            b'(' => {
                depth += 1;
                bytes.push(c);
            }
            b')' => {
                depth -= 1;
                if depth == 0 {
                    return (decode_bytes(&bytes), i + 1);
                }
                bytes.push(c);
            }
            _ => bytes.push(c),
        }
        i += 1;
    }
    (decode_bytes(&bytes), i)
}

fn hex_string(hex: &[u8]) -> String {
    let digits: Vec<u8> = hex.iter().copied().filter(|c| c.is_ascii_hexdigit()).collect();
    let bytes: Vec<u8> = digits
        .chunks(2)
        .map(|p| {
            let s = std::str::from_utf8(p).unwrap_or("0");
            let s = if s.len() == 1 { format!("{s}0") } else { s.to_string() };
            u8::from_str_radix(&s, 16).unwrap_or(0)
        })
        .collect();
    decode_bytes(&bytes)
}

/// UTF-16BE con BOM, o Latin-1/WinAnsi como aproximación.
fn decode_bytes(b: &[u8]) -> String {
    if b.len() >= 2 && b[0] == 0xFE && b[1] == 0xFF {
        let units: Vec<u16> = b[2..].chunks(2).map(|p| u16::from_be_bytes([p[0], *p.get(1).unwrap_or(&0)])).collect();
        return String::from_utf16_lossy(&units);
    }
    b.iter()
        .filter(|&&c| c >= 0x20 || c == b'\n' || c == b'\t')
        .map(|&c| c as char)
        .collect()
}

fn find(h: &[u8], n: &[u8], from: usize) -> Option<usize> {
    if from >= h.len() {
        return None;
    }
    h[from..].windows(n.len()).position(|w| w == n).map(|p| p + from)
}

fn rfind(h: &[u8], n: &[u8]) -> Option<usize> {
    h.windows(n.len()).rposition(|w| w == n)
}

fn contains(h: &[u8], n: &[u8]) -> bool {
    h.windows(n.len()).any(|w| w == n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn sample_pdf(compress: bool) -> Vec<u8> {
        let content = b"BT /F1 12 Tf 72 720 Td (Hola mundo) Tj 0 -14 Td [(Segunda) -300 (l\\355nea)] TJ ET";
        let (filter, data) = if compress {
            let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            e.write_all(content).unwrap();
            ("/Filter /FlateDecode ", e.finish().unwrap())
        } else {
            ("", content.to_vec())
        };
        let mut pdf = b"%PDF-1.4\n1 0 obj << /Type /Pages /Kids [2 0 R] /Count 1 >> endobj\n2 0 obj << /Type /Page /Parent 1 0 R /Contents 3 0 R >> endobj\n".to_vec();
        pdf.extend(format!("3 0 obj << {filter}/Length {} >>\nstream\n", data.len()).as_bytes());
        pdf.extend(&data);
        pdf.extend(b"\nendstream\nendobj\n%%EOF");
        pdf
    }

    #[test]
    fn counts_pages() {
        assert_eq!(page_count(&sample_pdf(false)), 1);
    }

    #[test]
    fn extracts_plain_and_flate_text() {
        for compress in [false, true] {
            let text = extract_text(&sample_pdf(compress));
            assert!(text.contains("Hola mundo"), "{text}");
            assert!(text.contains("Segunda línea"), "{text}");
        }
    }
}
