import { characters, fieldText, letterSpacing, lineSpacing, splitField, validBlock } from './templates';
import type { FieldBreaks, LabelTemplate } from './templates';

export type Size = { width: number; height: number };
export type Layout = {
  title: string;
  showName: boolean;
  titleY: number;
  titleSize: number;
  numberY: number;
  numberSize: number;
  nameY: number;
  nameSize: number;
};
export const sizes: Size[] = [
  { width: 40, height: 60 },
  { width: 50, height: 80 },
  { width: 60, height: 90 },
];

export function validSize({ width, height }: Size): boolean {
  return [width, height].every(value => Number.isFinite(value) && value >= 15 && value <= 200);
}

export function validLayout(layout: Layout): boolean {
  return typeof layout.title === 'string' && layout.title.length <= 40 && typeof layout.showName === 'boolean'
    && [layout.titleY, layout.numberY, layout.nameY].every(value => Number.isFinite(value) && value >= 10 && value <= 90)
    && [layout.titleSize, layout.numberSize, layout.nameSize].every(value => Number.isFinite(value) && value >= 1 && value <= 35);
}

export function validTemplate(template: LabelTemplate): boolean {
  return typeof template.name === 'string' && Boolean(template.name.trim()) && validSize(template)
    && Number.isFinite(template.margin) && template.margin >= 0 && template.margin * 2 < Math.min(template.width, template.height)
    && Array.isArray(template.blocks) && template.blocks.every(validBlock)
    && (template.breaks === undefined || (!!template.breaks && typeof template.breaks === 'object'
      && !Array.isArray(template.breaks) && Object.values(template.breaks).every(points =>
        Array.isArray(points) && points.every((p, i) => Number.isSafeInteger(p) && p > (i ? points[i - 1] : 0)))));
}

// Editor coordinates are percentages of the printable area, independent of preview zoom.
export type EditorLine = {
  blockId: string; left: number; top: number; width: number; height: number;
  stops: { offset: number; x: number }[];
  valueStops: { offset: number; x: number }[];
};

// Use the same measured advances for the printed line and for clicking between letters.
// Native canvas spacing includes a final gap. Exclude it from alignment and fit calculations.
function paintLine(ctx: CanvasRenderingContext2D, text: string, x: number, y: number,
  maxWidth: number, tracking: number, editing: boolean) {
  const align = ctx.textAlign;
  const native = tracking !== 0 && typeof ctx.letterSpacing === 'string';
  const manual = tracking !== 0 && !native;
  if (native) ctx.letterSpacing = tracking + 'px';
  const chars = manual || editing ? characters(text) : [];
  const widths = manual ? chars.map(char => ctx.measureText(char).width) : [];
  const advance = manual
    ? widths.reduce((sum, w) => sum + w + tracking, 0)
    : ctx.measureText(text).width;
  const natural = text ? Math.max(0, advance - tracking) : 0;
  const width = Math.min(maxWidth, natural);
  const ratio = natural > 0 ? width / natural : 1;
  const left = x - (align === 'center' ? width / 2 : align === 'right' ? width : 0);
  const boundaries = [left];
  if (tracking) ctx.textAlign = 'left';
  if (!tracking && text) ctx.fillText(text, x, y, maxWidth);
  if (native && text) ctx.fillText(text, left, y, advance * ratio);
  let pos = 0, before = '';
  for (const [index, char] of chars.entries()) {
    if (manual) {
      if (widths[index] > 0) ctx.fillText(char, left + pos * ratio, y, widths[index] * ratio);
      pos += widths[index] + tracking;
    } else if (text.length > 256) {
      pos += ctx.measureText(char).width;
    } else {
      before += char;
      pos = ctx.measureText(before).width;
    }
    if (editing) boundaries.push(left + (pos - tracking / 2) * ratio);
  }
  if (editing) boundaries[chars.length] = left + width;
  if (native) ctx.letterSpacing = '0px';
  ctx.textAlign = align;
  return { left, width, boundaries };
}

