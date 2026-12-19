import { validLayout, validSize, validTemplate } from './layout';
import { baseTemplates, copyTemplate, sources } from './templates';
import type { LabelBlock, LabelField, LabelTemplate, Source } from './templates';

const memory = new Map<Source, LabelTemplate[]>();
const storageKey = (source: Source) => `qc-label-templates-v2-${source}`;

function migrateQc(templates: LabelTemplate[]) {
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index) || '';
    const size = /^qc-tag-template-v1-([\d.]+)x([\d.]+)$/.exec(key);
    if (!size) continue;
    try {
      const [width, height] = [Number(size[1]), Number(size[2])];
      const layout = JSON.parse(localStorage.getItem(key) || 'null');
      if (!validSize({ width, height }) || !layout || !validLayout(layout)) continue;
      const make = (id: string, fieldId: string, text: string, y: number, font: number, bold: boolean): LabelBlock =>
        ({ id, fieldId, text, y, font, bold, x: 50, align: 'center' });
      const blocks: LabelBlock[] = [];
      if (layout.title) blocks.push(make('title', '', layout.title, layout.titleY, layout.titleSize, false));
      blocks.push(make('order', sources.qc.fields[0].id, '', layout.numberY, layout.numberSize, true));
      if (layout.showName) blocks.push(make('customer', sources.qc.fields[1].id, '', layout.nameY, layout.nameSize, false));
      if (width === 40 && height === 60) templates[0].blocks = blocks;
      else templates.push({ id: `old-${width}x${height}`, name: `出货吊牌 ${width} × ${height}`, width, height, margin: 2.5, blocks });
    } catch { /* Ignore malformed preferences for a single size. */ }
  }
}

export function loadTemplates(source: Source, fields: LabelField[] = []): LabelTemplate[] {
  const existing = memory.get(source);
  if (existing) return existing.map(copyTemplate);
  const defaults = baseTemplates(source, fields);
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(source)) || 'null');
    if (Array.isArray(saved)) {
      const usable: LabelTemplate[] = saved.filter(item => item && validTemplate(item));
      if (usable.length) return usable;
    }
    if (source === 'qc') migrateQc(defaults);
  } catch { /* The embedded browser may block storage. */ }
  return defaults;
}

export function saveTemplates(source: Source, templates: LabelTemplate[]): boolean {
  memory.set(source, templates.map(copyTemplate));
  try {
    localStorage.setItem(storageKey(source), JSON.stringify(templates));
    return true;
  } catch {
    return false;
  }
}
