// SPDX-License-Identifier: AGPL-3.0-only
import { GATEWAY_VERSION } from '@wireseal/shared/discovery';
import { PROVIDER_LIST, RECEIPT_ID_REGEX } from '@wireseal/shared';

export const MCP_APP_EXTENSION_ID = 'io.modelcontextprotocol/ui' as const;
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app' as const;
export const MCP_APP_PROTOCOL_VERSION = '2026-01-26' as const;

export const MCP_APP_URIS = {
  MODEL_PICKER: 'ui://wireseal/model-picker',
  RECEIPT_VERIFIER: 'ui://wireseal/receipt-verifier',
  LIVE_OBSERVATORY: 'ui://wireseal/live-observatory',
} as const;

export type McpAppUri = (typeof MCP_APP_URIS)[keyof typeof MCP_APP_URIS];

export const MCP_APP_EXTENSION_CAPABILITY = {
  [MCP_APP_EXTENSION_ID]: {
    mimeTypes: [MCP_APP_MIME_TYPE],
  },
} as const;

export const MCP_APP_DISCOVERY_DESCRIPTOR = {
  extension: MCP_APP_EXTENSION_ID,
  mimeType: MCP_APP_MIME_TYPE,
  widgets: [
    MCP_APP_URIS.MODEL_PICKER,
    MCP_APP_URIS.RECEIPT_VERIFIER,
    MCP_APP_URIS.LIVE_OBSERVATORY,
  ],
} as const;

export const MCP_APP_RESOURCE_META = {
  ui: {
    prefersBorder: true,
    csp: {
      connectDomains: [] as readonly string[],
      resourceDomains: [] as readonly string[],
    },
  },
} as const;

export function buildMcpAppToolMeta(resourceUri: McpAppUri) {
  return {
    ui: {
      resourceUri,
      prefersBorder: true,
    },
  } as const;
}

export const MCP_APP_RESOURCE_DEFINITIONS = [
  {
    uri: MCP_APP_URIS.MODEL_PICKER,
    name: 'wireseal-model-picker',
    title: 'Wireseal Live Free Model Picker',
    description:
      'Interactive filterable free AI model picker with :never-stop, :zdr, and :redact modifiers, live provider pool counts, context lengths, throughput, and one-click CLI/chat actions.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: MCP_APP_RESOURCE_META,
  },
  {
    uri: MCP_APP_URIS.RECEIPT_VERIFIER,
    name: 'wireseal-receipt-verifier',
    title: 'Wireseal Cryptographic Receipt Verifier',
    description:
      'Interactive Swiss two-stage receipt verification card inspecting Ed25519 signature validity, RFC 6962 C2SP Merkle inclusion proof, silent model swap detection, and CLI verification commands.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: MCP_APP_RESOURCE_META,
  },
  {
    uri: MCP_APP_URIS.LIVE_OBSERVATORY,
    name: 'wireseal-live-observatory',
    title: 'Wireseal Live Provider Observatory',
    description:
      'Interactive mini live observatory across Wireseal zero-card AI providers with 1-Click OAuth and ZDR filters, Speed/Success/429 sorting, live p50 TTFT, throughput, and silent-swap alerts.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: MCP_APP_RESOURCE_META,
  },
] as const;

export interface McpAppToolNames {
  readonly listModels: string;
  readonly verifyReceipt: string;
  readonly liveObservatory: string;
}

export interface RenderMcpAppOptions {
  readonly gatewayOrigin?: string;
  readonly webOrigin?: string;
  readonly toolNames?: Partial<McpAppToolNames>;
}

const DEFAULT_GATEWAY_ORIGIN = 'https://api.wireseal.dev';
const DEFAULT_WEB_ORIGIN = 'https://wireseal.dev';

const DEFAULT_TOOL_NAMES: McpAppToolNames = {
  listModels: 'wireseal_list_live_models',
  verifyReceipt: 'wireseal_verify_receipt',
  liveObservatory: 'wireseal_get_live_observatory',
};

const OAUTH_PROVIDER_IDS: readonly string[] = PROVIDER_LIST.filter((p) => p.oauthSupported).map(
  (p) => p.id,
);

const WIRESEAL_LOGO_SVG = `<svg class="ws-logo" xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 64 64" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="61" height="61" rx="15" class="ws-logo-bg" stroke-width="1.5"/><g transform="translate(6.4 6.4) scale(0.8)"><path d="M12 18C12 14.7 14.7 12 18 12H44L36.5 20.5H20.5V34.5L12 43V18Z" class="ws-logo-ink"/><path d="M52 46C52 49.3 49.3 52 46 52H20L27.5 43.5H43.5V29.5L52 21V46Z" class="ws-logo-ink"/><rect x="28" y="28" width="8" height="8" transform="rotate(45 32 32)" fill="#10B981"/></g></svg>`;

function serializeSafeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function resolveToolNames(partial?: Partial<McpAppToolNames>): McpAppToolNames {
  return {
    listModels: partial?.listModels ?? DEFAULT_TOOL_NAMES.listModels,
    verifyReceipt: partial?.verifyReceipt ?? DEFAULT_TOOL_NAMES.verifyReceipt,
    liveObservatory: partial?.liveObservatory ?? DEFAULT_TOOL_NAMES.liveObservatory,
  };
}

