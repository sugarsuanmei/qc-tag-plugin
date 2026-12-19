import { computed, onUnmounted, ref, shallowRef } from 'vue';
import type { Ref } from 'vue';
import { connectPrinter, printerList } from './printer';
import type { Phase, Printer, PrinterConnection, ReportStatus } from './printer';
import { connectTemporarily, openPrintWindow, resumePrintWindow } from './printWindow';
import type { Source } from './templates';

const keyPrefix = 'qc-label-printer-v1:';
function read(key: string) {
  try { return localStorage.getItem(keyPrefix + key) || ''; } catch { return ''; }
}
function remember(key: string, value: string) {
  try { localStorage.setItem(keyPrefix + key, value); } catch { /* Memory only. */ }
}

function cachedList(): Printer[] | null {
  try {
    const saved: unknown = JSON.parse(read('devices'));
    return Array.isArray(saved) ? printerList(saved) : null;
  } catch { return null; }
}

export function usePrinter(source: Ref<Source | null>, running: Ref<string>) {
  const connection = shallowRef<PrinterConnection>();
  const hosted = window.top !== window && location.protocol === 'https:';
  const token = ref('');
  const devices = shallowRef<Printer[] | null>(cachedList());
  const refreshingPrinters = ref(false);
  const refreshNotice = ref('');
  const phase = ref<Phase>('offline');
  const autoEnabled = ref(read('auto') === 'yes');
  const viaPage = ref(false);
  const statusText = ref('首次使用请手动连接，以后会自动尝试恢复。');
  const preferred = ref(new Map<Source, string>());
  const lastName = computed(() => source.value ? preferred.value.get(source.value) ?? read(source.value) : '');
  const offlineList = computed(() => hosted && autoEnabled.value && phase.value === 'offline');
  const printers = computed<Printer[]>(() => {
    if (phase.value === 'online') return devices.value ?? [];
    if (!offlineList.value) return [];
    // Older installations remembered just one name. Validate it on first use.
    return devices.value ?? (lastName.value ? [{ name: lastName.value }] : []);
  });
  const printerName = computed({
    get() {
      const name = lastName.value;
      return name && printers.value.some(item => item.name === name) ? name : '';
    },
    set(name: string) {
      if (source.value && printers.value.some(item => item.name === name)) {
        preferred.value.set(source.value, name);
        remember(source.value, name);
      }
    },
  });
  const quickPrinter = computed(() => offlineList.value ? printerName.value : '');
  const printerMessage = computed(() => {
    if (refreshingPrinters.value) return '正在向 HiPrint 获取打印机列表…';
    if (offlineList.value) {
      if (running.value === 'print') return '正在连接并核对所选打印机…';
      if (!printers.value.length) return '暂时没有可选的打印机。请启动 HiPrint 后刷新列表。';
      if (lastName.value && !printerName.value) return '上次选择的设备不在列表里，请重新选择。';
      return '当前显示上次读取的列表，可直接换选。打印时会临时连接并核对设备。';
    }
    if (phase.value !== 'online' || !printers.value.length) return statusText.value;
    if (!printerName.value) return lastName.value
      ? '上次使用的打印机不在列表中，请重新选择。' : '已连接，请选择标签打印机。';
    return viaPage.value ? '已连接并记住打印机。空闲时可关闭连接页。' : '已连接本机 HiPrint。';
  });

  let disposed = false;
  let generation = 0;

  function storeList(list: Printer[]) {
    if (disposed) return;
    // Share device names across tables on this browser. Never store driver options, tokens or jobs.
    devices.value = printerList(list);
    remember('devices', JSON.stringify(devices.value));
  }
  async function refreshPrinters() {
    if (refreshingPrinters.value || running.value || disposed) return;
    refreshingPrinters.value = true;
    refreshNotice.value = '';
    const request = generation;
    try {
      if (connection.value?.connected) await connection.value.refresh();
      else if (offlineList.value) {
        const temporary = await connectTemporarily(token.value, list => {
          if (generation === request) storeList(list);
        });
        temporary.disconnect();
      } else throw new Error('请先连接 HiPrint。');
      if (generation === request) refreshNotice.value = `列表已刷新，共 ${printers.value.length} 台。`;
    } catch (error) {
      if (generation === request) refreshNotice.value = error instanceof Error ? error.message : '刷新失败，请检查 HiPrint。';
    } finally {
      refreshingPrinters.value = false;
    }
  }

  function connect(mode: 'direct' | 'popup' | 'auto' = 'direct') {
    if (disposed || (mode !== 'auto' && (running.value || refreshingPrinters.value))) return;
    const request = ++generation;
    connection.value?.disconnect();
    refreshNotice.value = '';
    phase.value = 'connecting';
    statusText.value = mode === 'auto' ? '正在恢复打印连接…' : '正在连接…';
    let latest: Printer[] = [];
    const update = (list: Printer[]) => { latest = list; };
    const report: ReportStatus = (message, state) => {
      if (request !== generation) return;
      const closed = viaPage.value && phase.value === 'online' && state === 'offline';
      phase.value = state;
      statusText.value = message;
      if (state === 'online') {
        storeList(latest);
        autoEnabled.value = true;
        remember('auto', 'yes');
      }
      if (closed && !running.value && lastName.value) {
        phase.value = 'connecting';
        statusText.value = '正在尝试直接连接 HiPrint…';
        direct();
      }
    };
    function direct() {
      if (request !== generation) return;
      viaPage.value = false;
      connection.value = connectPrinter(token.value, update, report);
    }
    if (mode === 'popup') {
      viaPage.value = true;
      connection.value = openPrintWindow(token.value, update, report);
    } else if (mode === 'auto' && hosted) {
      viaPage.value = true;
      connection.value = resumePrintWindow(update, report, direct);
      if (!connection.value) direct();
    } else direct();
  }

  function disconnectPrinter() {
    generation++;
    connection.value?.disconnect();
    connection.value = undefined;
    remember('auto', 'no');
    autoEnabled.value = false;
    token.value = '';
    refreshNotice.value = '';
    phase.value = 'offline';
    statusText.value = '已断开，手动连接成功后会恢复自动连接。';
  }

  function release() {
    generation++;
    const client = connection.value;
    if (client?.detach) client.detach();
    else client?.disconnect();
    connection.value = undefined;
    refreshNotice.value = '';
    phase.value = 'offline';
  }

  function onRestore(event: PageTransitionEvent) {
    if (event.persisted && !connection.value && read('auto') === 'yes') connect('auto');
  }

  function startPrinter() {
    window.addEventListener('pagehide', release);
    window.addEventListener('pageshow', onRestore);
    if (hosted) {
      if (read('auto') === 'yes') connect('auto');
      return;
    }
    if (read('auto') === 'no') return;
    const request = generation;
    void fetch('./local-print-config').then(async response => {
      if (!response.ok) return;
      const config = await response.json() as { token?: string };
      if (request === generation && config.token) token.value = config.token;
    }).catch(() => { /* Manual pairing remains available. */ }).finally(() => {
      if (request === generation && (token.value || read('auto') === 'yes')) connect('auto');
    });
  }

  onUnmounted(() => {
    disposed = true;
    window.removeEventListener('pagehide', release);
    window.removeEventListener('pageshow', onRestore);
    release();
  });

  return { connection, hosted, token, printerName, printers, phase, printerMessage, offlineList, quickPrinter,
    refreshPrinters, refreshingPrinters, refreshNotice, storeList,
    connect, startPrinter, disconnectPrinter };
}
