export type Preset = 'qc' | 'purchase';
export type Source = Preset | `table:${string}:${string}`;
export type LabelField = { id: string; name: string; example?: string; isPrimary?: boolean };
export type FieldBreaks = Record<string, number[]>;
export const lineSpacing = { min: 1, max: 3, default: 1.2 } as const;
export const letterSpacing = { min: -0.2, max: 1, step: 0.05, default: 0 } as const;
export type LabelBlock = {
  id: string;
  fieldId: string;
  text: string;
  x: number;
  y: number;
  font: number;
  lineSpacing?: number;
  letterSpacing?: number; // Extra millimetres between adjacent characters.
  align: 'left' | 'center' | 'right';
  bold: boolean;
};
export type LabelTemplate = {
  id: string;
  name: string;
  width: number;
  height: number;
  margin: number;
  blocks: LabelBlock[];
  breaks?: FieldBreaks;
};

export const sources = {
  qc: {
    tableId: 'tblyMRxCj5CWmJRF', name: '质检吊牌任务表', numberField: 'fldOLbExrm',
    fields: [
      { id: 'fldOLbExrm', name: '生产编号', example: 'QC-TEST-001' },
      { id: 'fld1FUm7Am', name: '客户姓名', example: '测试姓名' },
    ],
  },
  purchase: {
    tableId: 'tblzEZeDAKkXcDNz', name: '采购管理', numberField: 'fldCoJbxqm',
    fields: [
      { id: 'fldCoJbxqm', name: '生产编号', example: 'CG-TEST-001' },
      { id: 'fldNJu1Hmi', name: '面料编号', example: '9852-593' },
      { id: 'fldbKRCrYr', name: '面料类型', example: '上衣面料' },
      { id: 'fldYcM062r', name: '采购需求量', example: '2.1 米' },
      { id: 'fldfDydnpp', name: '库存货柜号', example: 'A-03' },
      { id: 'fldxj72B9U', name: '加工厂', example: '样例工厂' },
    ],
  },
} satisfies Record<Preset, { tableId: string; name: string; numberField: string; fields: LabelField[] }>;

export function presetFor(source: Source) {
  return source === 'qc' || source === 'purchase' ? sources[source] : undefined;
}

export function baseTemplates(source: Source, fields: LabelField[] = []): LabelTemplate[] {
  if (!presetFor(source)) {
    const field = fields.find(item => item.isPrimary) ?? fields[0];
    return [{
      id: 'table-default', name: '通用标签', width: 50, height: 40, margin: 1.5,
      blocks: field ? [{ id: 'main', fieldId: field.id, text: '', x: 50, y: 50, font: 4.4, align: 'center', bold: true }] : [],
    }];
  }
  if (source === 'qc') {
    return [{
      id: 'qc-dispatch', name: '出货吊牌', width: 40, height: 60, margin: 2.5,
      blocks: [
        { id: 'order', fieldId: sources.qc.fields[0].id, text: '', x: 50, y: 42, font: 6.4, align: 'center', bold: true },
        { id: 'customer', fieldId: sources.qc.fields[1].id, text: '', x: 50, y: 62, font: 4.4, align: 'center', bold: false },
      ],
    }];
  }
  const make = (id: string, name: string, indices: number[]): LabelTemplate => ({
    id, name, width: 50, height: 40, margin: 1.5,
    blocks: indices.map((index, row) => ({
      id: `field-${index}`, fieldId: sources.purchase.fields[index].id, text: `${sources.purchase.fields[index].name}：`,
      x: 0, y: 14 + row * 14, font: 3.1, align: 'left', bold: false,
    })),
  });
  return [
    make('purchase-goods', '商品标签', [0, 1, 2, 3, 4, 5]),
    make('purchase-stock', '库存理单标签', [0, 1, 4, 5]),
  ];
}

export function copyTemplate(template: LabelTemplate): LabelTemplate {
  const copy = { ...template, blocks: template.blocks.map(block => ({ ...block })) };
  if (template.breaks) copy.breaks = Object.fromEntries(Object.entries(template.breaks).map(([id, points]) => [id, [...points]]));
  return copy;
}

// 换行位置只计算字段值，不含前缀。组合字符和表情各占一个位置。
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
export function characters(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text);
}

export function fieldText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// Templates keep only grapheme offsets. A field's contents always come from the record.
export function fieldBreakPoints(original: string, display: string): number[] | undefined {
  if (display === original) return [];
  const lines = display.split('\n');
  if (lines.join('') !== original || lines.some(line => !line.trim())) return;
  const lengths = lines.map(line => characters(line).length);
  if (lengths.reduce((n, len) => n + len, 0) !== characters(original).length) return;
  let end = 0;
  return lengths.slice(0, -1).map(len => (end += len));
}

export function splitField(text: string, points: number[]): string[] {
  if (!points.length) return [text];
  const chars = characters(text);
  const lines: string[] = [];
  let start = 0;
  for (const end of points) {
    if (end >= chars.length) break;
    lines.push(chars.slice(start, end).join(''));
    start = end;
  }
  lines.push(chars.slice(start).join(''));
  return lines;
}

export function exampleValues(fields: LabelField[]): Record<string, string> {
  return Object.fromEntries(fields.map(field => [field.id, field.example || `〈${field.name}〉`]));
}

export function validBlock(block: LabelBlock): boolean {
  return Boolean(block.id) && typeof block.fieldId === 'string' && typeof block.text === 'string' && block.text.length <= 100
    && typeof block.bold === 'boolean' && ['left', 'center', 'right'].includes(block.align)
    && [block.x, block.y].every(value => Number.isFinite(value) && value >= 0 && value <= 100)
    && (block.lineSpacing === undefined || (Number.isFinite(block.lineSpacing)
      && block.lineSpacing >= lineSpacing.min && block.lineSpacing <= lineSpacing.max))
    && (block.letterSpacing === undefined || (Number.isFinite(block.letterSpacing)
      && block.letterSpacing >= letterSpacing.min && block.letterSpacing <= letterSpacing.max))
    && Number.isFinite(block.font) && block.font >= 1 && block.font <= 35;
}
