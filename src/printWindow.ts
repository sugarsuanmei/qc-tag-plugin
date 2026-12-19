import type { Printer, PrinterConnection, ReportStatus } from './printer';

const handshake = 'qc-label-printer-ready-v2';
const resumeKey = 'qc-label-pair:' + location.pathname;

// Only reconnect this exact plugin in the original tab. No print data or
// HiPrint token is written to storage or sent via a public broadcast.
function isSamePlugin(peer: Window | null): peer is Window {
  try {
    return !!peer && !peer.closed && peer.location.origin === location.origin
      && peer.location.pathname === location.pathname;
  } catch {
    return false;
  }
}

function ticket(): string {
  try { return sessionStorage.getItem(resumeKey) || ''; } catch { return ''; }
}

function saveTicket(value: string) {
  try {
    if (value) sessionStorage.setItem(resumeKey, value);
    else sessionStorage.removeItem(resumeKey);
  } catch { /* Storage disabled: limit pairing to this panel. */ }
}

// The side panel can be removed and recreated by Feishu. Keep the reference
// to its original container, and only offer a private port to this plugin.
export function listenForPanel(onPair: (port: MessagePort, token: string, resume: boolean, temporary: boolean) => void,
  onDetach: () => void): (() => void) | undefined {
  const initial = window.opener as Window | null;
  if (!isSamePlugin(initial) || initial === initial.top) return;
  const host = initial.parent;
  const tab = initial.top;
  let panel: Window | null = initial;
  let session = '';
  let linked = false;
  let port: MessagePort | undefined;

  function release() {
    linked = false;
    port?.close();
    port = undefined;
    onDetach();
  }

  function offer() {
    if (tab?.closed) { window.close(); return; }
    if (!isSamePlugin(panel)) {
      if (linked) release();
      panel = null;
      if (!session || host.closed) return;
      for (let i = 0; i < host.length; i++) {
        const child = host.frames[i];
        if (isSamePlugin(child) && child.top === tab) {
          panel = child;
          break;
        }
      }
    }
    if (linked || !panel) return;
    const peer = panel;
    port?.close();
    const { port1, port2 } = new MessageChannel();
    port = port1;
    port1.onmessage = ({ data }) => {
      if (port !== port1 || !isSamePlugin(peer) || data?.type !== 'pair' || !data.session
        || (session && session !== data.session)) return;
      const resume = !!session;
      session = data.session;
      linked = true;
      port1.addEventListener('message', event => {
        if (event.data?.type === 'detach' && port === port1) release();
      });
      onPair(port1, resume ? '' : data.token, resume, !resume && data.temporary === true);
    };
    peer.postMessage({ type: handshake, session }, location.origin, [port2]);
  }

  offer();
  const timer = window.setInterval(offer, 900);
  return () => {
    window.clearInterval(timer);
    port?.postMessage({ type: 'closed' });
    release();
  };
}

export function resumePrintWindow(onPrinters: (list: Printer[]) => void, onStatus: ReportStatus,
  onMiss: () => void): PrinterConnection | undefined {
  const session = ticket();
  if (session) return link(null, session, '', onPrinters, onStatus, onMiss);
}

export function openPrintWindow(token: string, onPrinters: (list: Printer[]) => void,
  onStatus: ReportStatus, temporary = false): PrinterConnection | undefined {
  const url = new URL(location.pathname, location.origin);
  url.hash = 'connect-printer';
  const page = window.open(url, '_blank', 'popup,width=450,height=420');
  if (!page) {
    onStatus('无法打开连接页。请允许此页面打开窗口后重试。', 'offline');
    return;
  }
  return link(page, crypto.randomUUID(), token, onPrinters, onStatus, undefined, temporary);
}

// Open inside the print or refresh click. A list-only request never sends a job.
export async function connectTemporarily(token: string, onList: (list: Printer[]) => void, printer?: string): Promise<PrinterConnection> {
  let client: PrinterConnection | undefined;
  try {
    return await new Promise<PrinterConnection>((resolve, reject) => {
      let devices: Printer[] = [];
      const timer = window.setTimeout(() => {
        reject(new Error('连接超时，未发送打印任务。请检查 HiPrint 和本机访问权限。'));
      }, 65000);
      client = openPrintWindow(token, list => { devices = list; }, (message, phase) => {
        if (phase === 'connecting') return;
        clearTimeout(timer);
        if (phase !== 'online' || !client?.connected) return reject(new Error(message));
        onList(devices);
        if (printer && !devices.some(device => device.name === printer)) {
          reject(new Error(`未找到「${printer}」，本次未打印。列表已刷新，请重新选择。`));
        } else resolve(client);
      }, true);
    });
  } catch (error) {
    client?.disconnect();
    throw error;
  }
}

