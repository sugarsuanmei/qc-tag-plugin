export type Source = 'qc' | 'purchase';
export type LabelField = { id: string; name: string; example?: string };
export type LabelBlock = {
  id: string;
  fieldId: string;
  text: string;
  x: number;
  y: number;
  font: number;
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
} satisfies Record<Source, { tableId: string; name: string; numberField: string; fields: LabelField[] }>;

export function baseTemplates(source: Source): LabelTemplate[] {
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
  return { ...template, blocks: template.blocks.map(block => ({ ...block })) };
}

export function exampleValues(fields: LabelField[]): Record<string, string> {
  return Object.fromEntries(fields.map(field => [field.id, field.example || `〈${field.name}〉`]));
}

export function validBlock(block: LabelBlock): boolean {
  return Boolean(block.id) && typeof block.fieldId === 'string' && typeof block.text === 'string' && block.text.length <= 100
    && typeof block.bold === 'boolean' && ['left', 'center', 'right'].includes(block.align)
    && [block.x, block.y].every(value => Number.isFinite(value) && value >= 0 && value <= 100)
    && Number.isFinite(block.font) && block.font >= 1 && block.font <= 35;
}
