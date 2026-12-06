# MCPs y skills para un sistema multiagéntico Fintech

**Track:** *"Pagarle a alguien empieza con 'pásame tus datos' y cobrar termina en una planilla. Haz más fácil y seguro mover y entender la plata."*

Investigación al 5 de diciembre de 2026. Varios de estos servidores están en beta o son proyectos comunitarios: revisa el estado y el código antes de usarlos con credenciales reales.

---

## 1. MCPs para mover plata (núcleo)

### Fintoc (Chile / México) — el más relevante
- **MCP operativo:** `https://mcp.fintoc.com` (OAuth). Se conecta desde Claude, ChatGPT, Cursor, VS Code o Claude Code.
- **MCP de documentación:** `https://docs.fintoc.com/mcp`
  ```bash
  claude mcp add --transport http fintoc https://docs.fintoc.com/mcp
  ```
- **Qué cubre hoy:** clientes, payment intents, checkout sessions, métodos de pago y reembolsos (listar, crear y cancelar).
- **Seguridad:** Fintoc recomienda activar la confirmación humana antes de ejecutar herramientas y advierte sobre prompt injection al combinarlo con otros servidores. Permite aprobar escrituras en grupo en los clientes que soportan form requests.
- Expone pocas herramientas genéricas (`fintoc_tool_search`, `fintoc_tool_write`, `fetch_resource`) en vez de una por operación.
- Docs: https://docs.fintoc.com/docs/resources/building-with-ai/model-context-protocol-mcp

### Mercado Pago (LatAm)
- MCP oficial, en **beta**. Funciona con Cursor, VS Code, Windsurf, Cline, Claude Desktop/Code y ChatGPT.
- Busca en la documentación, gestiona aplicaciones y credenciales (solo con OAuth) y configura y monitorea webhooks.
- **Clave para la demo:** crea usuarios de prueba y les asigna fondos para validar los flujos de pago sin plata real.
- Docs: https://mercadopago.cl/developers/en/docs/mcp-server/overview

### Stripe
- MCP remoto: `https://mcp.stripe.com` (OAuth)
  ```bash
  claude mcp add --transport http stripe https://mcp.stripe.com/
  # o local:
  npx -y @stripe/mcp@latest --api-key=<RESTRICTED_KEY>
  ```
- Los permisos se controlan con una **Restricted API Key (RAK)**. Así cada agente recibe solo los permisos que necesita.
- El agent toolkit (`@stripe/agent-toolkit`) funciona con OpenAI Agents SDK, LangChain, CrewAI y Vercel AI SDK.
- Docs: https://docs.stripe.com/mcp

### PayPal
- MCP remoto: sandbox `https://mcp.sandbox.paypal.com/sse` y producción `https://mcp.paypal.com/sse`.
- Local: `npx -y @paypal/mcp --tools=all` con `PAYPAL_ACCESS_TOKEN` y `PAYPAL_ENVIRONMENT=SANDBOX`.
- Toolkit `@paypal/agent-toolkit`: facturas, pagos, reembolsos y suscripciones.
- Repo: https://github.com/paypal/agent-toolkit

---

## 2. MCPs para "entender la plata" (contexto chileno)

| MCP | Qué hace | Tipo | Link |
|---|---|---|---|
| **Chile Invoice MCP** | Emite boleta (DTE 39) y factura electrónica (DTE 33) timbradas en el SII mediante OpenFactura. Licencia MIT y se puede hostear por cuenta propia | Comunitario | https://glama.ai/mcp/servers/gcjogl1ufq |
| **SII MCP** | Automatiza trámites rutinarios con el SII para tu RUT y las empresas que representas | Comunitario | https://glama.ai/mcp/servers/dostertags/sii |
| **LATAM Finance MCP** | UF, dólar, euro, UTM, IPC, TPM e historial de indicadores de Chile y México, además de fondos de Fintual | Comunitario (Apify) | https://apify.com/s0rgcl/latam-finance-mcp-server |
| **Buda MCP** | API pública del exchange Buda.com (Chile, Colombia, Perú) | Comunitario | https://mcp.so/tags/chile |
| **Plaid MCP** | Herramientas de desarrollo y uso de Plaid. Las versiones comunitarias traen transacciones y saldos en sandbox | Oficial y comunitario | https://plaid.com/blog/plaid-mcp-ai-assistant-claude/ |

> Plaid casi no tiene cobertura en Chile. Para bancos chilenos conviene Fintoc.

---

## 3. Protocolos de pago para agentes (le dan peso al pitch)

### AP2 — Agent Payments Protocol
- Protocolo abierto que Google lanzó en septiembre de 2025 y que funciona como extensión de A2A y MCP.
- Usa **mandatos** firmados para demostrar que el usuario autorizó al agente para una compra específica y que la solicitud refleja lo que realmente quería.
- Google lo donó a la **FIDO Alliance**. La v0.2 agrega pagos "Human Not Present", es decir, pagos autónomos.
- Su roadmap incluye sistemas de pago en tiempo real (UPI, PIX).
- **Por qué sirve aquí:** los mandatos son la respuesta formal al "pásame tus datos": el agente nunca ve más datos de los que el usuario autorizó.

### x402 y MPP (pagos por HTTP 402)
- **x402** (creado por Coinbase): el servidor responde 402 con lo que hay que pagar y el cliente paga con stablecoins (USDC en Base, Solana, etc.) y reintenta.
- **MPP** (Machine Payments Protocol): admite tarjetas (vía Stripe), Lightning y stablecoins, y agrega sesiones para pagos por uso.
- **Cloudflare Agents SDK:** `withX402` y `paidTool` cobran por cada llamada a una herramienta MCP, y `withX402Client` paga con confirmación humana opcional. Para probar se usa `base-sepolia` con USDC de prueba del faucet de Circle.
- Docs: https://developers.cloudflare.com/agents/tools/payments/