const SHARED_WIDGET_CSS = `
:root{
  color-scheme:dark;
  --bg:#050608;
  --surface:#0B0D12;
  --surface-2:#11151E;
  --surface-hover:#161B26;
  --border:rgba(255,255,255,0.09);
  --border-strong:rgba(255,255,255,0.16);
  --text:#F4F4F6;
  --text-2:#CBD5E1;
  --muted:#8B95A7;
  --emerald:#10B981;
  --emerald-dim:rgba(16,185,129,0.14);
  --emerald-border:rgba(16,185,129,0.34);
  --amber:#F59E0B;
  --amber-dim:rgba(245,158,11,0.14);
  --amber-border:rgba(245,158,11,0.35);
  --crimson:#EF4444;
  --crimson-dim:rgba(239,68,68,0.15);
  --crimson-border:rgba(239,68,68,0.45);
  --sky:#38BDF8;
  --sky-dim:rgba(56,189,248,0.12);
  --sky-border:rgba(56,189,248,0.32);
  --logo-bg:#08090C;
  --logo-stroke:rgba(255,255,255,0.16);
  --logo-ink:#F4F4F6;
  --radius:12px;
  --radius-sm:8px;
  --font-sans:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  --font-mono:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono",monospace;
}
:root[data-theme="light"]{
  color-scheme:light;
  --bg:#F8FAFC;
  --surface:#FFFFFF;
  --surface-2:#F1F5F9;
  --surface-hover:#E2E8F0;
  --border:rgba(15,23,42,0.11);
  --border-strong:rgba(15,23,42,0.2);
  --text:#0F172A;
  --text-2:#334155;
  --muted:#64748B;
  --emerald:#059669;
  --emerald-dim:rgba(5,150,105,0.1);
  --emerald-border:rgba(5,150,105,0.34);
  --amber:#B45309;
  --amber-dim:rgba(217,119,6,0.1);
  --amber-border:rgba(217,119,6,0.35);
  --crimson:#DC2626;
  --crimson-dim:rgba(220,38,38,0.1);
  --crimson-border:rgba(220,38,38,0.4);
  --sky:#0284C7;
  --sky-dim:rgba(2,132,199,0.1);
  --sky-border:rgba(2,132,199,0.3);
  --logo-bg:#0B0D12;
  --logo-stroke:rgba(15,23,42,0.18);
  --logo-ink:#F4F4F6;
}
@media(prefers-color-scheme:light){
  :root:not([data-theme="dark"]){
    color-scheme:light;
    --bg:#F8FAFC;
    --surface:#FFFFFF;
    --surface-2:#F1F5F9;
    --surface-hover:#E2E8F0;
    --border:rgba(15,23,42,0.11);
    --border-strong:rgba(15,23,42,0.2);
    --text:#0F172A;
    --text-2:#334155;
    --muted:#64748B;
    --emerald:#059669;
    --emerald-dim:rgba(5,150,105,0.1);
    --emerald-border:rgba(5,150,105,0.34);
    --amber:#B45309;
    --amber-dim:rgba(217,119,6,0.1);
    --amber-border:rgba(217,119,6,0.35);
    --crimson:#DC2626;
    --crimson-dim:rgba(220,38,38,0.1);
    --crimson-border:rgba(220,38,38,0.4);
    --sky:#0284C7;
    --sky-dim:rgba(2,132,199,0.1);
    --sky-border:rgba(2,132,199,0.3);
  }
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:var(--font-sans);font-size:13px;line-height:1.45;-webkit-font-smoothing:antialiased}
.ws-root{padding:14px;display:flex;flex-direction:column;gap:12px;min-height:120px}
.ws-header{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-bottom:10px;border-bottom:1px solid var(--border)}
.ws-brand{display:flex;align-items:center;gap:10px;min-width:0}
.ws-logo{flex-shrink:0}
.ws-logo-bg{fill:var(--logo-bg);stroke:var(--logo-stroke)}
.ws-logo-ink{fill:var(--logo-ink)}
.ws-title-group{min-width:0}
.ws-title{margin:0;font-size:14px;font-weight:650;letter-spacing:-0.015em;color:var(--text);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ws-subtitle{margin:2px 0 0;font-size:11.5px;color:var(--muted)}
.ws-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.ws-pill{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:999px;border:1px solid var(--border);background:var(--surface);color:var(--text-2);font-size:11.5px;font-weight:500;cursor:pointer;transition:background .12s,border-color .12s,color .12s;user-select:none;font-family:inherit}
.ws-pill:hover{background:var(--surface-hover);border-color:var(--border-strong);color:var(--text)}
.ws-pill[aria-pressed="true"],.ws-pill.active{background:var(--emerald-dim);border-color:var(--emerald-border);color:var(--emerald)}
.ws-pill.mod-active{background:var(--sky-dim);border-color:var(--sky-border);color:var(--sky)}
.ws-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:5px 10px;border-radius:var(--radius-sm);border:1px solid var(--border);background:var(--surface-2);color:var(--text);font-size:11.5px;font-weight:550;cursor:pointer;transition:background .12s,border-color .12s,transform .08s;font-family:inherit;white-space:nowrap}
.ws-btn:hover{background:var(--surface-hover);border-color:var(--border-strong)}
.ws-btn:active{transform:translateY(0.5px)}
.ws-btn:disabled{opacity:0.55;cursor:not-allowed}
.ws-btn-primary{background:var(--emerald-dim);border-color:var(--emerald-border);color:var(--emerald)}
.ws-btn-primary:hover{background:var(--emerald);border-color:var(--emerald);color:#04110B}
.ws-btn:focus-visible,.ws-pill:focus-visible,.ws-input:focus-visible{outline:2px solid var(--emerald);outline-offset:1px}
.ws-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;font-size:10.5px;font-weight:600;letter-spacing:0.01em;border:1px solid var(--border);background:var(--surface-2);color:var(--text-2);white-space:nowrap}
.ws-badge-emerald{background:var(--emerald-dim);border-color:var(--emerald-border);color:var(--emerald)}
.ws-badge-amber{background:var(--amber-dim);border-color:var(--amber-border);color:var(--amber)}
.ws-badge-crimson{background:var(--crimson-dim);border-color:var(--crimson-border);color:var(--crimson)}
.ws-badge-sky{background:var(--sky-dim);border-color:var(--sky-border);color:var(--sky)}
.ws-dot{width:7px;height:7px;border-radius:999px;display:inline-block;flex-shrink:0}
.ws-dot-live{background:var(--emerald);box-shadow:0 0 0 3px var(--emerald-dim)}
.ws-dot-warn{background:var(--amber)}
.ws-dot-err{background:var(--crimson)}
.ws-dot-off{background:var(--muted)}
.ws-input{width:100%;padding:7px 10px;border-radius:var(--radius-sm);border:1px solid var(--border);background:var(--surface);color:var(--text);font-size:12.5px;font-family:inherit}
.ws-input::placeholder{color:var(--muted)}
.ws-mono{font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.ws-num{font-variant-numeric:tabular-nums}
.ws-toolbar{display:flex;flex-direction:column;gap:8px}
.ws-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.ws-row-between{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.ws-card{border:1px solid var(--border);background:var(--surface);border-radius:var(--radius);padding:11px 12px}
.ws-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.ws-grid-4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
@media(max-width:600px){.ws-grid-2{grid-template-columns:1fr}.ws-grid-4{grid-template-columns:repeat(2,minmax(0,1fr))}}
.ws-kpi{border:1px solid var(--border);background:var(--surface);border-radius:var(--radius-sm);padding:8px 10px}
.ws-kpi-label{font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:0.04em}
.ws-kpi-val{margin-top:3px;font-size:16px;font-weight:680;color:var(--text)}
.ws-empty{border:1px dashed var(--border-strong);border-radius:var(--radius);padding:20px 14px;text-align:center;color:var(--muted)}
.ws-toast{position:fixed;right:12px;bottom:12px;padding:7px 11px;border-radius:var(--radius-sm);background:var(--surface-2);border:1px solid var(--emerald-border);color:var(--emerald);font-size:11.5px;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,0.35);opacity:0;pointer-events:none;transform:translateY(6px);transition:opacity .15s,transform .15s;z-index:20}
.ws-toast.show{opacity:1;transform:translateY(0)}
.ws-list{display:flex;flex-direction:column;gap:8px}
.ws-model-card{border:1px solid var(--border);background:var(--surface);border-radius:var(--radius);padding:10px 12px;display:flex;flex-direction:column;gap:8px;transition:border-color .12s}
.ws-model-card:hover{border-color:var(--border-strong)}
.ws-model-slug{font-size:12px;color:var(--emerald);word-break:break-all}
.ws-meta-line{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11.5px;color:var(--muted)}
.ws-alert-banner{border:1px solid var(--crimson-border);background:var(--crimson-dim);border-radius:var(--radius);padding:10px 12px;color:var(--crimson);display:flex;flex-direction:column;gap:4px}
.ws-alert-title{font-size:12.5px;font-weight:750;letter-spacing:0.04em;text-transform:uppercase}
.ws-kv-list{display:grid;grid-template-columns:minmax(110px,auto) 1fr;gap:5px 12px;font-size:12px}
.ws-kv-key{color:var(--muted)}
.ws-kv-val{color:var(--text);word-break:break-all}
.ws-table-wrap{overflow-x:auto;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface)}
.ws-table{width:100%;border-collapse:collapse;font-size:12px}
.ws-table th{text-align:left;padding:8px 10px;font-size:10.5px;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted);border-bottom:1px solid var(--border);background:var(--surface-2);white-space:nowrap}
.ws-table td{padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:middle}
.ws-table tr:last-child td{border-bottom:none}
.ws-table tr:hover td{background:var(--surface-hover)}
.ws-footer-note{font-size:11px;color:var(--muted);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`;

