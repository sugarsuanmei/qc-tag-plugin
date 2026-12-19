import type { Printer, PrinterConnection } from './printer';

const handshake = 'qc-label-printer-ready-v1';

// The connection page must belong to this exact published plugin build.
// Different plugins may be served from different paths on the same host.
function isSamePlugin(peer: Window | null): peer is Window {
  try {
    return !!peer && !peer.closed && peer.location.origin === location.origin
      && peer.location.pathname === location.pathname;
  } catch {
    return false;
  }
}

export function pairWithPanel(): MessagePort | null {
  const panel = window.opener;
  if (!isSamePlugin(panel) || panel === panel.top) return null;
  const channel = new MessageChannel();
  panel.postMessage(handshake, location.origin, [channel.port2]);
  return channel.port1;
}

export function openPrintWindow(token: string, onPrinters: (list: Printer[]) => void,
  onStatus: (message: string) => void): PrinterConnection | undefined {
  const url = new URL(location.pathname, location.origin);
  url.hash = 'connect-printer';
  const page = window.open(url, '_blank', 'popup,width=450,height=420');
  if (!page) {
    onStatus('无法打开连接页。请用 Edge 或 Chrome 打开多维表格，并允许此页面打开窗口。');
    return;
  }
  const popup = page;
  let port: MessagePort | undefined;
  let connected = false;
  let pending: { id: string; finish: (error?: string) => void } | undefined;
  const unknown = '打印结果未确认，请先检查打印队列和出纸情况，避免重复打印。';

  function onReady(event: MessageEvent) {
    if (event.source !== popup || event.origin !== location.origin || event.data !== handshake
      || !event.ports[0] || !isSamePlugin(popup)) return;
    clearTimeout(handshakeTimer);
    window.removeEventListener('message', onReady);
    port = event.ports[0];
    port.onmessage = ({ data }) => {
      if (data.type === 'status') {
        connected = data.connected;
        onPrinters(data.printers);
        onStatus(data.message);
      } else if (data.type === 'receipt' && pending && pending.id === data.id) {
        pending.finish(data.error);
      } else if (data.type === 'closed') {
        stop('打印连接页已关闭，请重新连接。');
      }
    };
    port.postMessage({ type: 'pair', token });
    onStatus('请在打印连接页确认连接，连接后可最小化。');
  }

  function stop(message?: string) {
    window.removeEventListener('message', onReady);
    window.removeEventListener('pagehide', disconnect);
    clearTimeout(handshakeTimer);
    clearInterval(closeCheck);
    pending?.finish(unknown);
    connected = false;
    port?.close();
    port = undefined;
    if (message) {
      onPrinters([]);
      onStatus(message);
    }
  }

  function disconnect() {
    stop();
    if (isSamePlugin(popup)) popup.close();
  }

  window.addEventListener('message', onReady);
  window.addEventListener('pagehide', disconnect);
  const handshakeTimer = window.setTimeout(() => {
    stop('未能与连接页配对。请在同一个浏览器里重新打开插件。');
  }, 15000);
  const closeCheck = window.setInterval(() => {
    if (popup.closed || (port && !isSamePlugin(popup))) stop('打印连接页已关闭，请重新连接。');
  }, 800);
  return {
    get connected() { return connected && isSamePlugin(popup); },
    disconnect,
    async print(printer, images, size) {
      if (!this.connected || !port) throw new Error('请重新打开打印连接页。');
      if (pending) throw new Error('上一批标签仍在提交。');
      const id = crypto.randomUUID();
      const channel = port;
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => finish(unknown), 50000);
        function finish(error?: string) {
          clearTimeout(timeout);
          pending = undefined;
          if (error) reject(new Error(error));
          else resolve();
        }
        pending = { id, finish };
        try {
          channel.postMessage({ type: 'print', id, printer, images, size: { width: size.width, height: size.height } });
        } catch {
          finish('发送到连接页失败，请分批打印。');
        }
      });
    },
  };
}
