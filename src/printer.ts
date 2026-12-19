import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { Size } from './layout';
import { printHtml } from './layout';

export type Printer = { name: string; displayName?: string };
type Receipt = { templateId?: string; msg?: string };

export type PrinterConnection = {
  readonly connected: boolean;
  disconnect(): void;
  print(printer: string, images: string[], size: Size): Promise<void>;
};

export function connectPrinter(token: string, onPrinters: (list: Printer[]) => void,
  onStatus: (message: string) => void, timeout = 5000): PrinterConnection {
  const socket = io('http://127.0.0.1:17521', {
    transports: ['websocket'],
    auth: { token },
    timeout,
    reconnection: false,
    autoConnect: false,
  });

  let timer = 0;
  socket.on('connect', () => {
    timer = window.setTimeout(() => {
      socket.disconnect();
      onStatus('未收到打印机列表。请检查 HiPrint 和 Windows 打印机设置。');
    }, 6500);
  });
  socket.on('printerList', (value: Printer[]) => {
    window.clearTimeout(timer);
    const available = Array.isArray(value)
      ? value.filter(printer => printer?.name && !/pdf|xps|onenote|fax|传真/i.test(`${printer.name} ${printer.displayName || ''}`))
      : [];
    onPrinters(available);
    onStatus(available.length ? '已连接，请选择吊牌打印机。' : '已连接，Windows 尚未识别到实体打印机。');
  });
  socket.on('connect_error', error => {
    window.clearTimeout(timer);
    onPrinters([]);
    onStatus(/auth|token|认证|口令/i.test(error.message)
      ? '连接口令不正确，请核对 HiPrint 的 TOKEN 设置。'
      : '连接失败。请确认 HiPrint 已在 17521 端口启动，并检查本机访问权限。');
  });
  socket.on('disconnect', () => {
    window.clearTimeout(timer);
    onPrinters([]);
    onStatus('本地打印客户端已断开。');
  });
  socket.connect();
  return {
    get connected() { return socket.connected; },
    disconnect() {
      window.clearTimeout(timer);
      socket.removeAllListeners();
      socket.disconnect();
    },
    print(printer, images, size) { return submitBatch(socket, printer, images, size); },
  };
}

async function submitBatch(socket: Socket, printer: string, images: string[], size: Size) {
  if (!socket.connected) throw new Error('本地打印客户端已断开，请重新连接。');
  if (!printer) throw new Error('请选择吊牌打印机。');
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