function link(page: Window | null, session: string, token: string,
  onPrinters: (list: Printer[]) => void, onStatus: ReportStatus, onMiss?: () => void,
  temporary = false): PrinterConnection {
  let popup = page;
  let port: MessagePort | undefined;
  let connected = false;
  let stopped = false;
  let pending: { id: string; finish: (error?: string) => void; failure: string } | undefined;
  const unknown = '打印结果未确认，请先检查打印队列和出纸情况，避免重复打印。';

  function onReady(event: MessageEvent) {
    if (event.origin !== location.origin || event.data?.type !== handshake || !event.ports[0]) return;
    const peer = event.source as Window | null;
    if (page ? peer !== page || event.data.session : event.data.session !== session) return;
    if (!isSamePlugin(peer) || peer.location.hash !== '#connect-printer' || peer !== peer.top) return;
    popup = peer;
    clearTimeout(handshakeTimer);
    window.removeEventListener('message', onReady);
    port = event.ports[0];
    port.onmessage = ({ data }) => {
      if (stopped) return;
      if (data.type === 'status') {
        connected = data.connected;
        if (connected && !temporary) saveTicket(session);
        onPrinters(data.printers);
        onStatus(data.message, data.phase);
      } else if (data.type === 'receipt' && pending && pending.id === data.id) {
        pending.finish(data.error);
      } else if (data.type === 'closed') {
        stop('打印连接页已关闭，请重新连接。');
      }
    };
    port.postMessage({ type: 'pair', session, token, temporary });
    if (page && !temporary) onStatus('请在打印连接页确认连接，连接后可最小化。', 'connecting');
  }

  function stop(message?: string, preserve = false) {
    if (stopped) return;
    stopped = true;
    window.removeEventListener('message', onReady);
    window.removeEventListener('pagehide', detach);
    clearTimeout(handshakeTimer);
    clearInterval(closeCheck);
    pending?.finish(pending.failure);
    connected = false;
    if (preserve) port?.postMessage({ type: 'detach' });
    else if (ticket() === session) saveTicket('');
    port?.close();
    port = undefined;
    if (message) {
      onPrinters([]);
      onStatus(message, 'offline');
    }
  }
  function disconnect() {
    stop();
    if (isSamePlugin(popup) && popup.location.hash === '#connect-printer') popup.close();
  }
  function detach() {
    if (ticket() === session) stop(undefined, true);
    else disconnect();
  }

  window.addEventListener('message', onReady);
  window.addEventListener('pagehide', detach);
  const handshakeTimer = window.setTimeout(() => {
    if (onMiss) { stop(); onMiss(); }
    else stop('未能与连接页配对。请在同一个浏览器里重新打开插件。');
  }, onMiss ? 3000 : 15000);
  const closeCheck = window.setInterval(() => {
    if (popup && (popup.closed || (port && !isSamePlugin(popup)))) stop('打印连接页已关闭，请重新连接。');
  }, 800);

  async function request(type: 'refresh' | 'print', payload = {}) {
    if (!connected || !isSamePlugin(popup) || !port) throw new Error('请重新打开打印连接页。');
    if (pending) throw new Error('正在处理上一个请求，请稍后重试。');
    const id = crypto.randomUUID();
    const channel = port;
    const failure = type === 'print' ? unknown : '刷新打印机列表失败，请检查连接。';
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => finish(failure), type === 'print' ? 55000 : 10000);
      function finish(error?: string) {
        clearTimeout(timeout);
        pending = undefined;
        if (error) reject(new Error(error));
        else resolve();
      }
      pending = { id, finish, failure };
      try { channel.postMessage({ type, id, ...payload }); }
      catch { finish('发送到连接页失败，请重试。'); }
    });
  }

  return {
    get connected() { return connected && isSamePlugin(popup); },
    disconnect,
    detach,
    refresh: () => request('refresh'),
    print: (printer, images, size) => request('print', { printer, images, size: { width: size.width, height: size.height } }),
  };
}
