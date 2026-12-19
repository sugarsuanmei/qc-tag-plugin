<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { connectPrinter } from './printer';
import type { Printer, PrinterConnection } from './printer';
import { pairWithPanel } from './printWindow';
import { validSize } from './layout';

document.title = '标签打印连接';
const port = pairWithPanel();
let client: PrinterConnection | undefined;
let printers: Printer[] = [];
let token = '';
const paired = ref(false);
const busy = ref(false);
const connected = ref(false);
const message = ref(port ? '正在与侧边栏配对…' : '请从浏览器中的飞书打印插件重新打开此页。');

function connect() {
  if (!paired.value || busy.value) return;
  client?.disconnect();
  busy.value = true;
  printers = [];
  message.value = '正在连接 HiPrint，请在浏览器提示时确认是否允许访问本机。';
  client = connectPrinter(token, list => { printers = list; }, status => {
    busy.value = false;
    connected.value = !!client?.connected;
    message.value = connected.value && printers.length
      ? `已连接，找到 ${printers.length} 台可选打印机。可最小化此页，回到飞书选择打印机。`
      : status;
    port?.postMessage({ type: 'status', connected: connected.value,
      printers: printers.map(({ name, displayName }) => ({ name, displayName })),
      message: connected.value && printers.length ? '已连接，请保留打印连接页。' : status });
  }, 45000);
}

if (port) {
  port.onmessage = async ({ data }) => {
    if (data.type === 'pair' && !paired.value) {
      token = data.token;
      paired.value = true;
      message.value = '确认后，本页将连接这台电脑上的 HiPrint，读取打印机列表并接收你在侧边栏提交的标签。';
      return;
    }
    if (data.type !== 'print') return;
    const { id, printer, images, size } = data;
    if (busy.value || !client?.connected || !printers.some(item => item.name === printer)
      || !size || !validSize(size) || !Array.isArray(images) || !images.length || images.length > 100
      || !images.every(image => typeof image === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image))) {
      port.postMessage({ type: 'receipt', id, error: '打印机或标签不可用，请重新连接并核对预览。' });
      return;
    }
    busy.value = true;
    try {
      await client.print(printer, images, size);
      port.postMessage({ type: 'receipt', id });
    } catch (error) {
      port.postMessage({ type: 'receipt', id, error: error instanceof Error ? error.message : '请核对打印队列。' });
    } finally {
      busy.value = false;
    }
  };
}

function closeSession() {
  client?.disconnect();
  port?.postMessage({ type: 'closed' });
  port?.close();
  token = '';
}
window.addEventListener('pagehide', closeSession, { once: true });
onUnmounted(() => {
  window.removeEventListener('pagehide', closeSession);
  closeSession();
});
</script>

<template>
  <main class="panel">
    <h1>标签打印连接</h1>
    <section class="block">
      <strong>本机 HiPrint · 17521</strong>
      <p class="selection" role="status">{{ message }}</p>
      <button v-if="!connected && paired" class="primary" type="button" :disabled="busy" @click="connect">
        {{ busy ? '连接中…' : '连接本机 HiPrint' }}
      </button>
    </section>
    <p class="hint" v-if="connected">关闭本页会断开连接。打印期间请保持本页和 HiPrint 运行。</p>
  </main>
</template>

<style scoped>
.primary { margin-top: 18px; width: 100%; }
</style>
