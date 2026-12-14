import {enrichMarkdown,type MarkdownData} from './markdownBook.ts';
import type {TextBlock} from './textWindow';

export type TextKind = 'heading' | 'paragraph' | 'list' | 'quote' | 'code';
const textAlignments = ['left','right','center','justify','start','end'] as const;
type BlockAlignment = typeof textAlignments[number];
type OriginalStyle = {figure?:number[];align?:BlockAlignment;firstIndent?:number;insetStart?:number;insetEnd?:number;lineScale?:number;weight?:number;italic?:boolean};
export type StructureHint = OriginalStyle & {paragraph: number; kind?: TextKind; level?: number; fontScale?: number; group?: string; spaceBefore?: number; spaceAfter?: number; joinPrevious?: boolean; indent?: boolean; marker?: string; separator?: string};
export type StructuredTextBlock = TextBlock & OriginalStyle & {markdown?:MarkdownData;kind: TextKind; level?: number; fontScale?: number; group: string; spaceBefore?: number; spaceAfter?: number; indent?: boolean; hiddenPrefix?: number; hidden?: boolean; marker?: string; separator?: string};
export type TextOutlineItem = {label: string; section: number; paragraph: number; offset: number; level: number; href?: string};
type NativeOutlineItem = Omit<TextOutlineItem,'paragraph'|'offset'> & {paragraph?: number; offset?: number};

export function mergeTextOutline(inferred: readonly TextOutlineItem[], original?: readonly NativeOutlineItem[]): TextOutlineItem[] {
  if (!original?.length) return [...inferred];
  const native = original.map(item => {
    const heading = inferred.find(h => h.section === item.section && (item.paragraph !== undefined
      ? h.paragraph === item.paragraph && (item.offset === undefined || h.offset === item.offset)
      : h.label.trim() === item.label.trim()));
    return {...item, paragraph: item.paragraph ?? heading?.paragraph ?? 0, offset: item.offset ?? heading?.offset ?? 0, level: Math.max(1, Math.min(6, item.level || 1))};
  });
  return [...native, ...inferred.filter(item => !native.some(n => n.section === item.section && n.paragraph === item.paragraph && n.offset === item.offset))]
    .sort((a,b) => a.section-b.section || a.paragraph-b.paragraph || a.offset-b.offset || a.level-b.level);
}
type StructureSection = {fenceStart?:string;unloaded?:boolean; n: number; title: string; text: string; structure?: StructureHint[]};

const missingText = '这一部分尚无可用文字。可切换原页阅读，或完成文字识别后重新打开。';

function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

/** Heading recognition is deliberately limited to short, standalone labels. */
function headingLevel(text: string): number | undefined {
  if (!text || text.length > 72 || /[。！？!?；;，,]/u.test(text)) return;
  const chapter = /^第[零〇一二三四五六七八九十百千万两\d]{1,14}([部篇卷章节回])(?:\s*[^。！？!?；;，,]{0,56})?$/u.exec(text);
  if (chapter) return /[部篇卷]/u.test(chapter[1]) ? 1 : chapter[1] === '节' ? 3 : 2;
  if (/^[一二三四五六七八九十百]{1,5}、\s*\S.{0,32}$/u.test(text)) return 3;
  if (/^[（(][一二三四五六七八九十百\d]{1,5}[）)]\s*\S.{0,32}$/u.test(text)) return 4;
  const decimal = /^(\d{1,3}(?:\.\d{1,3}){1,5})\s+\S.{0,40}$/u.exec(text);
  if (decimal && !/[。.！!？?]$/u.test(text)) return Math.min(6, decimal[1].split('.').length);
  if (/^(?:序言|前言|引言|导言|后记|结语|结论|致谢|参考文献|附录(?:\s*[A-Z一二三四五六七八九十\d])?)$/u.test(text)) return 1;
  if (/^(?:chapter|part|book)\s+(?:\d{1,4}|[ivxlcdm]{1,10})(?:\s*[:.\-–—]?\s+.{1,48})?$/iu.test(text)) return /^chapter/iu.test(text) ? 2 : 1;
}

