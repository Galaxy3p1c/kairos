//! Cliente MCP (Model Context Protocol) para transporte stdio y HTTP (Streamable HTTP).

use anyhow::{anyhow, bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{oneshot, Mutex};

const PROTOCOL_VERSION: &str = "2025-06-18";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    /// "stdio" o "http"
    pub transport: String,
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub url: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTool {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    /// El servidor declara que la herramienta no modifica nada (annotations.readOnlyHint).
    pub read_only: bool,
}

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>;

enum Transport {
    Stdio {
        child: Mutex<Child>,
        stdin: Mutex<ChildStdin>,
        pending: Pending,
        stderr_tail: Arc<Mutex<String>>,
    },
    Http {
        client: reqwest::Client,
        url: String,
        headers: HashMap<String, String>,
        session: Mutex<Option<String>>,
    },
}

pub struct McpClient {
    transport: Transport,
    next_id: AtomicU64,
    pub tools: Vec<McpTool>,
}

impl McpClient {
    /// Arranca/conecta el servidor, hace el handshake y carga sus herramientas.
    pub async fn connect(cfg: &McpServerConfig, path_env: &str) -> Result<Self> {
        let transport = match cfg.transport.as_str() {
            "stdio" => Self::spawn_stdio(cfg, path_env)?,
            "http" | "sse" => {
                let url = cfg.url.clone().filter(|u| !u.trim().is_empty()).ok_or_else(|| anyhow!("Falta la URL del servidor"))?;
                Transport::Http {
                    client: reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).build()?,
                    url,
                    headers: cfg.headers.clone(),
                    session: Mutex::new(None),
                }
            }
            other => bail!("Transporte MCP no soportado: {other}"),
        };
        let mut client = Self { transport, next_id: AtomicU64::new(1), tools: vec![] };

        let init = client
            .request(
                "initialize",
                json!({
                    "protocolVersion": PROTOCOL_VERSION,
                    "capabilities": {},
                    "clientInfo": { "name": "Kairos", "version": env!("CARGO_PKG_VERSION") },
                }),
            )
            .await
            .with_context(|| format!("El servidor MCP «{}» no respondió al inicio", cfg.name))?;
        tracing::info!("MCP {} conectado: {}", cfg.name, init["serverInfo"]);
        client.notify("notifications/initialized", json!({})).await?;
        client.tools = client.load_tools().await?;
        Ok(client)
    }

    fn spawn_stdio(cfg: &McpServerConfig, path_env: &str) -> Result<Transport> {
        let command = cfg.command.clone().filter(|c| !c.trim().is_empty()).ok_or_else(|| anyhow!("Falta el comando"))?;
        let mut cmd = tokio::process::Command::new(&command);
        cmd.args(&cfg.args)
            .env("PATH", path_env)
            .envs(&cfg.env)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);
        super::builtin::hide_console(&mut cmd);
        if let Some(home) = dirs::home_dir() {
            cmd.current_dir(home);
        }
        let mut child = cmd.spawn().with_context(|| format!("No se pudo ejecutar «{command}»"))?;
        let stdin = child.stdin.take().ok_or_else(|| anyhow!("sin stdin"))?;
        let stdout = child.stdout.take().ok_or_else(|| anyhow!("sin stdout"))?;
        let stderr = child.stderr.take().ok_or_else(|| anyhow!("sin stderr"))?;

        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let reader_pending = pending.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                // Solo nos interesan las respuestas (tienen id y result/error).
                if let Some(id) = msg["id"].as_u64() {
                    if msg.get("result").is_some() || msg.get("error").is_some() {
                        if let Some(tx) = reader_pending.lock().await.remove(&id) {
                            let _ = tx.send(msg);
                        }
                    }
                }
            }
            // El proceso terminó: despertar a quien espere.
            reader_pending.lock().await.clear();
        });

        let stderr_tail = Arc::new(Mutex::new(String::new()));
        let tail = stderr_tail.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let mut t = tail.lock().await;
                t.push_str(&line);
                t.push('\n');
                if t.len() > 4000 {
                    let mut cut = t.len() - 4000;
                    while !t.is_char_boundary(cut) {
                        cut += 1;
                    }
                    *t = t[cut..].to_string();
                }
            }
        });

        Ok(Transport::Stdio { child: Mutex::new(child), stdin: Mutex::new(stdin), pending, stderr_tail })
    }

    pub async fn is_alive(&self) -> bool {
        match &self.transport {
            Transport::Stdio { child, .. } => matches!(child.lock().await.try_wait(), Ok(None)),
            Transport::Http { .. } => true,
        }
    }

    pub async fn shutdown(&self) {
        if let Transport::Stdio { child, .. } = &self.transport {
            let _ = child.lock().await.kill().await;
        }
    }

    async fn load_tools(&self) -> Result<Vec<McpTool>> {
        let mut tools = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let params = match &cursor {
                Some(c) => json!({ "cursor": c }),
                None => json!({}),
            };
            let res = self.request("tools/list", params).await?;
            for t in res["tools"].as_array().cloned().unwrap_or_default() {
                let Some(name) = t["name"].as_str() else { continue };
                tools.push(McpTool {
                    name: name.to_string(),
                    description: t["description"].as_str().unwrap_or_default().to_string(),
                    input_schema: t.get("inputSchema").cloned().unwrap_or(json!({ "type": "object" })),
                    read_only: t.pointer("/annotations/readOnlyHint").and_then(Value::as_bool).unwrap_or(false),
                });
            }
            cursor = res["nextCursor"].as_str().map(str::to_string);
            if cursor.is_none() {
                break;
            }
        }
        Ok(tools)
    }

    /// Llama a una herramienta y devuelve (texto, es_error).
    pub async fn call_tool(&self, name: &str, arguments: Value) -> Result<(String, bool)> {
        let res = self.request("tools/call", json!({ "name": name, "arguments": arguments })).await?;
        let mut parts = Vec::new();
        for c in res["content"].as_array().cloned().unwrap_or_default() {
            match c["type"].as_str() {
                Some("text") => parts.push(c["text"].as_str().unwrap_or_default().to_string()),
                Some("image") => parts.push(format!("[imagen {}]", c["mimeType"].as_str().unwrap_or(""))),
                Some("resource") => {
                    let r = &c["resource"];
                    parts.push(r["text"].as_str().map(str::to_string).unwrap_or_else(|| format!("[recurso {}]", r["uri"])))
                }
                Some("resource_link") => parts.push(format!("[enlace {}]", c["uri"])),
                _ => parts.push(c.to_string()),
            }
        }
        if parts.is_empty() {
            if let Some(sc) = res.get("structuredContent") {
                parts.push(sc.to_string());
            }
        }
        Ok((parts.join("\n"), res["isError"].as_bool().unwrap_or(false)))
    }

    async fn request(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let msg = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        let resp = match &self.transport {
            Transport::Stdio { stdin, pending, stderr_tail, .. } => {
                let (tx, rx) = oneshot::channel();
                pending.lock().await.insert(id, tx);
                let mut line = msg.to_string();
                line.push('\n');
                {
                    let mut w = stdin.lock().await;
                    w.write_all(line.as_bytes()).await.context("El servidor MCP se cerró")?;
                    w.flush().await?;
                }
                match tokio::time::timeout(REQUEST_TIMEOUT, rx).await {
                    Ok(Ok(v)) => v,
                    Ok(Err(_)) => {
                        let tail = stderr_tail.lock().await.clone();
                        bail!("El servidor MCP terminó inesperadamente.{}", if tail.is_empty() { String::new() } else { format!("\n{}", tail.trim()) })
                    }
                    Err(_) => {
                        pending.lock().await.remove(&id);
                        bail!("El servidor MCP no respondió a «{method}» a tiempo")
                    }
                }
            }
            Transport::Http { .. } => self.http_post(&msg, Some(id)).await?.ok_or_else(|| anyhow!("Respuesta vacía"))?,
        };
        if let Some(err) = resp.get("error") {
            bail!("MCP: {}", err["message"].as_str().unwrap_or(&err.to_string()));
        }
        Ok(resp["result"].clone())
    }

    async fn notify(&self, method: &str, params: Value) -> Result<()> {
        let msg = json!({ "jsonrpc": "2.0", "method": method, "params": params });
        match &self.transport {
            Transport::Stdio { stdin, .. } => {
                let mut line = msg.to_string();
                line.push('\n');
                let mut w = stdin.lock().await;
                w.write_all(line.as_bytes()).await?;
                w.flush().await?;
            }
            Transport::Http { .. } => {
                self.http_post(&msg, None).await?;
            }
        }
        Ok(())
    }

    /// POST de Streamable HTTP. La respuesta puede venir como JSON o como SSE.
    async fn http_post(&self, msg: &Value, id: Option<u64>) -> Result<Option<Value>> {
        let Transport::Http { client, url, headers, session } = &self.transport else { unreachable!() };
        let mut req = client
            .post(url)
            .header("Accept", "application/json, text/event-stream")
            .header("MCP-Protocol-Version", PROTOCOL_VERSION)
            .timeout(REQUEST_TIMEOUT)
            .json(msg);
        for (k, v) in headers {
            req = req.header(k, v);
        }
        if let Some(s) = session.lock().await.as_ref() {
            req = req.header("Mcp-Session-Id", s);
        }
        let resp = req.send().await.with_context(|| format!("No se pudo conectar con {url}"))?;
        if let Some(s) = resp.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()) {
            *session.lock().await = Some(s.to_string());
        }
        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            bail!("HTTP {}: {}", status.as_u16(), body.chars().take(300).collect::<String>());
        }
        let Some(id) = id else { return Ok(None) };
        let is_sse = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .map(|ct| ct.contains("event-stream"))
            .unwrap_or(false);
        if !is_sse {
            return Ok(Some(resp.json().await?));
        }
        let mut found = None;
        crate::providers::read_sse(resp, |_ev, data| {
            if let Ok(v) = serde_json::from_str::<Value>(data) {
                if v["id"].as_u64() == Some(id) {
                    found = Some(v);
                    return Ok(false);
                }
            }
            Ok(true)
        })
        .await?;
        found.map(Some).ok_or_else(|| anyhow!("El servidor cerró la conexión sin responder"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Servidor MCP mínimo en Python que expone una herramienta «eco».
    const FAKE_SERVER: &str = r#"
import sys, json
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m: continue
    if m["method"] == "initialize":
        r = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "fake"}}
    elif m["method"] == "tools/list":
        r = {"tools": [{"name": "eco", "description": "Repite", "inputSchema": {"type": "object", "properties": {"texto": {"type": "string"}}}, "annotations": {"readOnlyHint": True}}]}
    elif m["method"] == "tools/call":
        r = {"content": [{"type": "text", "text": "eco: " + m["params"]["arguments"]["texto"]}]}
    else:
        r = {}
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)
"#;

    #[tokio::test]
    async fn stdio_roundtrip() {
        let cfg = McpServerConfig {
            id: "t".into(),
            name: "fake".into(),
            transport: "stdio".into(),
            command: Some("python3".into()),
            args: vec!["-c".into(), FAKE_SERVER.into()],
            env: HashMap::new(),
            url: None,
            headers: HashMap::new(),
            enabled: true,
        };
        let client = McpClient::connect(&cfg, &std::env::var("PATH").unwrap()).await.unwrap();
        assert_eq!(client.tools.len(), 1);
        assert!(client.tools[0].read_only);
        let (text, is_error) = client.call_tool("eco", json!({ "texto": "hola" })).await.unwrap();
        assert_eq!(text, "eco: hola");
        assert!(!is_error);
        client.shutdown().await;
    }
}