export function labelImage(values: Record<string, string>, template: LabelTemplate,
  overrides: FieldBreaks = {}, editorLines?: EditorLine[]): string {
  if (!validTemplate(template)) throw new Error('请检查模板的名称、尺寸、边距和元素属性。');
  const canvas = document.createElement('canvas');
  const pixelsPerMm = 300 / 25.4;
  canvas.width = Math.round(template.width * pixelsPerMm);
  canvas.height = Math.round(template.height * pixelsPerMm);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前客户端无法生成标签图片。');

  const { width, height } = canvas;
  const margin = template.margin * pixelsPerMm;
  const contentWidth = width - margin * 2;
  const contentHeight = height - margin * 2;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.beginPath();
  ctx.rect(margin, margin, contentWidth, contentHeight);
  ctx.clip();
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  const font = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", Arial, sans-serif';
  const rows = template.blocks.map(block => {
    const id = block.fieldId;
    const prefix = block.text.replace(/\r\n?/g, '\n').split('\n');
    const parts = id ? splitField(fieldText(values[id] || ''), overrides[id] ?? template.breaks?.[id] ?? []) : [''];
    // A trailing Enter leaves an empty last paragraph for the bound value.
    const lines = prefix.slice();
    // Keep text-area offsets even where spaces at line edges are hidden on paper.
    const segments: { raw: string; offset: number }[] = [];
    let offset = 0;
    for (const [index, raw] of parts.entries()) {
      if (!index || raw.trim()) {
        if (!index) lines[lines.length - 1] += raw.trim();
        else lines.push(raw.trim());
        if (editorLines) segments.push({ raw, offset });
      }
      offset += raw.length + 1;
    }
    const leading = block.lineSpacing ?? lineSpacing.default;
    const box = lines.length === 1 ? lineSpacing.default : Math.min(lineSpacing.default, leading);
    const units = box + (lines.length - 1) * leading;
    const before = prefix.length > 1 ? box / 2 : units / 2;
    return { block, lines, prefix, segments, y: block.y / 100 * contentHeight, leading, box, units,
      above: before * block.font, below: (units - before) * block.font };
  }).filter(row => row.lines.some(line => line.trim()));
  for (const { block, lines, prefix, segments, y, leading, box, units, above, below } of rows) {
    const relativeX = block.x / 100 * contentWidth;
    const maxWidth = block.align === 'center' ? 2 * Math.min(relativeX, contentWidth - relativeX)
      : block.align === 'right' ? relativeX : contentWidth - relativeX;
    if (maxWidth < 1) continue;
    let size = block.font * pixelsPerMm;
    const fontAt = (px: number) => `${block.bold ? 700 : 500} ${px}px ${font}`;
    ctx.font = fontAt(size);
    ctx.textAlign = block.align;
    let offset = 0;
    const draw = (line: string, i: number, center: number) => {
      const tracking = (block.letterSpacing ?? letterSpacing.default) * pixelsPerMm;
      if (!editorLines && !tracking) {
        if (line) ctx.fillText(line, margin + relativeX, margin + center, maxWidth);
        return;
      }
      // Keep a small auto-fitted font readable when the user tightens its spacing.
      const painted = paintLine(ctx, line, margin + relativeX, margin + center,
        maxWidth, Math.max(-size * 0.2, tracking), !!editorLines);
      if (!editorLines) return;
      const { width, boundaries } = painted;
      const left = painted.left - margin;
      let index = 0;
      const caretX = () => ((boundaries[index] ?? painted.left + width) - margin) * 100 / contentWidth;
      const stops: EditorLine['stops'] = [];
      if (i < prefix.length) {
        stops.push({ offset, x: caretX() });
        for (const char of characters(prefix[i])) {
          offset += char.length;
          index++;
          stops.push({ offset, x: caretX() });
        }
        offset++;
      }
      const valueStops: EditorLine['valueStops'] = [];
      const segment = segments[i - prefix.length + 1];
      if (segment?.raw.trim()) {
        const { raw, offset: start } = segment;
        let pos = start + raw.length - raw.trimStart().length;
        valueStops.push({ offset: start, x: caretX() });
        for (const char of characters(raw.trim())) {
          pos += char.length;
          index++;
          valueStops.push({ offset: pos, x: caretX() });
        }
        valueStops[valueStops.length - 1].offset = start + raw.length;
      }
      editorLines.push({ blockId: block.id, left: left * 100 / contentWidth, width: width * 100 / contentWidth,
        top: (center - size * box / 2) * 100 / contentHeight, height: size * box * 100 / contentHeight, stops, valueStops });
    };
    if (lines.length === 1) {
      draw(lines[0], 0, y);
      continue;
    }

    // Preserve the old midpoint for existing layouts. With custom spacing,
    // allow for the different heights above and below each field's anchor.
    let top = 0, bottom = contentHeight;
    for (const other of rows) {
      let gap = other.block.font * pixelsPerMm * 0.6;
      if (other.lines.length > 1) {
        const custom = block.lineSpacing !== undefined || other.block.lineSpacing !== undefined;
        const theirs = other.y < y ? other.below : other.above;
        const ours = other.y < y ? above : below;
        gap = Math.abs(y - other.y) * (custom ? theirs / (theirs + ours) : 0.5);
      }
      if (other.y < y) top = Math.max(top, other.y + gap);
      if (other.y > y) bottom = Math.min(bottom, other.y - gap);
    }
    if (bottom <= top) throw new Error('上下空间不足，请先拖开相邻的文字再换行。');
    const longest = lines.reduce((width, text) => Math.max(width, ctx.measureText(text).width), 0);
    size = Math.min(size, (bottom - top) / units, size * maxWidth / longest);
    ctx.font = fontAt(size);
    const spacing = size * leading;
    const first = prefix.length > 1 ? y : y - (lines.length - 1) * spacing / 2;
    const start = Math.max(top + size * box / 2, Math.min(first, bottom - size * (units - box / 2)));
    lines.forEach((text, i) => draw(text, i, start + i * spacing));
  }
  return canvas.toDataURL('image/png');
}