function defaults(kind: TextKind, level?: number): Pick<StructuredTextBlock, 'fontScale' | 'spaceBefore' | 'spaceAfter' | 'indent'> {
  if (kind === 'heading') return {fontScale: level === 1 ? 1.5 : level === 2 ? 1.35 : 1.25, spaceBefore: 1.4, spaceAfter: .65, indent: false};
  if (kind === 'list') return {fontScale: 1, spaceBefore: 0, spaceAfter: .35, indent: false};
  if (kind === 'quote') return {fontScale: 1, spaceBefore: .4, spaceAfter: .65, indent: false};
  if (kind === 'code') return {fontScale: .9, spaceBefore: .15, spaceAfter: .15, indent: false};
  return {fontScale: 1, spaceBefore: 0, spaceAfter: .8, indent: false};
}

function outlineLabel(block: StructuredTextBlock): string {
  return block.text.slice(block.hiddenPrefix ?? 0).trim().replace(/\s+#+\s*$/u, '').trim();
}

/** A source heading can contain several canonical fragments from inline HTML. */
function appendHeadingOutline(blocks: readonly StructuredTextBlock[], start: number, end: number, target: TextOutlineItem[]): void {
  for (let index = start; index < end; index++) {
    const first = blocks[index];
    if (first.kind !== 'heading') continue;
    let label = outlineLabel(first);
    while (index + 1 < end) {
      const next = blocks[index + 1];
      if (next.kind !== 'heading' || next.group !== first.group || next.level !== first.level) break;
      if (label.length <= 100) {
        const part = outlineLabel(next);
        const inferredSpace = /[A-Za-z0-9\u00c0-\u024f,;:!?.)\]”’"']$/u.test(label) && /^[A-Za-z0-9\u00c0-\u024f(\[“‘"']/u.test(part) ? ' ' : '';
        label += (next.separator??inferredSpace) + part;
      }
      index++;
    }
    if (label && label.length <= 100) target.push({label, section: first.section, paragraph: first.paragraph, offset: first.hiddenPrefix ?? 0, level: first.level ?? 1});
  }
}

/**
 * Source blocks retain the old newline-based identity used by notes, search and
 * cursors. Groups describe visual paragraphs without changing any source text.
 * Spacing values are em; fontScale multiplies the reader's chosen base size.
 */