const SHARED_MCP_APP_BRIDGE_JS = `
(function(global){
  function createEl(tag, opts, children){
    var el = document.createElement(tag);
    if(opts){
      if(opts.className) el.className = opts.className;
      if(opts.text !== undefined) el.textContent = String(opts.text);
      if(opts.type) el.type = opts.type;
      if(opts.placeholder) el.placeholder = opts.placeholder;
      if(opts.value !== undefined) el.value = String(opts.value);
      if(opts.title) el.title = opts.title;
      if(opts.disabled) el.disabled = true;
      if(opts.attrs){
        var keys = Object.keys(opts.attrs);
        for(var i = 0; i < keys.length; i++){
          el.setAttribute(keys[i], String(opts.attrs[keys[i]]));
        }
      }
      if(opts.onClick) el.addEventListener('click', opts.onClick);
      if(opts.onInput) el.addEventListener('input', opts.onInput);
    }
    if(children){
      for(var j = 0; j < children.length; j++){
        var child = children[j];
        if(child === null || child === undefined || child === false) continue;
        if(typeof child === 'string' || typeof child === 'number'){
          el.appendChild(document.createTextNode(String(child)));
        } else {
          el.appendChild(child);
        }
      }
    }
    return el;
  }

  function showToast(message){
    var toast = document.getElementById('ws-toast');
    if(!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function(){ toast.classList.remove('show'); }, 1800);
  }

  function copyText(text, label){
    var done = function(){ showToast(label || 'Copied to clipboard'); };
    if(navigator.clipboard && typeof navigator.clipboard.writeText === 'function'){
      try {
        navigator.clipboard.writeText(text).then(done, function(){ fallbackCopy(text, done); });
      } catch(_e) { fallbackCopy(text, done); }
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, onDone){
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    var copied = false;
    try {
      ta.select();
      copied = document.execCommand('copy') === true;
    } catch(_e) {} finally { document.body.removeChild(ta); }
    if(!copied) showToast('Copy failed. Select and copy the text manually.');
    else if(onDone) onDone();
  }

  function extractToolPayload(params){
    var payload = readToolData(params);
    // Keep typed failure details (e.g. silent swaps), never a success in a failed envelope.
    if(params && (params.isError === true || (params.result && params.result.isError === true))){
      return payload && payload.ok === false ? payload : null;
    }
    return payload;
  }

  function readToolData(params){
    if(!params || typeof params !== 'object') return null;
    if(params.structuredContent && typeof params.structuredContent === 'object'){
      return params.structuredContent;
    }
    var payload = params.result && typeof params.result === 'object' ? params.result : params;
    if(payload.structuredContent && typeof payload.structuredContent === 'object'){
      return payload.structuredContent;
    }
    if(Array.isArray(payload.content)){
      for(var i = 0; i < payload.content.length; i++){
        var item = payload.content[i];
        if(item && item.type === 'text' && typeof item.text === 'string'){
          try {
            var parsed = JSON.parse(item.text);
            if(parsed && typeof parsed === 'object') return parsed;
          } catch(_e) {}
        }
      }
    }
    return null;
  }

  function applyHostContext(ctx){
    if(!ctx || typeof ctx !== 'object') return;
    if(ctx.theme === 'light' || ctx.theme === 'dark'){
      document.documentElement.setAttribute('data-theme', ctx.theme);
    }
    if(typeof ctx.locale === 'string' && /^[A-Za-z0-9_-]{2,24}$/.test(ctx.locale)){
      document.documentElement.lang = ctx.locale;
    }
  }

  function createMcpAppBridge(appInfo, handlers){
    var nextId = 1;
    var hostOrigin = null;
    var pending = new Map();
    var lastW = 0;
    var lastH = 0;
    var rafPending = false;

    function post(message){
      try {
        if(window.parent && window.parent !== window){
          window.parent.postMessage(message, hostOrigin || '*');
        }
      } catch(_e) {}
    }

    function sendRequest(method, params){
      var id = nextId++;
      return new Promise(function(resolve, reject){
        var timeout = setTimeout(function(){
          if(pending.delete(id)) reject(new Error('Host did not respond. Please retry.'));
        }, 30000);
        pending.set(id, { method: method, resolve: resolve, reject: reject, timeout: timeout });
        post({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
      });
    }

    function sendNotification(method, params){
      post({ jsonrpc: '2.0', method: method, params: params || {} });
    }

    function notifySize(){
      if(rafPending) return;
      rafPending = true;
      requestAnimationFrame(function(){
        rafPending = false;
        var rect = document.documentElement.getBoundingClientRect();
        var w = Math.ceil(rect.width);
        var h = Math.ceil(Math.max(document.body.scrollHeight, rect.height));
        if(w !== lastW || h !== lastH){
          lastW = w;
          lastH = h;
          sendNotification('ui/notifications/size-changed', { width: w, height: h });
        }
      });
    }

    window.addEventListener('message', function(ev){
      if(ev.source !== window.parent || window.parent === window) return;
      if(hostOrigin && ev.origin !== hostOrigin) return;
      var msg = ev.data;
      if(!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
      if(Object.prototype.hasOwnProperty.call(msg, 'id') && !msg.method){
        var waiter = pending.get(msg.id);
        if(waiter){
          if(waiter.method === 'ui/initialize' && !msg.error && msg.result && ev.origin && ev.origin !== 'null'){
            hostOrigin = ev.origin;
          }
          pending.delete(msg.id);
          clearTimeout(waiter.timeout);
          if(msg.error) waiter.reject(msg.error);
          else waiter.resolve(msg.result);
        }
        return;
      }
      if(typeof msg.method !== 'string') return;
      if(msg.method === 'ui/notifications/host-context-changed'){
        applyHostContext(msg.params);
        if(handlers.onHostContext) handlers.onHostContext(msg.params);
        notifySize();
      } else if(msg.method === 'ui/notifications/tool-input'){
        if(handlers.onToolInput) handlers.onToolInput(msg.params);
        notifySize();
      } else if(msg.method === 'ui/notifications/tool-result'){
        var data = extractToolPayload(msg.params);
        if(handlers.onToolResult) handlers.onToolResult(data, msg.params);
        notifySize();
      } else if(msg.method === 'ui/resource-teardown' && Object.prototype.hasOwnProperty.call(msg, 'id')){
        pending.forEach(function(waiter){ clearTimeout(waiter.timeout); });
        pending.clear();
        post({ jsonrpc: '2.0', id: msg.id, result: {} });
      }
    });

    if(typeof ResizeObserver === 'function'){
      var ro = new ResizeObserver(notifySize);
      ro.observe(document.documentElement);
      if(document.body) ro.observe(document.body);
    }

    sendRequest('ui/initialize', {
      protocolVersion: ${serializeSafeInlineJson(MCP_APP_PROTOCOL_VERSION)},
      appInfo: appInfo,
      appCapabilities: {}
    }).then(function(initResult){
      if(initResult && initResult.hostContext){
        applyHostContext(initResult.hostContext);
      }
      sendNotification('ui/notifications/initialized', {});
      notifySize();
    }).catch(function(){
      notifySize();
    });

    return {
      callTool: function(name, args){
        return sendRequest('tools/call', { name: name, arguments: args || {} }).then(function(res){
          var payload = extractToolPayload(res);
          if(!payload && res && res.isError === true) throw new Error('Tool call failed.');
          return payload || res;
        });
      },
      sendMessage: function(text){
        var block = { type: 'text', text: text };
        return sendRequest('ui/message', { role: 'user', content: [block] }).catch(function(err){
          // The January example uses one block. Retry only on explicit invalid params.
          if(!err || err.code !== -32602) throw err;
          return sendRequest('ui/message', { role: 'user', content: block });
        });
      },
      notifySize: notifySize
    };
  }

  global.WiresealApp = {
    el: createEl,
    toast: showToast,
    copy: copyText,
    bridge: createMcpAppBridge
  };
})(window);
`;

