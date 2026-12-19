<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { bitable } from '@lark-base-open/js-sdk';
import TemplateEditor from './TemplateEditor.vue';
import { labelImage, makePdf, validTemplate } from './layout';
import { connectPrinter } from './printer';
import type { Printer, PrinterConnection } from './printer';
import { openPrintWindow } from './printWindow';
import { maxBatch, readCheckedRows, readFields, readLabels } from './records';
import type { CheckedRows } from './records';
import { loadTemplates, saveTemplates } from './templateStorage';
import { copyTemplate, exampleValues, sources } from './templates';
import type { LabelField, LabelTemplate, Source } from './templates';

const query = new URLSearchParams(window.location.search);
const sample = window.top === window && query.get('sample') === '1';
const sampleSource: Source = query.get('table') === 'purchase' ? 'purchase' : 'qc';
const source = ref<Source | null>(null);
const fields = ref<LabelField[]>([]);
const templates = ref<LabelTemplate[]>([]);
const activeId = ref('');
const activeTemplate = computed(() => templates.value.find(template => template.id === activeId.value));
const draft = ref<LabelTemplate>();
const liveValues = ref<Record<string, string> | null>(null);
const templateMessage = ref('');
const templateError = ref(false);
const previewing = ref(false);
const checked = ref(sample ? 3 : 0);
const selectedRows = shallowRef<CheckedRows | null>(null);
const previewPosition = ref(1);
const previewRefresh = ref(0);
const printPreview = ref('');
const printPreviewError = ref('');
const inTable = ref(sample);
const selectionMessage = ref(sample ? '3 条示例记录' : '正在读取当前视图…');
const running = ref<'pdf' | 'print' | ''>('');
const result = ref('');
const resultError = ref(false);
const connection = shallowRef<PrinterConnection>();
const hosted = window.top !== window && location.protocol === 'https:';
const token = ref('');
const printerName = ref('');
const printers = ref<Printer[]>([]);
const printerMessage = ref('未连接本地打印客户端。');
const title = computed(() => source.value === 'purchase' ? '采购标签打印' : '质检吊牌打印');
const canBuild = computed(() => inTable.value && checked.value > 0 && checked.value <= maxBatch && activeTemplate.value?.blocks.length && !draft.value && !running.value);

let refreshing = false;
let timer = 0;
let dispose: (() => void) | undefined;

function setSource(next: Source) {
  source.value = next;
  fields.value = sources[next].fields;
  templates.value = loadTemplates(next);
  activeId.value = templates.value[0]?.id || '';
  closeEditor();
  result.value = '';
}

function closeEditor() {
  draft.value = undefined;
  liveValues.value = null;
  templateMessage.value = '';
  templateError.value = false;
}

function edit(mode: 'edit' | 'copy' | 'blank') {
  const template = activeTemplate.value;
  if (!template || running.value) return;
  closeEditor();
  result.value = '';
  draft.value = mode === 'blank'
    ? { id: crypto.randomUUID(), name: '新模板', width: template.width, height: template.height, margin: template.margin, blocks: [] }
    : copyTemplate(template);
  if (mode === 'copy') {
    draft.value.id = crypto.randomUUID();
    draft.value.name = `${template.name.slice(0, 36)} 副本`;
  }
}

function saveDraft() {
  if (!source.value || !draft.value || !validTemplate(draft.value) || !draft.value.blocks.length) return;
  const saved = copyTemplate(draft.value);
  saved.name = saved.name.trim();
  if (templates.value.some(template => template.id !== saved.id && template.name === saved.name)) {
    templateError.value = true;
    templateMessage.value = '已有同名模板，请换一个名称。';
    return;
  }
  const index = templates.value.findIndex(template => template.id === saved.id);
  if (index >= 0) templates.value.splice(index, 1, saved);
  else templates.value.push(saved);
  const permanent = saveTemplates(source.value, templates.value);
  activeId.value = saved.id;
  closeEditor();
  resultError.value = !permanent;
  result.value = permanent ? `已保存「${saved.name}」。` : '浏览器未允许保存，模板在当前页面有效。';
}