export function buildTextStructure(sections: readonly StructureSection[], title: string, format: string): {blocks: StructuredTextBlock[]; outline: TextOutlineItem[]} {
  if(format==='markdown')format='md';
  const blocks: StructuredTextBlock[] = [];
  const outline: TextOutlineItem[] = [];
  const firstText = sections[0]?.text.split(/\n+/).filter(Boolean)[0]?.trim();
  const firstTitle=format==='md'?firstText?.replace(/^#{1,6}\s+/u,'').replace(/\s+#+\s*$/u,'').trim():firstText;
  if (!sections[0]?.unloaded && (format === 'pdf' || firstTitle !== title.trim())) {
    const block: StructuredTextBlock = {section: 0, paragraph: -1, text: title, heading: true, kind: 'heading', level: 1, group: 'book-title', ...defaults('heading', 1), fontScale: 1.6, spaceBefore: 0, spaceAfter: 1.1};
    blocks.push(block);
    appendHeadingOutline(blocks, 0, blocks.length, outline);
  }
  let fence: {marker: string; length: number; group: string} | undefined;
  for (const section of sections) {
    if(section.unloaded)continue;
    const sectionOutline: TextOutlineItem[] = [];
    const hints = new Map((section.structure ?? []).map(hint => [hint.paragraph, hint]));
    // This matcher is exactly split(/\n+/).filter(Boolean), with source positions
    // retained so blank separators can prevent speculative PDF line joining.
    const matches = section.text.matchAll(/[^\n]+/g);
    let paragraph = 0;
    let previous: StructuredTextBlock | undefined;
    let previousEnd = 0;
    let previousHint: StructureHint | undefined;
    if(section.fenceStart)fence={marker:section.fenceStart[0],length:section.fenceStart.length,group:'continued:'+section.n};
    const sectionStart = blocks.length;
    for (const match of matches) {
      const text = match[0];
      const trimmed = text.trim();
      const hint = hints.get(paragraph);
      const blankBefore = !!previous && ((match.index - previousEnd) > 1 || !previous.text.trim());
      const group = `s${section.n}:p${paragraph}`;
      let kind: TextKind = 'paragraph';
      let level: number | undefined;
      let hiddenPrefix: number | undefined;
      let hidden: boolean | undefined;
      let codeGroup: string | undefined;
      if (format === 'md') {
        const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(text);
        if (fence) {
          kind = 'code';
          codeGroup = fence.group;
          if (delimiter && delimiter[1][0] === fence.marker && delimiter[1].length >= fence.length && !delimiter[2].trim()) {
            hidden = true;
            fence = undefined;
          }
        } else if (delimiter) {
          kind = 'code';
          hidden = true;
          fence = {marker: delimiter[1][0], length: delimiter[1].length, group};
          codeGroup = group;
        } else {
          const heading = /^ {0,3}(#{1,6})[\t ]+/u.exec(text);
          const list = /^ {0,3}(?:[-+*]|\d{1,9}[.)])[\t ]+/u.exec(text);
          const quote = /^ {0,3}(?:>[\t ]?)+/u.exec(text);
          if (heading) {kind = 'heading'; level = heading[1].length; hiddenPrefix = heading[0].length;}
          else if (list) {kind = 'list'; hiddenPrefix = list[0].length;}
          else if (quote) {kind = 'quote'; hiddenPrefix = quote[0].length;}
        }
      }
      if (kind === 'paragraph') {
        level = headingLevel(trimmed);
        if (level !== undefined) kind = 'heading';
        else if (/^(?:[-+*•·]|\d{1,9}[.)、])[\t ]+\S/u.test(trimmed)) kind = 'list';
        else if (/^>[\t ]?\S/u.test(trimmed)) kind = 'quote';
      }
      if (paragraph === 0 && section.n === sections[0]?.n && trimmed === title.trim() && format !== 'pdf') {kind = 'heading'; level = 1;}
      if (hint?.kind&&!codeGroup) kind = hint.kind;
      if (kind === 'heading') level = Math.round(bounded(hint?.level, level ?? 1, 1, 6));
      else level = undefined;
      const style = defaults(kind, level);
      const block: StructuredTextBlock = {section: section.n, paragraph, text, kind, level, group: codeGroup ?? group, ...style};
      if (kind === 'heading') block.heading = true;
      if (hiddenPrefix !== undefined) block.hiddenPrefix = hiddenPrefix;
      if (hidden) block.hidden = hidden;
      if(format==='pdf'){
        const rect=hint?.figure;
        if(rect?.length===4&&rect.every(value=>Number.isFinite(value)&&value>=0&&value<=1)&&rect[2]>.05&&rect[3]>.05)
          block.figure=rect;
        else if(trimmed.length<100&&/^(?:附?[图表]|Figure|Table|Fig\.)\s*[一二三四五六七八九十0-9]+[.﹣\-—：:\s]/iu.test(trimmed))
          block.figure=[0,0,1,1];
      }
      if (hint?.marker) block.marker = String(hint.marker).slice(0,16);
      if(hint?.separator!==undefined)block.separator=hint.separator==='\n'?'\n':hint.separator===' '?' ':'';
      if(hint?.align&&textAlignments.includes(hint.align))block.align=hint.align;
      for(const field of ['firstIndent','insetStart','insetEnd','lineScale','weight'] as const){
        const value=hint?.[field];
        if(value===undefined||!Number.isFinite(value))continue;
        block[field]=field==='lineScale'?bounded(value,1,.7,1.5):field==='weight'?Math.round(bounded(value,400,400,900)):bounded(value,0,0,4);
      }
      if(typeof hint?.italic==='boolean')block.italic=hint.italic;
      block.fontScale = bounded(hint?.fontScale, style.fontScale!, .8, 2.2);
      const extraBlankSpace=(format==='txt'||format==='md')&&previous?Math.min(1.6,Math.max(0,match.index-previousEnd-2)*.4):0;
      block.spaceBefore = bounded(hint?.spaceBefore, style.spaceBefore!+extraBlankSpace, 0, 6);
      block.spaceAfter = bounded(hint?.spaceAfter, style.spaceAfter!, 0, 6);
      block.indent = hint?.indent ?? (kind === 'paragraph' && /^(?:[\t\u3000][\t \u3000]*| {2,})\S/u.test(text));
      const explicitGroup = hint?.group !== undefined && hint.group.length > 0 && hint.group === previousHint?.group;
      const compatible = previous && previous.kind === kind && (kind !== 'heading' || explicitGroup && previous.level === level) && !!trimmed && !!previous.text.trim() && !blankBefore;
      if (compatible && previous && !block.figure&&!previous.figure) {
        const explicitJoin = explicitGroup || kind !== 'heading' && hint?.joinPrevious === true;
        const hardWrap = format === 'pdf' && kind === 'paragraph' && !block.indent &&
          previous.text.trim().length >= (/[\u3400-\u9fff]/u.test(previous.text) ? 12 : 20) &&
          !/[.!?。！？；;:：][”’"')）\]】]*$/u.test(previous.text.trim()) &&
          hint?.joinPrevious !== false && (!hint?.group || hint.group === previousHint?.group) &&
          (hint?.fontScale === undefined || Math.abs(block.fontScale! - previous.fontScale!) < .05);
        const markdownSoftLine = format === 'md' && kind === 'paragraph' && !block.indent &&
          !/(?: {2,}|\\)\r?$/u.test(previous.text) && hint?.joinPrevious !== false;
        if (explicitJoin || hardWrap || markdownSoftLine) {
          block.group = previous.group;
          // A fragment without its own style uses its original paragraph's style.
          if (hint?.fontScale === undefined) block.fontScale = previous.fontScale;
          if (hint?.indent === undefined) block.indent = previous.indent;
          for(const field of ['firstIndent','insetStart','insetEnd','lineScale'] as const)
            if(hint?.[field]===undefined)block[field]=previous[field];
          if(!hint?.align)block.align=previous.align;
        }
      }
      blocks.push(block);
      previous = block;
      previousHint = hint;
      previousEnd = match.index + text.length;
      paragraph++;
    }
    if(format==='md')enrichMarkdown(blocks,sectionStart);
    if(format==='txt'){
      for(let i=sectionStart;i<blocks.length;i++){
        const item=blocks[i];
        if(item.kind==='paragraph'&&item.text.trim().length>=24&&/[\u3400-\u9fff]/u.test(item.text)&&!hints.has(item.paragraph)){
          item.indent=true;
          item.spaceAfter=.42;
        }
      }
    }
    if (!paragraph) blocks.push({section: section.n, paragraph: 0, text: missingText, missing: true, kind: 'paragraph', group: `s${section.n}:missing`, ...defaults('paragraph')});
    appendHeadingOutline(blocks, sectionStart, blocks.length, sectionOutline);
    // EPUB section labels come from the source TOC even when its destination is
    // a body paragraph. Generated PDF page labels are not chapter headings.
    const label = section.title.trim();
    if (format === 'epub' && label && label.length <= 100 && paragraph && !sectionOutline.some(item => item.paragraph === 0 || item.label === label)) {
      const first = blocks[sectionStart];
      outline.push({label, section: section.n, paragraph: first.paragraph, offset: first.hiddenPrefix ?? 0, level: first.kind === 'heading' ? first.level ?? 1 : 1});
    }
    for (const item of sectionOutline) outline.push(item);
  }
  return {blocks, outline};
}
