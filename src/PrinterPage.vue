<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { connectPrinter } from './printer';
import type { Phase, Printer, PrinterConnection } from './printer';
import { listenForPanel } from './printWindow';
import { validSize } from './layout';

document.title = '标签打印连接';
let port: MessagePort | undefined;
let client: PrinterConnection | undefined;
let printers: Printer[] = [];
let token = '';
const phase = ref<Phase>('offline');
const paired = ref(false);
const temporary = ref(false);
const busy = ref(false);
const connected = ref(false);
const message = ref('正在与侧边栏配对…');

function report() {
  port?.postMessage({ type: 'status', phase: phase.value, connected: connected.value,
    printers: printers.map(({ name, displayName }) => ({ name, displayName })),
    message: message.value });
}

function connect() {
  if (!paired.value || busy.value || phase.value === 'connecting') return;
  client?.disconnect();
  printers = [];
  phase.value = 'connecting';
  message.value = '正在连接 HiPrint，请在浏览器提示时确认是否允许访问本机。';
  report();
  client = connectPrinter(token, list => { printers = list; }, (status, state) => {
    phase.value = state;
    connected.value = state === 'online';
    message.value = !connected.value || !printers.length ? status : temporary.value
      ? '已连接，正在核对打印机和所选记录。请等待本页自动关闭。'
      : `已连接，找到 ${printers.length} 台可选打印机。请回到表格选择打印机。`;
    report();
  }, 45000);
}

const stopListening = listenForPanel((channel, secret, resume, once) => {
  port = channel;
  paired.value = true;
  temporary.value = once;
  if (!resume) {
    token = secret;
    message.value = '确认后，本页将连接本机 HiPrint。保持此页开启，同一标签页再次打开插件时可恢复连接。';
  } else report();
  channel.onmessage = async ({ data }) => {
    if (data.type === 'refresh') {
      try {
        if (busy.value || !client?.connected) throw new Error('连接不可用，暂时无法刷新列表。');
        await client.refresh();
        channel.postMessage({ type: 'receipt', id: data.id });
      } catch (error) {
        channel.postMessage({ type: 'receipt', id: data.id, error: error instanceof Error ? error.message : '刷新失败。' });
      }
      return;
    }
    if (data.type !== 'print') return;
    const { id, printer, images, size } = data;
    if (busy.value || !client?.connected || !printers.some(item => item.name === printer)
      || !size || !validSize(size) || !Array.isArray(images) || !images.length || images.length > 100
      || !images.every(image => typeof image === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image))) {
      channel.postMessage({ type: 'receipt', id, error: '打印机或标签不可用，请重新连接并核对预览。' });
      return;
    }
    busy.value = true;
    if (temporary.value) message.value = '正在提交，请等待打印客户端回执。';
    try {
      await client.print(printer, images, size);
      channel.postMessage({ type: 'receipt', id });
    } catch (error) {
      channel.postMessage({ type: 'receipt', id, error: error instanceof Error ? error.message : '请核对打印队列。' });
    } finally {
      busy.value = false;
    }
  };
  if (once) connect();
}, () => {
  paired.value = false;
  port = undefined;
});

if (!stopListening) message.value = '请从浏览器中的飞书打印插件重新打开此页。';

function closeSession() {
  stopListening?.();
  client?.disconnect();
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
      <button v-if="!temporary && !connected && paired" class="primary" type="button" :disabled="busy || phase === 'connecting'" @click="connect">
        {{ phase === 'connecting' ? '连接中…' : '连接本机 HiPrint' }}
      </button>
    </section>
    <p class="hint" v-if="connected && !temporary">选好打印机后，可最小化或关闭此页。关闭后下次打印会按需重新连接。请保持 HiPrint 运行。</p>
  </main>
</template>

<style scoped>
.primary { margin-top: 18px; width: 100%; }
</style>
