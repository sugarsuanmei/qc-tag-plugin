import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { Size } from './layout';
import { printHtml } from './layout';

export type Printer = { name: string; displayName?: string };
type Receipt = { templateId?: string; msg?: string };

// HiPrint uses the exact system queue name for routing. Display names can repeat.
export function printerList(value: unknown): Printer[] {
  if (!Array.isArray(value)) return [];
  const byName = new Map<string, Printer>();
  for (const item of value) {
    const name = item?.name;
    if (typeof name !== 'string' || !name.trim() || byName.has(name)) continue;
    const displayName = typeof item.displayName === 'string' ? item.displayName.trim() : '';
    byName.set(name, displayName && displayName !== name ? { name, displayName } : { name });
  }
  return [...byName.values()];
}

export type Phase = 'connecting' | 'online' | 'offline';
export type ReportStatus = (message: string, phase: Phase) => void;

export type PrinterConnection = {
  readonly connected: boolean;
  disconnect(): void;
  detach?(): void;
  refresh(): Promise<void>;
  print(printer: string, images: string[], size: Size): Promise<void>;
};

// 只重建连接。新连接不能继承旧任务的发送队列或回执。
const retryDelays = [1000, 3000, 6000];
export function connectPrinter(token: string, onPrinters: (list: Printer[]) => void,
  onStatus: ReportStatus, timeout = 5000): PrinterConnection {
  let socket: Socket | undefined;
  let timer = 0;
  let retries = 0;
  let ready = false;
  let hadConnection = false;
  let devices: Printer[] = [];
  let pendingRefresh: ((error?: Error) => void) | undefined;

  function stop() {
    window.clearTimeout(timer);
    const old = socket;
    socket = undefined;
    ready = false;
    devices = [];
    pendingRefresh?.(new Error('连接已断开，未能刷新打印机列表。'));
    old?.disconnect();
    old?.removeAllListeners();
  }

  function attempt() {
    const current = io('http://127.0.0.1:17521', {
      transports: ['websocket'], auth: { token }, timeout: retries ? 5000 : timeout,
      forceNew: true, reconnection: false, autoConnect: false,
    });
    socket = current;
    function failed(message: string, canRetry = true) {
      if (current !== socket) return;
      stop();
      onPrinters([]);
      if (hadConnection && canRetry && retries < retryDelays.length) {
        timer = window.setTimeout(attempt, retryDelays[retries++]);
        onStatus(`连接中断，正在重连（${retries}/${retryDelays.length}）…`, 'connecting');
      } else {
        onStatus(message, 'offline');
      }
    }

    current.on('connect', () => {
      if (current !== socket) return;
      timer = window.setTimeout(() => failed('未收到打印机列表，请检查 HiPrint。'), 6500);
    });
    current.on('printerList', (value: Printer[]) => {
      if (current !== socket) return;
      window.clearTimeout(timer);
      if (!Array.isArray(value)) return failed('无法读取 HiPrint 返回的打印机列表。', false);
      devices = printerList(value);
      ready = true;
      hadConnection = true;
      retries = 0;
      onPrinters(devices);
      onStatus(devices.length ? '已连接，请选择打印机。' : '已连接，HiPrint 没有返回可用的打印机。', 'online');
      pendingRefresh?.();
    });
    current.on('connect_error', error => {
      const auth = /auth|token|认证|口令/i.test(error.message);
      failed(auth ? '请核对并重新输入 HiPrint 连接口令。'
        : '未能连接 HiPrint，请检查本机服务和访问权限。', !auth);
    });
    current.on('disconnect', () => failed('重连未成功，请检查 HiPrint 后手动连接。'));
    current.connect();
  }

  function refresh(): Promise<void> {
    const current = socket;
    if (!ready || !current?.connected) return Promise.reject(new Error('HiPrint 已断开，请重新连接。'));
    if (pendingRefresh) return Promise.reject(new Error('正在刷新打印机列表。'));
    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => finish(new Error('刷新打印机列表超时，请检查 HiPrint。')), 6500);
      function finish(error?: Error) {
        window.clearTimeout(timeout);
        pendingRefresh = undefined;
        if (error) reject(error);
        else resolve();
      }
      pendingRefresh = finish;
      current.emit('refreshPrinterList');
    });
  }

  attempt();
  return {
    get connected() { return ready && !!socket?.connected; },
    disconnect: stop,
    refresh,
    async print(printer, images, size) {
      const current = socket;
      await refresh();
      if (!current || current !== socket || !ready) throw new Error('本地打印客户端已断开，请重新连接。');
      if (!devices.some(item => item.name === printer)) {
        throw new Error(`未找到「${printer}」，本次未打印。请在列表中重新选择。`);
      }
      return submitBatch(current, printer, images, size);
    },
  };
}

async function submitBatch(socket: Socket, printer: string, images: string[], size: Size) {
  if (!socket.connected) throw new Error('本地打印客户端已断开，请重新连接。');
  if (!printer) throw new Error('请选择标签打印机。');
  const templateId = `qc-tags-${crypto.randomUUID()}`;
  const html = printHtml(images, size);

  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(unconfirmed, 45000);
    function finish(error?: Error) {
      window.clearTimeout(timeout);
      socket.off('success', success);
      socket.off('error', failure);
      socket.off('disconnect', unconfirmed);
      if (error) reject(error);
      else resolve();
    }
    function success(result: Receipt) {
      if (result?.templateId === templateId) finish();
    }
    function failure(result: Receipt) {
      if (result?.templateId === templateId) finish(new Error(`打印未提交：${result.msg || '打印客户端报错'}`));
    }
    function unconfirmed() {
      finish(new Error('提交结果未确认。请先核对出纸和 Windows 打印队列，再决定是否补打。'));
    }
    socket.on('success', success);
    socket.on('error', failure);
    socket.on('disconnect', unconfirmed);
    socket.emit('news', {
      templateId,
      printer,
      html,
      pageNum: images.length,
      pageSize: { width: Math.round(size.width * 1000), height: Math.round(size.height * 1000) },
      margins: { marginType: 'none' },
      scaleFactor: 100,
      pagesPerSheet: 1,
      copies: 1,
      silent: true,
      rePrintAble: 0,
      color: false,
    });
  });
}