async function refreshSelection() {
  if (sample || refreshing || running.value) return;
  refreshing = true;
  try {
    const rows = await readCheckedRows();
    const previous = selectedRows.value;
    if (!rows || previous?.source !== rows.source || previous.ids.length !== rows.ids.length
      || rows.ids.some((id, index) => id !== previous.ids[index])) {
      selectedRows.value = rows;
    }
    inTable.value = Boolean(rows);
    checked.value = rows?.ids.length || 0;
    selectionMessage.value = rows
      ? checked.value ? `已勾选 ${checked.value} 条` : '请勾选左侧行首的复选框。'
      : '请打开「质检吊牌任务表」或「采购管理」的表格视图。';
    if (rows && rows.source !== source.value) {
      setSource(rows.source);
      fields.value = await readFields(rows);
    }
  } catch (error) {
    selectedRows.value = null;
    inTable.value = false;
    checked.value = 0;
    selectionMessage.value = message(error);
  } finally {
    refreshing = false;
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : '操作未完成，请重试。';
}

function sampleLabels(currentSource: Source) {
  const values = exampleValues(fields.value);
  const number = sources[currentSource].numberField;
  return [1, 2, 3].map(index => ({ ...values, [number]: `${values[number].slice(0, -1)}${index}` }));
}

watch([selectedRows, activeTemplate], () => { previewPosition.value = 1; });

watch([selectedRows, activeTemplate, draft, previewPosition, previewRefresh], async (_, __, onCleanup) => {
  printPreview.value = '';
  printPreviewError.value = '';
  const rows = selectedRows.value;
  const template = activeTemplate.value;
  const current = source.value;
  const position = previewPosition.value - 1;
  if (!current || !template || draft.value || (!sample && !rows?.ids[position])) return;

  let currentRequest = true;
  onCleanup(() => { currentRequest = false; });
  try {
    const values = rows
      ? (await readLabels({ ...rows, ids: [rows.ids[position]] }, template.blocks.map(item => item.fieldId)))[0]
      : sampleLabels(current)[position];
    await document.fonts.ready;
    if (currentRequest) printPreview.value = labelImage(values, template);
  } catch (error) {
    if (currentRequest) printPreviewError.value = message(error);
  }
}, { flush: 'post' });

async function previewFirst() {
  if (!source.value || !draft.value || previewing.value) return;
  previewing.value = true;
  templateMessage.value = '';
  templateError.value = false;
  const template = draft.value;
  const current = source.value;
  try {
    const rows = sample ? null : await readCheckedRows();
    if (!sample && (!rows || rows.source !== current)) throw new Error('请在当前模板对应的表中勾选记录。');
    const labels = rows ? await readLabels({ ...rows, ids: rows.ids.slice(0, 1) }, template.blocks.map(item => item.fieldId)) : sampleLabels(current);
    if (draft.value === template) liveValues.value = labels[0];
  } catch (error) {
    if (draft.value === template) {
      liveValues.value = null;
      templateError.value = true;
      templateMessage.value = message(error);
    }
  } finally {
    previewing.value = false;
  }
}

function connect(inWindow = false) {
  if (running.value) return;
  connection.value?.disconnect();
  printers.value = [];
  printerName.value = '';
  printerMessage.value = '正在连接…';
  const start = inWindow ? openPrintWindow : connectPrinter;
  connection.value = start(token.value, list => {
    printers.value = list;
    if (!list.some(printer => printer.name === printerName.value)) printerName.value = '';
  }, status => { printerMessage.value = status; });
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function run(action: 'pdf' | 'print') {
  if (!canBuild.value || !source.value || !activeTemplate.value) return;
  running.value = action;
  result.value = '';
  resultError.value = false;
  const template = copyTemplate(activeTemplate.value);
  const current = source.value;
  const printer = printerName.value;
  const client = connection.value;

  try {
    if (action === 'print' && (!client?.connected || !printers.value.some(item => item.name === printer))) {
      throw new Error('请连接打印客户端并选定标签打印机。');
    }
    const rows = sample ? null : await readCheckedRows();
    if (!sample && (!rows || rows.source !== current)) throw new Error('请在当前模板对应的表中重新勾选记录。');
    const boundFields = template.blocks.map(item => item.fieldId).filter(Boolean);
    if (boundFields.some(id => !fields.value.some(field => field.id === id))) throw new Error('模板里有字段已不存在，请重新绑定。');
    const labels = rows ? await readLabels(rows, boundFields) : sampleLabels(current);
    await document.fonts.ready;
    const images = labels.map(values => labelImage(values, template));
    if (action === 'pdf') {
      const pdf = await makePdf(images, template);
      const safeName = template.name.replace(/[<>:"/\\|?*]/g, '-');
      download(pdf, `${safeName}-${template.width}x${template.height}mm-${images.length}张.pdf`);
      result.value = `已生成 ${images.length} 张标签 PDF。`;
    } else if (client) {
      await client.print(printer, images, template);
      result.value = `已向「${printer}」提交 ${images.length} 张标签。`;
    }
  } catch (error) {
    resultError.value = true;
    result.value = message(error);
  } finally {
    running.value = '';
    void refreshSelection();
  }
}

onMounted(() => {
  if (sample) {
    setSource(sampleSource);
    return;
  }
  if (window.top === window) {
    selectionMessage.value = '请从飞书插件侧边栏打开。';
    return;
  }
  dispose = bitable.base.onSelectionChange(() => void refreshSelection());
  timer = window.setInterval(() => void refreshSelection(), 1200);
  void refreshSelection();
  if (hosted) return;
  void fetch('./local-print-config').then(async response => {
    if (!response.ok || connection.value) return;
    const config = await response.json() as { token?: string };
    if (config.token && !connection.value) {
      token.value = config.token;
      connect();
    }
  }).catch(() => { /* Manual pairing remains available. */ });
});

onUnmounted(() => {
  window.clearInterval(timer);
  dispose?.();
  connection.value?.disconnect();
});
</script>

<template>
  <main class="panel">
    <header>
      <h1>{{ title }}</h1>
      <p class="selection" aria-live="polite">{{ selectionMessage }}</p>
    </header>

    <section v-if="source" class="block template-block" aria-label="模板">
      <label for="active-template">打印模板</label>
      <select id="active-template" v-model="activeId" :disabled="!!running || !!draft">
        <option v-for="template in templates" :key="template.id" :value="template.id">{{ template.name }} · {{ template.width }} × {{ template.height }} mm</option>
      </select>
      <div v-if="!draft" class="template-tools">
        <button type="button" :disabled="!!running" @click="edit('edit')">编辑模板</button>
        <button type="button" :disabled="!!running" @click="edit('copy')">复制模板</button>
        <button type="button" :disabled="!!running" @click="edit('blank')">新建空白</button>
      </div>
      <TemplateEditor v-if="draft" v-model="draft" :fields="fields" :live-values="liveValues" :can-preview="checked > 0 && !previewing"
        :message="templateMessage" :problem="templateError" @save="saveDraft" @sample="previewFirst" @cancel="closeEditor" />
      <p v-if="checked > maxBatch" class="error">每批最多 {{ maxBatch }} 张，请分批操作。</p>
    </section>

    <section v-if="activeTemplate && !draft && checked" class="block print-preview" aria-label="打印预览">
      <div class="print-preview-header">
        <h2>打印预览</h2>
        <span class="print-preview-size">{{ activeTemplate.width }} × {{ activeTemplate.height }} mm</span>
      </div>
      <div class="print-preview-stage" aria-live="polite">
        <img v-if="printPreview" :src="printPreview" :alt="`第 ${previewPosition} 张标签预览`" />
        <p v-else-if="printPreviewError" class="error">{{ printPreviewError }}</p>
        <p v-else class="hint">正在读取第 {{ previewPosition }} 条…</p>
      </div>
      <div class="print-preview-nav">
        <button type="button" :disabled="previewPosition === 1" @click="previewPosition--">上一张</button>
        <span aria-live="polite">{{ previewPosition }} / {{ checked }}</span>
        <button type="button" :disabled="previewPosition >= checked" @click="previewPosition++">下一张</button>
        <button type="button" class="preview-refresh" @click="previewRefresh++">刷新预览</button>
      </div>
    </section>

    <section class="block" aria-label="打印机">
      <label for="printer">标签打印机</label>
      <select id="printer" v-model="printerName" :disabled="!!running || !printers.length">
        <option disabled value="">请选择打印机</option>
        <option v-for="printer in printers" :key="printer.name" :value="printer.name">{{ printer.displayName || printer.name }}</option>
      </select>
      <p class="hint" aria-live="polite">{{ printerMessage }}</p>
      <button v-if="hosted && !printers.length" class="primary open-connection" type="button"
        :disabled="!!running" @click="connect(true)">打开打印连接页</button>
      <details>
        <summary>{{ hosted ? '连接口令与直接连接' : '连接本地打印客户端' }}</summary>
        <div class="connect">
          <input v-model="token" type="password" aria-label="连接口令" placeholder="连接口令（如已设置）" autocomplete="off" :disabled="!!running" @keydown.enter="connect(hosted)" />
          <button type="button" :disabled="!!running" @click="connect()">{{ hosted ? '直接连接' : '连接' }}</button>
        </div>
      </details>
    </section>

    <div class="actions">
      <button type="button" :disabled="!canBuild" @click="run('pdf')">{{ running === 'pdf' ? '正在生成…' : '导出 PDF' }}</button>
      <button type="button" class="primary" :disabled="!canBuild || !printerName" @click="run('print')">
        {{ running === 'print' ? '正在提交…' : checked ? `打印 ${checked} 张` : '直接打印' }}
      </button>
    </div>
    <p v-if="result" :class="['result', { error: resultError }]" role="status">{{ result }}</p>
  </main>
</template>

<style scoped>
.open-connection { width: 100%; margin-top: 10px; }
</style>