function wrapAppHtml(options: {
  readonly title: string;
  readonly headerTitle: string;
  readonly headerSubtitle: string;
  readonly headerBadgeId: string;
  readonly headerBadgeText: string;
  readonly config: Record<string, unknown>;
  readonly scriptBody: string;
}): string {
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${options.title}</title>
<style>${SHARED_WIDGET_CSS}</style>
</head>
<body>
<main class="ws-root">
  <header class="ws-header">
    <div class="ws-brand">
      ${WIRESEAL_LOGO_SVG}
      <div class="ws-title-group">
        <h1 class="ws-title"><span>${options.headerTitle}</span><span id="${options.headerBadgeId}" class="ws-badge ws-badge-emerald">${options.headerBadgeText}</span></h1>
        <p class="ws-subtitle">${options.headerSubtitle}</p>
      </div>
    </div>
    <div id="ws-header-actions" class="ws-actions"></div>
  </header>
  <section id="ws-app-body" aria-live="polite"></section>
  <footer class="ws-footer-note">
    <span>Wireseal Open-Source Zero-Card Gateway · 0% BYOK Markup</span>
    <span class="ws-mono">SEP-1865 MCP App</span>
  </footer>
</main>
<div id="ws-toast" class="ws-toast" role="status" aria-live="polite"></div>
<script>
window.__WIRESEAL_APP_CONFIG__=${serializeSafeInlineJson(options.config)};
${SHARED_MCP_APP_BRIDGE_JS}
${options.scriptBody}
</script>
</body>
</html>`;
}

export function renderModelPickerAppHtml(options: RenderMcpAppOptions = {}): string {
  const toolNames = resolveToolNames(options.toolNames);
  const gatewayOrigin = options.gatewayOrigin ?? DEFAULT_GATEWAY_ORIGIN;
  const webOrigin = options.webOrigin ?? DEFAULT_WEB_ORIGIN;

  const scriptBody = `
(function(){
  var W = window.WiresealApp;
  var cfg = window.__WIRESEAL_APP_CONFIG__;
  var oauthSet = new Set(cfg.oauthProviders || []);
  var pageSize = 40;
  var state = {
    models: [],
    aliases: [],
    generatedAt: null,
    filter: 'all',
    search: '',
    hostZdr: false,
    visibleCount: pageSize,
    mods: { neverStop: false, zdr: false, redact: false },
    loading: false,
    error: null
  };

  var bodyEl = document.getElementById('ws-app-body');
  var actionsEl = document.getElementById('ws-header-actions');
  var countBadgeEl = document.getElementById('ws-picker-count');

  function formatCtx(ctx){
    if(typeof ctx !== 'number' || !isFinite(ctx) || ctx <= 0) return '—';
    if(ctx >= 1000000) return (ctx / 1000000).toFixed(ctx % 1000000 === 0 ? 0 : 1) + 'M ctx';
    return Math.round(ctx / 1000) + 'K ctx';
  }

  function requireZdr(){
    return state.hostZdr || state.filter === 'zdr' || state.mods.zdr;
  }

  function applyModifiers(baseSlug){
    var slug = String(baseSlug || '');
    if(state.mods.neverStop && slug.indexOf(':never-stop') === -1) slug += ':never-stop';
    if(requireZdr() && slug.toLowerCase().indexOf(':zdr') === -1) slug += ':zdr';
    if(state.mods.redact && slug.indexOf(':redact') === -1) slug += ':redact';
    return slug;
  }

  function hasOAuth(model){
    if(model && model.oauthAvailable === true) return true;
    var providers = Array.isArray(model && model.providers) ? model.providers : [];
    for(var i = 0; i < providers.length; i++){
      if(oauthSet.has(providers[i])) return true;
    }
    return false;
  }

  function matchesFilter(model){
    if(requireZdr() && model.zdr !== true) return false;
    if(state.filter === 'oauth' && !hasOAuth(model)) return false;
    if(state.filter === 'coding' && model.category !== 'coding') return false;
    if(state.filter === 'reasoning' && model.category !== 'reasoning') return false;
    if(state.filter === 'vision' && !model.supportsVision && model.category !== 'vision') return false;
    var q = state.search.trim().toLowerCase();
    if(!q) return true;
    var hay = [
      model.id || '',
      model.name || '',
      model.category || '',
      Array.isArray(model.providers) ? model.providers.join(' ') : ''
    ].join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  function refreshFromHost(){
    state.loading = true;
    state.error = null;
    render();
    var args = {};
    if(requireZdr()) args.zdr_only = true;
    if(state.filter === 'coding' || state.filter === 'reasoning' || state.filter === 'vision'){
      args.category = state.filter;
    }
    bridge.callTool(cfg.toolName, args).then(function(payload){
      state.loading = false;
      ingestPayload(payload);
    }).catch(function(err){
      state.loading = false;
      state.error = (err && err.message) ? String(err.message) : 'Unable to refresh catalog.';
      render();
    });
  }

  function ingestPayload(payload){
    function validRow(row){
      return row && typeof row.id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]*$/.test(row.id);
    }
    if(!payload || !Array.isArray(payload.models) || !payload.models.every(validRow) ||
       (payload.aliases !== undefined && (!Array.isArray(payload.aliases) || !payload.aliases.every(validRow)))){
      state.error = 'Could not load a valid catalog. Please retry.';
      render();
      return;
    }
    state.models = payload.models;
    state.aliases = payload.aliases || [];
    state.visibleCount = pageSize;
    if(payload.generatedAt){
      state.generatedAt = String(payload.generatedAt);
    }
    state.error = null;
    render();
  }

  var refreshBtn = W.el('button', {
    className: 'ws-btn',
    text: 'Refresh Live Pool',
    onClick: refreshFromHost
  });
  actionsEl.appendChild(refreshBtn);

  function render(){
    refreshBtn.disabled = state.loading;
    refreshBtn.textContent = state.loading ? 'Refreshing...' : 'Refresh Live Pool';

    var filtered = state.models.filter(matchesFilter);
    countBadgeEl.textContent = filtered.length + ' / ' + state.models.length + ' Live';

    var filterDefs = [
      { id: 'all', label: 'All' },
      { id: 'zdr', label: 'ZDR Only' },
      { id: 'oauth', label: '1-Click OAuth' },
      { id: 'coding', label: 'Coding' },
      { id: 'reasoning', label: 'Reasoning' },
      { id: 'vision', label: 'Vision' }
    ];
    var filterRow = W.el('div', { className: 'ws-row', attrs: { role: 'group', 'aria-label': 'Model filters' } },
      filterDefs.map(function(f){
        return W.el('button', {
          className: 'ws-pill' + (state.filter === f.id ? ' active' : ''),
          text: f.label,
          attrs: { 'aria-pressed': String(state.filter === f.id) },
          onClick: function(){ state.filter = f.id; state.visibleCount = pageSize; render(); }
        });
      })
    );

    var modDefs = [
      { key: 'neverStop', label: ':never-stop' },
      { key: 'zdr', label: ':zdr' },
      { key: 'redact', label: ':redact' }
    ];
    var modRow = W.el('div', { className: 'ws-row', attrs: { role: 'group', 'aria-label': 'Routing modifiers' } },
      [W.el('span', { className: 'ws-kv-key', text: 'Modifiers:' })].concat(
        modDefs.map(function(m){
          var isZdr = m.key === 'zdr';
          var active = isZdr ? requireZdr() : Boolean(state.mods[m.key]);
          return W.el('button', {
            className: 'ws-pill ws-mono' + (active ? ' mod-active' : ''),
            text: m.label,
            attrs: { 'aria-pressed': String(active) },
            disabled: isZdr && state.hostZdr,
            onClick: function(){
              if(isZdr && state.hostZdr) return;
              if(isZdr && state.filter === 'zdr') state.filter = 'all';
              state.mods[m.key] = !active;
              render();
            }
          });
        })
      )
    );

    var searchInput = W.el('input', {
      className: 'ws-input',
      type: 'search',
      placeholder: 'Search models, families, or providers (e.g. deepseek, qwen, groq, openrouter)...',
      value: state.search,
      attrs: { 'aria-label': 'Search free models' },
      onInput: function(ev){ state.search = ev.target.value; state.visibleCount = pageSize; renderListOnly(); }
    });

    var toolbar = W.el('div', { className: 'ws-toolbar' }, [filterRow, modRow, searchInput]);
    var listContainer = W.el('div', { className: 'ws-list', attrs: { id: 'ws-model-list' } });

    var children = [toolbar];
    if(state.error){
      children.push(W.el('div', { className: 'ws-alert-banner' }, [
        W.el('div', { className: 'ws-alert-title', text: 'Refresh Error' }),
        W.el('div', { text: state.error })
      ]));
    }
    if(state.aliases.length > 0){
      var aliasPills = state.aliases.slice(0, 6).map(function(a){
        var fullSlug = applyModifiers(a.id);
        return W.el('button', {
          className: 'ws-pill ws-mono',
          text: fullSlug,
          title: a.description || a.id,
          onClick: function(){ W.copy(fullSlug, 'Copied alias ' + fullSlug); }
        });
      });
      children.push(W.el('div', { className: 'ws-row' }, [
        W.el('span', { className: 'ws-kv-key', text: 'Aliases:' })
      ].concat(aliasPills)));
    }
    children.push(listContainer);
    bodyEl.replaceChildren.apply(bodyEl, children);
    populateList(listContainer, filtered);
    bridge.notifySize();
  }

  function renderListOnly(){
    var listEl = document.getElementById('ws-model-list');
    if(!listEl) return;
    var filtered = state.models.filter(matchesFilter);
    countBadgeEl.textContent = filtered.length + ' / ' + state.models.length + ' Live';
    populateList(listEl, filtered);
    bridge.notifySize();
  }

  function populateList(container, models){
    if(models.length === 0){
      container.replaceChildren(W.el('div', {
        className: 'ws-empty',
        text: state.models.length === 0
          ? 'Waiting for live Wireseal model catalog from host tool result — or click Refresh Live Pool.'
          : 'No models matched the active filter and search query.'
      }));
      return;
    }

    var cards = models.slice(0, state.visibleCount).map(function(m){
      var effectiveSlug = applyModifiers(m.id);
      var cliCmd = 'wireseal chat --model ' + effectiveSlug;
      var providers = Array.isArray(m.providers) ? m.providers : [];
      var liveRoutesCount = Array.isArray(m.routes)
        ? m.routes.filter(function(r){ return r && r.live_available !== false; }).length
        : providers.length;
      var speedVal = (typeof m.p50TokPerSec === 'number' && m.p50TokPerSec > 0)
        ? Math.round(m.p50TokPerSec)
        : (typeof m.typicalTokPerSec === 'number' && m.typicalTokPerSec > 0 ? Math.round(m.typicalTokPerSec) : null);
      var isLive = m.liveAvailable !== false && m.live_available !== false;

      var badges = [
        W.el('span', { className: 'ws-badge', text: m.category || 'general' })
      ];
      if(m.zdr){
        badges.push(W.el('span', { className: 'ws-badge ws-badge-emerald', text: requireZdr() ? ':zdr' : 'ZDR capable' }));
      }
      if(hasOAuth(m)){
        badges.push(W.el('span', { className: 'ws-badge ws-badge-sky', text: '1-Click OAuth' }));
      }
      if(m.supportsTools){
        badges.push(W.el('span', { className: 'ws-badge', text: 'Tools' }));
      }
      if(m.supportsVision){
        badges.push(W.el('span', { className: 'ws-badge', text: 'Vision' }));
      }

      var topRow = W.el('div', { className: 'ws-row-between' }, [
        W.el('div', { className: 'ws-row' }, [
          W.el('span', { className: 'ws-dot ' + (isLive ? 'ws-dot-live' : 'ws-dot-off'), title: isLive ? 'Live healthy pool' : 'Offline' }),
          W.el('strong', { text: m.name || m.id })
        ]),
        W.el('div', { className: 'ws-row' }, badges)
      ]);

      var slugRow = W.el('div', { className: 'ws-model-slug ws-mono', text: effectiveSlug });

      var metaItems = [
        W.el('span', { className: 'ws-num', text: liveRoutesCount + (liveRoutesCount === 1 ? ' pool' : ' pools') }),
        W.el('span', { className: 'ws-num', text: formatCtx(m.contextLength) }),
        W.el('span', { className: 'ws-num', text: speedVal !== null ? (speedVal + ' t/s') : '— t/s' })
      ];
      if(typeof m.p50TtftMs === 'number' && m.p50TtftMs > 0){
        metaItems.push(W.el('span', { className: 'ws-num', text: Math.round(m.p50TtftMs) + 'ms TTFT' }));
      }
      if(providers.length > 0){
        metaItems.push(W.el('span', { className: 'ws-mono', text: providers.slice(0, 4).join(', ') + (providers.length > 4 ? ' +' + (providers.length - 4) : '') }));
      }

      var actionRow = W.el('div', { className: 'ws-row' }, [
        W.el('button', {
          className: 'ws-btn',
          text: 'Copy Slug',
          onClick: function(){ W.copy(effectiveSlug, 'Copied ' + effectiveSlug); }
        }),
        W.el('button', {
          className: 'ws-btn ws-mono',
          text: 'Copy wireseal chat',
          onClick: function(){ W.copy(cliCmd, 'Copied CLI command'); }
        }),
        W.el('button', {
          className: 'ws-btn ws-btn-primary',
          text: 'Use in chat',
          onClick: function(){
            bridge.sendMessage('Use Wireseal free model ' + effectiveSlug + ' (via ' + cfg.gatewayOrigin + '/v1) for this task.').then(
              function(){ W.toast('Sent model selection to chat'); },
              function(){ W.copy(effectiveSlug, 'Copied ' + effectiveSlug); }
            );
          }
        })
      ]);

      return W.el('article', { className: 'ws-model-card', attrs: { tabindex: '-1' } }, [
        topRow,
        slugRow,
        W.el('div', { className: 'ws-meta-line' }, metaItems),
        actionRow
      ]);
    });

    if(cards.length < models.length){
      cards.push(W.el('button', {
        className: 'ws-btn',
        text: 'Show more models',
        onClick: function(){
          var firstAdded = state.visibleCount;
          state.visibleCount += pageSize;
          renderListOnly();
          var card = container.children[firstAdded];
          if(card) card.focus();
        }
      }));
    }
    container.replaceChildren.apply(container, cards);
  }

  var bridge = W.bridge(
    { name: 'wireseal-model-picker', version: cfg.version },
    {
      onToolInput: function(params){
        if(params && params.arguments){
          state.hostZdr = params.arguments.zdr_only === true;
          state.filter = typeof params.arguments.category === 'string' ? params.arguments.category :
            state.hostZdr ? 'zdr' : 'all';
        }
        render();
      },
      onToolResult: function(payload){
        if(payload && payload.filters && payload.filters.zdr_only === true) state.hostZdr = true;
        ingestPayload(payload);
      }
    }
  );

  render();
})();
`;

  return wrapAppHtml({
    title: 'Wireseal Live Free Model Picker',
    headerTitle: 'Free Model Picker',
    headerSubtitle: `Zero-card recurring $0.00 catalog across ${PROVIDER_LIST.length} providers`,
    headerBadgeId: 'ws-picker-count',
    headerBadgeText: '0 Live',
    config: {
      version: GATEWAY_VERSION,
      toolName: toolNames.listModels,
      gatewayOrigin,
      webOrigin,
      oauthProviders: OAUTH_PROVIDER_IDS,
    },
    scriptBody,
  });
}

export function renderReceiptVerifierAppHtml(options: RenderMcpAppOptions = {}): string {
  const toolNames = resolveToolNames(options.toolNames);
  const gatewayOrigin = options.gatewayOrigin ?? DEFAULT_GATEWAY_ORIGIN;
  const webOrigin = options.webOrigin ?? DEFAULT_WEB_ORIGIN;

  const scriptBody = `
(function(){
  var W = window.WiresealApp;
  var cfg = window.__WIRESEAL_APP_CONFIG__;
  var state = {
    inputId: '',
    result: null,
    loading: false,
    error: null
  };

  var bodyEl = document.getElementById('ws-app-body');
  var actionsEl = document.getElementById('ws-header-actions');
  var statusBadgeEl = document.getElementById('ws-seal-status');

  var receiptPattern = ${RECEIPT_ID_REGEX};
  var generation = 0;
  var awaitingHost = true;

  function resetLookup(id, fromHost){
    generation++;
    awaitingHost = fromHost;
    state.inputId = id;
    state.result = null;
    state.loading = false;
    state.error = null;
  }

  function acceptResult(payload){
    state.loading = false;
    var id = payload && payload.receipt_id;
    if(typeof id !== 'string' || !receiptPattern.test(id) ||
       (state.inputId && state.inputId !== id) || (payload.receipt && payload.receipt.receiptId !== id)){
      state.error = 'Verification response did not match the requested receipt.';
    } else if(!payload.receipt || typeof payload.ok !== 'boolean'){
      state.error = payload.ok === false && Array.isArray(payload.errors) && payload.errors.length
        ? payload.errors.join(' ') : 'Incomplete receipt verification response.';
    } else {
      state.inputId = id;
      state.result = payload;
    }
    render();
  }

  function verifyById(receiptId){
    resetLookup(receiptId.trim(), false);
    var request = generation;
    if(!receiptPattern.test(state.inputId)){
      state.error = 'Enter a valid rcpt_... receipt ID.';
      render();
      inputEl.focus();
      return;
    }
    state.loading = true;
    render();
    bridge.callTool(cfg.toolName, { receipt_id: state.inputId }).then(function(payload){
      if(request === generation) acceptResult(payload);
    }).catch(function(err){
      if(request !== generation) return;
      state.loading = false;
      state.error = (err && err.message) ? String(err.message) : 'Verification call failed.';
      render();
    });
  }

  // Keep the live input attached while replacing the result and status.
  var inputEl = W.el('input', {
    className: 'ws-input ws-mono',
    type: 'text',
    placeholder: 'rcpt_01JXYZ... (paste Wireseal receipt ID to inspect)',
    attrs: { 'aria-label': 'Receipt ID' },
    onInput: function(ev){
      resetLookup(ev.target.value, false);
      render();
    }
  });
  var verifyBtn = W.el('button', { className: 'ws-btn ws-btn-primary', type: 'submit' });
  var lookupBar = W.el('form', { className: 'ws-row' }, [
    W.el('div', { attrs: { style: 'flex:1;min-width:190px' } }, [inputEl]),
    verifyBtn
  ]);
  lookupBar.addEventListener('submit', function(ev){
    ev.preventDefault();
    if(!state.loading) verifyById(inputEl.value);
  });
  var resultArea = W.el('div', { attrs: { style: 'display:contents' } });
  bodyEl.replaceChildren(lookupBar, resultArea);
  statusBadgeEl.setAttribute('role', 'status');
  var reverifyBtn = W.el('button', {
    className: 'ws-btn',
    text: 'Re-verify',
    onClick: function(){ verifyById(inputEl.value); }
  });
  actionsEl.appendChild(reverifyBtn);

  function kvRow(label, value, mono){
    return [
      W.el('div', { className: 'ws-kv-key', text: label }),
      W.el('div', { className: 'ws-kv-val' + (mono ? ' ws-mono' : ''), text: value === null || value === undefined || value === '' ? '—' : String(value) })
    ];
  }

  function merkleStatus(res){
    if(res.merkle && res.merkle.checked === true &&
       res.merkle.checkpoint_valid === true && res.merkle.inclusion_valid === true &&
       Number.isSafeInteger(res.merkle.index) && res.merkle.index >= 0 &&
       res.merkle.index === res.receipt.merkleIndex) return 'included';
    if(res.merkle && res.merkle.checked === false && res.receipt.merkleIndex == null &&
       res.merkle.index == null && res.merkle.checkpoint_valid === null &&
       res.merkle.inclusion_valid === null) return 'pending';
    return 'failed';
  }

  function swapDetected(res){
    return res.silent_swap_detected === true || res.receipt.silentSwapDetected === true;
  }

  function verified(res){
    return res.ok === true && res.signature_valid === true && res.model_match_valid === true &&
      res.silent_swap_detected === false && !swapDetected(res) && merkleStatus(res) !== 'failed' &&
      Array.isArray(res.errors) && res.errors.length === 0;
  }

  function updateHeaderBadge(){
    var res = state.result;
    if(!res){
      statusBadgeEl.className = 'ws-badge';
      statusBadgeEl.textContent = state.loading ? 'Verifying...' : 'Awaiting Receipt';
      return;
    }
    if(swapDetected(res)){
      statusBadgeEl.className = 'ws-badge ws-badge-crimson';
      statusBadgeEl.textContent = 'SILENT SWAP DETECTED';
      return;
    }
    if(verified(res)){
      var merkleIncluded = merkleStatus(res) === 'included';
      statusBadgeEl.className = 'ws-badge ws-badge-emerald';
      statusBadgeEl.textContent = merkleIncluded ? 'SEALED · 2/2 STAGES' : 'VERIFIED · MERKLE PENDING';
      return;
    }
    statusBadgeEl.className = 'ws-badge ws-badge-crimson';
    statusBadgeEl.textContent = 'VERIFICATION FAILED';
  }

  function render(){
    updateHeaderBadge();
    reverifyBtn.disabled = state.loading || !receiptPattern.test(state.inputId.trim());
    if(inputEl.value !== state.inputId) inputEl.value = state.inputId;
    verifyBtn.textContent = state.loading ? 'Verifying...' : 'Verify Receipt';
    verifyBtn.disabled = state.loading;

    var children = [];
    if(state.error){
      children.push(W.el('div', { className: 'ws-alert-banner', attrs: { role: 'alert' } }, [
        W.el('div', { className: 'ws-alert-title', text: 'Verification Error' }),
        W.el('div', { text: state.error })
      ]));
    }

    var res = state.result;
    if(!res){
      children.push(W.el('div', {
        className: 'ws-empty',
        text: 'The Seal Closes Twice: Stage 1 verifies the Ed25519 signature against active JWKS; Stage 2 verifies RFC 6962 C2SP Merkle tree inclusion.'
      }));
      resultArea.replaceChildren.apply(resultArea, children);
      bridge.notifySize();
      return;
    }

    var receipt = res.receipt;
    var merkle = (res.merkle && typeof res.merkle === 'object') ? res.merkle : {};
    var receiptId = res.receipt_id;

    if(swapDetected(res)){
      children.push(W.el('div', { className: 'ws-alert-banner', attrs: { role: 'alert' } }, [
        W.el('div', { className: 'ws-alert-title', text: 'SILENT SWAP DETECTED' }),
        W.el('div', {
          text: 'Requested "' + (receipt.modelRequested || receipt.upstreamModelRequested || 'unknown') +
            '" but upstream returned "' + (receipt.upstreamModelReturned || receipt.modelServed || 'unknown') + '".'
        })
      ]));
    }

    var stage1Ok = res.signature_valid === true;
    var stage1Card = W.el('section', { className: 'ws-card' }, [
      W.el('div', { className: 'ws-row-between' }, [
        W.el('strong', { text: 'Stage 1 · Ed25519 Signature' }),
        W.el('span', {
          className: 'ws-badge ' + (stage1Ok ? 'ws-badge-emerald' : 'ws-badge-crimson'),
          text: stage1Ok ? 'VALID' : 'INVALID'
        })
      ]),
      W.el('div', { className: 'ws-kv-list', attrs: { style: 'margin-top:8px' } }, []
        .concat(kvRow('Receipt ID', receiptId, true))
        .concat(kvRow('Key ID', res.key_id || receipt.keyId || '—', true))
        .concat(kvRow('Provider', receipt.upstreamProvider || '—', true))
        .concat(kvRow('Proof Tier', receipt.proofTier || '—', true))
        .concat(kvRow('Issued At', receipt.issuedAt || '—', true))
      )
    ]);

    var merkleChecked = merkleStatus(res) !== 'pending';
    var merkleOk = merkleStatus(res) === 'included';
    var merkleBadgeClass = merkleOk ? 'ws-badge-emerald' : (merkleChecked ? 'ws-badge-crimson' : 'ws-badge-amber');
    var merkleBadgeText = merkleOk ? 'INCLUDED' : (merkleChecked ? 'FAILED' : 'PENDING COMPACTION');
    var stage2Card = W.el('section', { className: 'ws-card' }, [
      W.el('div', { className: 'ws-row-between' }, [
        W.el('strong', { text: 'Stage 2 · C2SP Merkle Log' }),
        W.el('span', { className: 'ws-badge ' + merkleBadgeClass, text: merkleBadgeText })
      ]),
      W.el('div', { className: 'ws-kv-list', attrs: { style: 'margin-top:8px' } }, []
        .concat(kvRow('Leaf Index', merkle.index !== null && merkle.index !== undefined ? '#' + merkle.index : 'Pending 15m batch', true))
        .concat(kvRow('Tree Size', merkle.tree_size !== null && merkle.tree_size !== undefined ? merkle.tree_size : 'Pending', true))
        .concat(kvRow('Checkpoint', merkle.checkpoint_valid === true ? 'Signed Valid' : (merkle.checkpoint_valid === false ? 'Invalid' : 'Pending'), false))
        .concat(kvRow('Root Hash', merkle.root_hash_base64 || 'Pending', true))
      )
    ]);

    children.push(W.el('div', { className: 'ws-grid-2' }, [stage1Card, stage2Card]));

    var modelMatchOk = res.model_match_valid === true && !swapDetected(res);
    var privacyBadges = [];
    if(receipt.zdrEnforced === true){
      privacyBadges.push(W.el('span', { className: 'ws-badge ws-badge-emerald', text: ':zdr Enforced' }));
    } else {
      privacyBadges.push(W.el('span', { className: 'ws-badge', text: receipt.privacyPolicy || 'Standard' }));
    }
    if(receipt.toolCallSafety){
      privacyBadges.push(W.el('span', { className: 'ws-badge', text: 'Tools: ' + receipt.toolCallSafety }));
    }

    var traceParts = [];
    if(typeof receipt.ttftMs === 'number') traceParts.push('TTFT ' + Math.round(receipt.ttftMs) + 'ms');
    if(typeof receipt.latencyMs === 'number') traceParts.push('Total ' + Math.round(receipt.latencyMs) + 'ms');
    if(typeof receipt.failoverCount === 'number') traceParts.push('Failovers: ' + receipt.failoverCount);
    if(Array.isArray(receipt.attemptedProviders) && receipt.attemptedProviders.length > 0){
      traceParts.push('Path: ' + receipt.attemptedProviders.join(' -> '));
    }

    var detailCard = W.el('section', { className: 'ws-card' }, [
      W.el('div', { className: 'ws-row-between' }, [
        W.el('strong', { text: 'Model Integrity & Routing Trace' }),
        W.el('span', {
          className: 'ws-badge ' + (modelMatchOk ? 'ws-badge-emerald' : 'ws-badge-crimson'),
          text: modelMatchOk ? 'MODEL MATCH' : 'MISMATCH'
        })
      ]),
      W.el('div', { className: 'ws-kv-list', attrs: { style: 'margin-top:8px' } }, []
        .concat(kvRow('Requested', receipt.modelRequested || '—', true))
        .concat(kvRow('Served', receipt.modelServed || '—', true))
        .concat(kvRow('Upstream Returned', receipt.upstreamModelReturned || receipt.modelServed || '—', true))
        .concat(kvRow('Latency & Trace', traceParts.length > 0 ? traceParts.join(' · ') : '—', true))
      ),
      W.el('div', { className: 'ws-row', attrs: { style: 'margin-top:8px' } }, privacyBadges)
    ]);
    children.push(detailCard);

    if(Array.isArray(res.errors) && res.errors.length > 0){
      children.push(W.el('div', { className: 'ws-alert-banner' }, [
        W.el('div', { className: 'ws-alert-title', text: 'Verification Findings' })
      ].concat(res.errors.map(function(e){ return W.el('div', { text: String(e) }); }))));
    }

    if(receiptId){
      var verifyCmd = 'npx wireseal-verify receipt ' + receiptId + ' --gateway ' + cfg.gatewayOrigin;
      var permalink = cfg.webOrigin + '/verify/' + encodeURIComponent(receiptId);
      children.push(W.el('div', { className: 'ws-row' }, [
        W.el('button', {
          className: 'ws-btn ws-mono',
          text: 'Copy npx wireseal-verify',
          onClick: function(){ W.copy(verifyCmd, 'Copied verification command'); }
        }),
        W.el('button', {
          className: 'ws-btn',
          text: 'Copy Permalink',
          onClick: function(){ W.copy(permalink, 'Copied ' + permalink); }
        }),
        W.el('button', {
          className: 'ws-btn ws-btn-primary',
          text: 'Cite in chat',
          onClick: function(){
            bridge.sendMessage('Receipt ' + receiptId + ' verification status: ok=' + verified(res) +
              ', signature_valid=' + (res.signature_valid === true) +
              ', merkle=' + merkleStatus(res) +
              ', silent_swap_detected=' + swapDetected(res) +
              ' (' + permalink + ').').then(
              function(){ W.toast('Sent receipt summary to chat'); },
              function(){ W.copy(permalink, 'Copied permalink'); }
            );
          }
        })
      ]));
    }

    resultArea.replaceChildren.apply(resultArea, children);
    bridge.notifySize();
  }

  var bridge = W.bridge(
    { name: 'wireseal-receipt-verifier', version: cfg.version },
    {
      onToolInput: function(params){
        if(params && params.arguments && typeof params.arguments.receipt_id === 'string'){
          resetLookup(params.arguments.receipt_id.trim(), true);
          render();
        }
      },
      onToolResult: function(payload){
        if(!awaitingHost) return;
        if(payload && state.inputId && payload.receipt_id && payload.receipt_id !== state.inputId) return;
        awaitingHost = false;
        acceptResult(payload);
      }
    }
  );

  render();
})();
`;

  return wrapAppHtml({
    title: 'Wireseal Cryptographic Receipt Verifier',
    headerTitle: 'Receipt Verifier',
    headerSubtitle: 'The Seal Closes Twice · Ed25519 Signature + RFC 6962 C2SP Merkle Inclusion',
    headerBadgeId: 'ws-seal-status',
    headerBadgeText: 'Awaiting Receipt',
    config: {
      version: GATEWAY_VERSION,
      toolName: toolNames.verifyReceipt,
      gatewayOrigin,
      webOrigin,
    },
    scriptBody,
  });
}

export function renderLiveObservatoryAppHtml(options: RenderMcpAppOptions = {}): string {
  const toolNames = resolveToolNames(options.toolNames);
  const gatewayOrigin = options.gatewayOrigin ?? DEFAULT_GATEWAY_ORIGIN;
  const webOrigin = options.webOrigin ?? DEFAULT_WEB_ORIGIN;

  const scriptBody = `
(function(){
  var W = window.WiresealApp;
  var cfg = window.__WIRESEAL_APP_CONFIG__;
  var state = {
    snapshot: null,
    filter: 'all',
    sort: 'speed',
    search: '',
    loading: false,
    error: null
  };

  var bodyEl = document.getElementById('ws-app-body');
  var actionsEl = document.getElementById('ws-header-actions');
  var sourceBadgeEl = document.getElementById('ws-obs-source');

  var generation = 0;
  var awaitingHost = true;
  function validSnapshot(snap){
    function count(value){ return Number.isSafeInteger(value) && value >= 0; }
    function measure(value){ return value == null || (Number.isFinite(value) && value >= 0); }
    function percent(value){ return value == null || (measure(value) && value <= 100); }
    var summary = snap && snap.summary;
    var swaps = snap && snap.silent_swap_alerts;
    return snap && snap.object === 'observatory_snapshot' && snap.window === '24h' &&
      typeof snap.generated_at === 'string' && Number.isFinite(Date.parse(snap.generated_at)) &&
      ['catalog-baseline','analytics-engine','live-rolling-kv','receipt-store'].includes(snap.data_source) &&
      ['all','oauth','zdr'].includes(snap.filter) && summary && count(summary.total_providers) &&
      count(summary.zdr_providers) && count(summary.oauth_providers) &&
      count(summary.total_observed_calls_24h) && measure(summary.median_ttft_ms) &&
      swaps && count(swaps.total_24h) && Array.isArray(swaps.incidents) &&
      swaps.incidents.every(function(inc){ return inc && typeof inc.type === 'string'; }) &&
      Array.isArray(snap.providers) && (snap.filter !== 'all' || snap.providers.length === summary.total_providers) &&
      snap.providers.every(function(p){
        return p && typeof p.provider === 'string' && typeof p.name === 'string' &&
          ['oauth','byok','zero-signup'].includes(p.authMode) && typeof p.zdr === 'boolean' &&
          count(p.activeModelsCount) && count(p.observedCalls24h) &&
          percent(p.successRatePct) && percent(p.rateLimit429Pct) && measure(p.p50TtftMs) && measure(p.p50TokPerSec);
      });
  }

  function applySnapshot(payload, requestedFilter){
    state.loading = false;
    if(payload && payload.filter === undefined){
      payload = Object.assign({}, payload, { filter: requestedFilter || state.filter });
    }
    if(!validSnapshot(payload) || (requestedFilter && payload.filter !== requestedFilter)){
      state.error = 'Could not load a valid telemetry snapshot. Please retry.';
    } else {
      state.snapshot = payload;
      state.error = null;
      if(!requestedFilter) state.filter = payload.filter;
    }
    render();
  }

  function refreshObservatory(){
    awaitingHost = false;
    var request = ++generation;
    var filter = state.filter;
    state.loading = true;
    state.error = null;
    render();
    bridge.callTool(cfg.toolName, { filter: filter, sort: state.sort }).then(function(payload){
      if(generation === request) applySnapshot(payload, filter);
    }).catch(function(err){
      if(generation !== request) return;
      state.loading = false;
      state.error = (err && err.message) ? String(err.message) : 'Failed to refresh observatory.';
      render();
    });
  }

  function selectFilter(filter){
    if(state.filter === filter) return;
    generation++;
    state.loading = false;
    state.filter = filter;
    if(state.snapshot && state.snapshot.filter !== 'all' && state.snapshot.filter !== filter){
      refreshObservatory();
    } else render();
  }

  var refreshBtn = W.el('button', {
    className: 'ws-btn ws-btn-primary',
    text: 'Refresh Telemetry',
    onClick: refreshObservatory
  });
  actionsEl.appendChild(refreshBtn);

  function filterAndSortProviders(rows){
    var q = state.search.trim().toLowerCase();
    var out = rows.filter(function(p){
      if(state.filter === 'oauth' && p.authMode !== 'oauth') return false;
      if(state.filter === 'zdr' && !p.zdr) return false;
      if(!q) return true;
      return (String(p.name || '') + ' ' + String(p.provider || '')).toLowerCase().indexOf(q) !== -1;
    });

    out.sort(function(a, b){
      if(state.sort === 'success'){
        var as = typeof a.successRatePct === 'number' ? a.successRatePct : -1;
        var bs = typeof b.successRatePct === 'number' ? b.successRatePct : -1;
        if(bs !== as) return bs - as;
        return (b.activeModelsCount || 0) - (a.activeModelsCount || 0);
      }
      if(state.sort === 'rate_limit_429'){
        var ar = typeof a.rateLimit429Pct === 'number' ? a.rateLimit429Pct : 101;
        var br = typeof b.rateLimit429Pct === 'number' ? b.rateLimit429Pct : 101;
        if(ar !== br) return ar - br;
        return (b.activeModelsCount || 0) - (a.activeModelsCount || 0);
      }
      var ams = typeof a.p50TtftMs === 'number' && a.p50TtftMs > 0 ? a.p50TtftMs : 999999;
      var bms = typeof b.p50TtftMs === 'number' && b.p50TtftMs > 0 ? b.p50TtftMs : 999999;
      if(ams !== bms) return ams - bms;
      var atok = typeof a.p50TokPerSec === 'number' ? a.p50TokPerSec : -1;
      var btok = typeof b.p50TokPerSec === 'number' ? b.p50TokPerSec : -1;
      if(btok !== atok) return btok - atok;
      return (b.activeModelsCount || 0) - (a.activeModelsCount || 0);
    });
    return out;
  }

  function render(){
    refreshBtn.disabled = state.loading;
    refreshBtn.textContent = state.loading ? 'Refreshing...' : 'Refresh Telemetry';

    var snap = state.snapshot;
    var summary = (snap && snap.summary) || {};
    var swaps = (snap && snap.silent_swap_alerts) || { total_24h: 0, incidents: [] };
    var swapCount = swaps.total_24h;
    var measured = snap && snap.data_source !== 'catalog-baseline' && summary.total_observed_calls_24h > 0;

    if(snap){
      var badge = swapCount > 0 ? 'ws-badge-crimson' : (!measured || state.error ? 'ws-badge-amber' : 'ws-badge-emerald');
      sourceBadgeEl.className = 'ws-badge ' + badge;
      sourceBadgeEl.textContent = (state.error ? 'Previous · ' : '') + (swapCount > 0
        ? (swapCount + ' Swap Alert' + (swapCount === 1 ? '' : 's'))
        : (measured ? snap.data_source : 'Catalog only'));
      sourceBadgeEl.title = 'Snapshot from ' + snap.generated_at;
    } else {
      sourceBadgeEl.className = 'ws-badge';
      sourceBadgeEl.textContent = cfg.providerCount + ' Providers';
    }

    var filterRow = W.el('div', { className: 'ws-row', attrs: { role: 'group', 'aria-label': 'Provider filter' } }, [
      { id: 'all', label: 'All' },
      { id: 'oauth', label: '1-Click OAuth' },
      { id: 'zdr', label: 'ZDR' }
    ].map(function(f){
      return W.el('button', {
        className: 'ws-pill' + (state.filter === f.id ? ' active' : ''),
        text: f.label,
        attrs: { 'aria-pressed': String(state.filter === f.id) },
        onClick: function(){ selectFilter(f.id); }
      });
    }));

    var sortRow = W.el('div', { className: 'ws-row', attrs: { role: 'group', 'aria-label': 'Provider sort' } }, [
      W.el('span', { className: 'ws-kv-key', text: 'Sort:' })
    ].concat([
      { id: 'speed', label: 'Speed' },
      { id: 'success', label: 'Success' },
      { id: 'rate_limit_429', label: '429 Rate' }
    ].map(function(s){
      return W.el('button', {
        className: 'ws-pill' + (state.sort === s.id ? ' mod-active' : ''),
        text: s.label,
        attrs: { 'aria-pressed': String(state.sort === s.id) },
        onClick: function(){ state.sort = s.id; render(); }
      });
    })));

    var searchInput = W.el('input', {
      className: 'ws-input',
      type: 'search',
      placeholder: 'Filter providers by name or ID...',
      value: state.search,
      attrs: { 'aria-label': 'Filter providers' },
      onInput: function(ev){ state.search = ev.target.value; renderTableOnly(); }
    });

    var children = [];
    if(state.error){
      children.push(W.el('div', { className: 'ws-alert-banner', attrs: { role: 'alert' } }, [
        W.el('div', { className: 'ws-alert-title', text: 'Telemetry Refresh Failed' }),
        W.el('div', { text: state.error })
      ]));
    }

    if(swapCount > 0){
      var alertLines = [
        W.el('div', { className: 'ws-alert-title', text: 'NETWORK SILENT SWAP ALERTS (' + swapCount + ' in 24h)' })
      ];
      var incidents = Array.isArray(swaps.incidents) ? swaps.incidents.slice(0, 4) : [];
      for(var idx = 0; idx < incidents.length; idx++){
        var inc = incidents[idx];
        alertLines.push(W.el('div', {
          className: 'ws-mono',
          text: (inc.provider || 'unknown') + ' · ' + (inc.modelId || 'unknown') + ' — ' + (inc.detail || inc.type)
        }));
      }
      children.push(W.el('div', { className: 'ws-alert-banner', attrs: { role: 'alert' } }, alertLines));
    }

    if(snap){
      var kpis = W.el('div', { className: 'ws-grid-4' }, [
        W.el('div', { className: 'ws-kpi' }, [
          W.el('div', { className: 'ws-kpi-label', text: 'Network providers' }),
          W.el('div', { className: 'ws-kpi-val ws-num', text: String(summary.total_providers) })
        ]),
        W.el('div', { className: 'ws-kpi' }, [
          W.el('div', { className: 'ws-kpi-label', text: 'ZDR / OAuth' }),
          W.el('div', { className: 'ws-kpi-val ws-num', text: String(summary.zdr_providers || 0) + ' / ' + String(summary.oauth_providers || 0) })
        ]),
        W.el('div', { className: 'ws-kpi' }, [
          W.el('div', { className: 'ws-kpi-label', text: 'Median p50 TTFT' }),
          W.el('div', { className: 'ws-kpi-val ws-num', text: typeof summary.median_ttft_ms === 'number' ? Math.round(summary.median_ttft_ms) + 'ms' : '—' })
        ]),
        W.el('div', { className: 'ws-kpi' }, [
          W.el('div', { className: 'ws-kpi-label', text: '24h Swap reports' }),
          W.el('div', { className: 'ws-kpi-val ws-num', text: swapCount > 0 ? String(swapCount) : (measured ? 'None reported' : 'Unmeasured') })
        ])
      ]);
      children.push(kpis);
    }

    children.push(W.el('div', { className: 'ws-toolbar' }, [
      W.el('div', { className: 'ws-row-between' }, [filterRow, sortRow]),
      searchInput
    ]));

    var tableHost = W.el('div', { attrs: { id: 'ws-obs-table-host' } });
    children.push(tableHost);

    bodyEl.replaceChildren.apply(bodyEl, children);
    populateTable(tableHost);
    bridge.notifySize();
  }

  function renderTableOnly(){
    var tableHost = document.getElementById('ws-obs-table-host');
    if(tableHost) populateTable(tableHost);
    bridge.notifySize();
  }

  function populateTable(host){
    var snap = state.snapshot;
    if(!snap || !Array.isArray(snap.providers)){
      host.replaceChildren(W.el('div', {
        className: 'ws-empty',
        text: 'Waiting for live observatory snapshot from host — or click Refresh Telemetry.'
      }));
      return;
    }

    if(snap.filter !== 'all' && snap.filter !== state.filter){
      host.replaceChildren(W.el('div', {
        className: 'ws-empty',
        text: state.loading ? 'Loading providers...' : 'Refresh telemetry to load the selected providers.'
      }));
      return;
    }
    var rows = filterAndSortProviders(snap.providers);
    if(rows.length === 0){
      host.replaceChildren(W.el('div', { className: 'ws-empty', text: 'No providers match the active filter.' }));
      return;
    }

    var thead = W.el('thead', null, [
      W.el('tr', null, [
        W.el('th', { text: 'Provider' }),
        W.el('th', { text: 'Models' }),
        W.el('th', { text: 'p50 TTFT' }),
        W.el('th', { text: 'Speed' }),
        W.el('th', { text: 'Success' }),
        W.el('th', { text: '429 Rate' })
      ])
    ]);

    var tbody = W.el('tbody', null, rows.map(function(p){
      var modeBadge = p.authMode === 'oauth'
        ? W.el('span', { className: 'ws-badge ws-badge-sky', text: '1-Click OAuth' })
        : (p.authMode === 'zero-signup'
            ? W.el('span', { className: 'ws-badge ws-badge-emerald', text: 'Zero-Signup' })
            : W.el('span', { className: 'ws-badge', text: 'BYOK' }));
      var nameCellChildren = [
        W.el('strong', { text: p.name || p.provider }),
        modeBadge
      ];
      if(p.zdr){
        nameCellChildren.push(W.el('span', { className: 'ws-badge ws-badge-emerald', text: 'ZDR' }));
      }
      if(typeof p.silentSwapCount24h === 'number' && p.silentSwapCount24h > 0){
        nameCellChildren.push(W.el('span', { className: 'ws-badge ws-badge-crimson', text: p.silentSwapCount24h + ' Swap' }));
      }

      return W.el('tr', null, [
        W.el('td', null, [W.el('div', { className: 'ws-row' }, nameCellChildren)]),
        W.el('td', { className: 'ws-num', text: String(p.activeModelsCount || 0) }),
        W.el('td', { className: 'ws-mono', text: typeof p.p50TtftMs === 'number' ? (Math.round(p.p50TtftMs) + 'ms') : '—' }),
        W.el('td', { className: 'ws-mono', text: typeof p.p50TokPerSec === 'number' ? (Math.round(p.p50TokPerSec) + ' t/s') : '—' }),
        W.el('td', { className: 'ws-mono', text: typeof p.successRatePct === 'number' ? (p.successRatePct.toFixed(1) + '%') : '—' }),
        W.el('td', { className: 'ws-mono', text: typeof p.rateLimit429Pct === 'number' ? (p.rateLimit429Pct.toFixed(1) + '%') : '—' })
      ]);
    }));

    host.replaceChildren(W.el('div', { className: 'ws-table-wrap' }, [
      W.el('table', { className: 'ws-table' }, [thead, tbody])
    ]));
  }

  var bridge = W.bridge(
    { name: 'wireseal-live-observatory', version: cfg.version },
    {
      onToolInput: function(params){
        if(params && params.arguments){
          generation++;
          state.loading = false;
          state.error = null;
          state.snapshot = null;
          awaitingHost = true;
          state.filter = params.arguments.filter || 'all';
          state.sort = params.arguments.sort || 'speed';
          render();
        }
      },
      onToolResult: function(payload){
        if(!awaitingHost) return;
        awaitingHost = false;
        applySnapshot(payload);
      }
    }
  );

  render();
})();
`;

  return wrapAppHtml({
    title: 'Wireseal Live Provider Observatory',
    headerTitle: 'Live Observatory',
    headerSubtitle: `24h telemetry across ${PROVIDER_LIST.length} zero-card AI providers · TTFT, tok/s, 429s & silent-swap integrity`,
    headerBadgeId: 'ws-obs-source',
    headerBadgeText: `${PROVIDER_LIST.length} Providers`,
    config: {
      version: GATEWAY_VERSION,
      toolName: toolNames.liveObservatory,
      gatewayOrigin,
      webOrigin,
      providerCount: PROVIDER_LIST.length,
    },
    scriptBody,
  });
}

export function isMcpAppResourceUri(uri: string): uri is McpAppUri {
  return (
    uri === MCP_APP_URIS.MODEL_PICKER ||
    uri === MCP_APP_URIS.RECEIPT_VERIFIER ||
    uri === MCP_APP_URIS.LIVE_OBSERVATORY
  );
}

export function readMcpAppResource(
  uri: string,
  options: RenderMcpAppOptions = {},
): {
  readonly uri: McpAppUri;
  readonly mimeType: typeof MCP_APP_MIME_TYPE;
  readonly text: string;
  readonly _meta: typeof MCP_APP_RESOURCE_META;
} | null {
  if (uri === MCP_APP_URIS.MODEL_PICKER) {
    return {
      uri,
      mimeType: MCP_APP_MIME_TYPE,
      text: renderModelPickerAppHtml(options),
      _meta: MCP_APP_RESOURCE_META,
    };
  }
  if (uri === MCP_APP_URIS.RECEIPT_VERIFIER) {
    return {
      uri,
      mimeType: MCP_APP_MIME_TYPE,
      text: renderReceiptVerifierAppHtml(options),
      _meta: MCP_APP_RESOURCE_META,
    };
  }
  if (uri === MCP_APP_URIS.LIVE_OBSERVATORY) {
    return {
      uri,
      mimeType: MCP_APP_MIME_TYPE,
      text: renderLiveObservatoryAppHtml(options),
      _meta: MCP_APP_RESOURCE_META,
    };
  }
  return null;
}