### Coinbase (si quieren ir por stablecoins)
- **Agentic Wallet / Payments MCP:** un MCP con una app de wallet para que los agentes paguen servicios x402 con USDC.
- **Wallet MCP:** `https://wallet-mcp.coinbase.com`. El usuario aprueba cada escritura desde Coinbase Wallet.
- **AgentKit:** el kit onchain más amplio (`pip install coinbase-agentkit`).
- Docs: https://docs.cdp.coinbase.com/ai-agents/overview

---

## 4. Skills

| Skill | Para qué | Instalación |
|---|---|---|
| **Stripe skills** (`stripe-best-practices`, `stripe-docs`) | Buenas prácticas de integración y documentación de Stripe | `npx skills add https://docs.stripe.com` (actualizar con `npx skills update -y`) o `stripe agent setup` |
| **anthropics/financial-services** | Plugins de finanzas. Incluye el agente `gl-reconciler`, útil como base para conciliación | `claude plugin marketplace add anthropics/financial-services` y luego `claude plugin install financial-analysis@claude-for-financial-services` (núcleo, va primero) y `claude plugin install gl-reconciler@claude-for-financial-services` |
| **xlsx** | Leer y normalizar la planilla caótica del usuario | Incluida en Claude |
| **dataviz** | Dashboards de flujo de caja y gastos | Incluida en Claude |
| **skill-creator** | Crear skills propias, por ejemplo validación de RUT, formatos de cartola bancaria o reglas de cobranza | Incluida en Claude |

> Idea: MCP da **acceso** y la skill da el **manual**. Una skill propia del tipo "reglas de seguridad para mover plata en Chile" (límites, validación de RUT y cuenta, cuándo pedir aprobación) es un buen diferenciador.

---

## 5. Arquitectura propuesta

```
                 ┌──────────────────────┐
  Usuario  ───▶  │  Orquestador          │
                 └──────────┬───────────┘
     ┌──────────────┬───────┼─────────────┬──────────────┬──────────────┐
     ▼              ▼       ▼             ▼              ▼              ▼
 Onboarding     Riesgo/   Cobranza    Conciliación   Tributario     Explicador
 / datos        seguridad
```

| Agente | Qué hace | Herramientas |
|---|---|---|
| **Onboarding / datos** | Reemplaza el "pásame tus datos": genera un link de cobro o un checkout en vez de pedir la cuenta por WhatsApp | Fintoc / Mercado Pago MCP |
| **Riesgo / seguridad** | Valida montos, destinatarios y patrones raros, y exige aprobación humana sobre cierto umbral | Aprobación en grupo de Fintoc, RAK de Stripe, mandatos tipo AP2 |
| **Cobranza** | Hace seguimiento de pagos pendientes, recordatorios y reembolsos | Webhooks de Mercado Pago / Fintoc |
| **Conciliación** | Cruza pagos con la planilla o el banco y marca diferencias | skill `xlsx` + `gl-reconciler` |
| **Tributario** | Emite la boleta o factura cuando se confirma el pago | Chile Invoice MCP |
| **Explicador** | Responde "¿en qué se me fue la plata?" con gráficos | LATAM Finance MCP (UF) + `dataviz` |

### MVP recomendado para el hackathon
1. **Fintoc o Mercado Pago en sandbox** para cobrar sin pedir datos bancarios.
2. **Chile Invoice MCP** para emitir la boleta automáticamente al confirmarse el pago.
3. **Conciliación con planillas** (`xlsx`) para mostrar el antes (planilla) y el después (todo cuadrado).
4. **AP2 y aprobación humana** como el "por qué es seguro" del pitch.

### Checklist de seguridad
- [ ] Solo credenciales de sandbox o test durante la demo.
- [ ] Llaves con permisos mínimos por agente (RAK en Stripe, scopes OAuth).
- [ ] Confirmación humana antes de cualquier escritura (pago, reembolso, transferencia).
- [ ] No combinar MCPs de pago con fuentes no confiables sin aislar el contexto (prompt injection).
- [ ] Log de auditoría de cada acción de los agentes.
- [ ] Ningún dato sensible en URLs ni en prompts.

---

## Fuentes
- Fintoc MCP: https://docs.fintoc.com/docs/resources/building-with-ai/model-context-protocol-mcp
- Mercado Pago MCP: https://mercadopago.cl/developers/en/docs/mcp-server/overview
- Stripe MCP: https://docs.stripe.com/mcp — Skills: https://docs.stripe.com/skills
- PayPal Agent Toolkit: https://developer.paypal.com/tools/agent-toolkit
- Chile Invoice MCP: https://glama.ai/mcp/servers/gcjogl1ufq
- LATAM Finance MCP: https://apify.com/s0rgcl/latam-finance-mcp-server
- AP2 (Google Cloud): https://cloud.google.com/blog/products/ai-machine-learning/announcing-agents-to-payments-ap2-protocol
- AP2 en FIDO Alliance: https://blog.google/products-and-platforms/platforms/google-pay/agent-payments-protocol-fido-alliance/
- x402 / MPP (Cloudflare): https://developers.cloudflare.com/agents/tools/payments/
- Coinbase para agentes: https://docs.cdp.coinbase.com/ai-agents/overview
- Claude for Financial Services: https://claude.com/docs/office-agents/fsi-plugins
- Plaid MCP: https://plaid.com/blog/plaid-mcp-ai-assistant-claude/