export function printHtml(images: string[], { width, height }: Size): string {
  const pages = images.map(src => `<section class="hiprint-printPaper"><img src="${src}" alt="" /></section>`).join('');
  return `<style>
    @page { size: ${width}mm ${height}mm; margin: 0; }
    html, body { margin: 0; padding: 0; width: ${width}mm; }
    .qc-tags > section.hiprint-printPaper { display: block; box-sizing: border-box; width: ${width}mm; height: ${height}mm; overflow: hidden; position: static; margin: 0; padding: 0; border: 0; break-after: auto; page-break-after: auto; }
    .qc-tags > section.hiprint-printPaper + section.hiprint-printPaper { break-before: page; page-break-before: always; }
    /* HiPrint 的排版引擎会取整纸张高度。限制在当前页内，避免不足一像素的溢出另起空页。 */
    @media print {
      .qc-tags > section.hiprint-printPaper { max-height: 100vh; }
    }
    .qc-tags img { display: block; width: 100%; height: 100%; }
  </style><div class="qc-tags">${pages}</div>`;
}

export async function makePdf(images: string[], size: Size): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const format = [size.width, size.height];
  const orientation = size.width > size.height ? 'landscape' : 'portrait';
  const pdf = new jsPDF({ unit: 'mm', format, orientation, compress: true });
  for (const [index, image] of images.entries()) {
    if (index > 0) pdf.addPage(format, orientation);
    pdf.addImage(image, 'PNG', 0, 0, size.width, size.height, undefined, 'FAST');
  }
  return pdf.output('blob');
}
