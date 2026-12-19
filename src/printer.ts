import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { Size } from './layout';
import { printHtml } from './layout';

export type Printer = { name: string; displayName?: string };
type Receipt = { templateId?: string; msg?: string };

export function connectPrinter(token: string, onPrinters: (list: Printer[]) => void, onStatus: (message: string) => void): Socket {
  const socket = io('http://127.0.0.1:17521', {
    transports: ['websocket'],
    auth: { token },
    timeout: 5000,
    reconnection: false,
    autoConnect: false,
  });

  const timer = window.setTimeout(() => {
    socket.disconnect();
    onStatus('未收到打印机列表。请检查本地打印客户端、端口 17521 和连接口令。');
  }, 6500);
  socket.on('printerList', (value: Printer[]) => {
    window.clearTimeout(timer);
    const available = Array.isArray(value)
      ? value.filter(printer => printer?.name && !/pdf|xps|onenote|fax|传真/i.test(`${printer.name} ${printer.displayName || ''}`))
      : [];
    onPrinters(available);
    onStatus(available.length ? '已连接，请选择吊牌打印机。' : '已连接，Windows 尚未识别到实体打印机。');
  });
  socket.on('connect_error', () => {
    window.clearTimeout(timer);
    onPrinters([]);
    onStatus('本地打印客户端连接失败。请检查客户端是否已打开、端口 17521 及连接口令。');
  });
  socket.on('disconnect', () => {
    window.clearTimeout(timer);
    onPrinters([]);
    onStatus('本地打印客户端已断开。');
  });
  return socket.connect();
}

export async function submitBatch(socket: Socket, printer: string, images: string[], size: Size) {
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
