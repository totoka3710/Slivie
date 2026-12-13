import path from 'node:path';

export interface XmlNode {
  tag: string;       // Full tag e.g. 'p:sp'
  prefix: string;    // Namespace prefix e.g. 'p' or ''
  localName: string; // Unprefixed tag e.g. 'sp'
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export interface OoxmlRelationship {
  id: string;
  type: string;
  target: string;
  resolvedPath: string;
  targetMode?: string;
}

const SUPPORTED_MC_REQUIRES = new Set([
  'p14',
  'p15',
  'p159',
  'a14',
  'a16',
  'asvg',
  'c14',
  'c15',
  'c16r2',
  'dgm14',
  'dsp',
  'm',
]);

export function decodeXmlEntities(raw: string): string {
  if (!raw || !raw.includes('&')) return raw;
  return raw.replace(
    /&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g,
    (full, entity: string) => {
      switch (entity) {
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'amp':
          return '&';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const cp = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
          }
          if (entity.startsWith('#')) {
            const cp = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
          }
          return full;
        }
      }
    },
  );
}

function splitTagName(tag: string): { prefix: string; localName: string } {
  const colonIdx = tag.indexOf(':');
  if (colonIdx < 0) {
    return { prefix: '', localName: tag };
  }
  return {
    prefix: tag.slice(0, colonIdx),
    localName: tag.slice(colonIdx + 1),
  };
}

function parseAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!attrSource) return attrs;
  const attrRegex = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrSource)) !== null) {
    const key = match[1];
    const val = match[2] !== undefined ? match[2] : (match[3] ?? '');
    attrs[key] = decodeXmlEntities(val);
  }
  return attrs;
}

/**
 * Order-preserving XML parser tailored for ECMA-376 OOXML documents.
 * Preserves exact child element interleaving (critical for `<p:spTree>` Z-order,
 * `<a:p><a:r>` text runs, `<a:custGeom>` path commands, and `<p:timing>` sequences)
 * and resolves `<mc:AlternateContent>` per ECMA-376 Part 3 Markup Compatibility.
 */
export function parseXml(xmlText: string, resolveAlternateContent = true): XmlNode {
  const root: XmlNode = {
    tag: '#document',
    prefix: '',
    localName: '#document',
    attrs: {},
    children: [],
    text: '',
  };

  if (!xmlText) return root;

  const stack: XmlNode[] = [root];
  const len = xmlText.length;
  let pos = 0;

  // Strip UTF-8 BOM if present
  if (xmlText.charCodeAt(0) === 0xfeff) {
    pos = 1;
  }

  while (pos < len) {
    const lt = xmlText.indexOf('<', pos);
    if (lt < 0) {
      const tail = xmlText.slice(pos);
      if (tail) {
        const top = stack[stack.length - 1];
        if (top.localName === 't' || tail.trim().length > 0) {
          top.text += decodeXmlEntities(tail);
        }
      }
      break;
    }

    if (lt > pos) {
      const textChunk = xmlText.slice(pos, lt);
      const top = stack[stack.length - 1];
      // Preserve exact whitespace inside <a:t>, <m:t>, <c:v> text value elements
      if (
        top.localName === 't' ||
        top.localName === 'v' ||
        textChunk.trim().length > 0
      ) {
        top.text += decodeXmlEntities(textChunk);
      }
    }

    // Comment <!-- ... -->
    if (xmlText.startsWith('<!--', lt)) {
      const endComment = xmlText.indexOf('-->', lt + 4);
      pos = endComment < 0 ? len : endComment + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xmlText.startsWith('<![CDATA[', lt)) {
      const endCdata = xmlText.indexOf(']]>', lt + 9);
      const cdataBody =
        endCdata < 0 ? xmlText.slice(lt + 9) : xmlText.slice(lt + 9, endCdata);
      stack[stack.length - 1].text += cdataBody;
      pos = endCdata < 0 ? len : endCdata + 3;
      continue;
    }

    // Processing instruction <? ... ?> or <!DOCTYPE ...>
    const nextCh = xmlText[lt + 1];
    if (nextCh === '?' || nextCh === '!') {
      const gt = xmlText.indexOf('>', lt + 2);
      pos = gt < 0 ? len : gt + 1;
      continue;
    }

    // Closing tag </tag>
    if (nextCh === '/') {
      const gt = xmlText.indexOf('>', lt + 2);
      const closeTag =
        gt < 0
          ? xmlText.slice(lt + 2).trim()
          : xmlText.slice(lt + 2, gt).trim();
      if (stack.length > 1) {
        if (stack[stack.length - 1].tag === closeTag) {
          stack.pop();
        } else {
          for (let i = stack.length - 1; i >= 1; i--) {
            if (stack[i].tag === closeTag) {
              stack.length = i;
              break;
            }
          }
        }
      }
      pos = gt < 0 ? len : gt + 1;
      continue;
    }

    // Opening or self-closing tag (handle '>' inside quoted attributes safely)
    let gt = lt + 1;
    let quote: string | null = null;
    while (gt < len) {
      const c = xmlText[gt];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === '>') {
        break;
      }
      gt++;
    }
    if (gt >= len) break;

    let rawInside = xmlText.slice(lt + 1, gt);
    let selfClosing = false;
    if (rawInside.endsWith('/')) {
      selfClosing = true;
      rawInside = rawInside.slice(0, -1);
    }

    const wsMatch = /\s/.exec(rawInside);
    const tag = wsMatch ? rawInside.slice(0, wsMatch.index) : rawInside.trim();
    const attrPart = wsMatch ? rawInside.slice(wsMatch.index + 1) : '';
    const { prefix, localName } = splitTagName(tag);

    const node: XmlNode = {
      tag,
      prefix,
      localName,
      attrs: parseAttributes(attrPart),
      children: [],
      text: '',
    };

    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
    pos = gt + 1;
  }

  if (resolveAlternateContent) {
    unwrapAlternateContentInPlace(root);
  }

  return root;
}

function unwrapAlternateContentInPlace(node: XmlNode): void {
  if (node.children.length === 0) return;

  const flattened: XmlNode[] = [];
  for (const child of node.children) {
    if (child.localName === 'AlternateContent') {
      let chosenBranch: XmlNode | null = null;
      let fallbackBranch: XmlNode | null = null;

      for (const branch of child.children) {
        if (branch.localName === 'Choice' && !chosenBranch) {
          const reqRaw = branch.attrs['Requires'] ?? '';
          const reqTokens = reqRaw.split(/\s+/).filter(Boolean);
          const allSupported =
            reqTokens.length > 0 &&
            reqTokens.every((tok) => SUPPORTED_MC_REQUIRES.has(tok));
          if (allSupported) {
            chosenBranch = branch;
          }
        } else if (branch.localName === 'Fallback' && !fallbackBranch) {
          fallbackBranch = branch;
        }
      }

      const active = chosenBranch ?? fallbackBranch;
      if (active) {
        unwrapAlternateContentInPlace(active);
        for (const promoted of active.children) {
          flattened.push(promoted);
        }
      }
    } else {
      unwrapAlternateContentInPlace(child);
      flattened.push(child);
    }
  }

  node.children = flattened;
}

// ============================================================================
// XML Query & Attribute Helpers
// ============================================================================

export function findChild(
  node: XmlNode | null | undefined,
  localName: string,
): XmlNode | undefined {
  if (!node) return undefined;
  for (const c of node.children) {
    if (c.localName === localName) return c;
  }
  return undefined;
}

export function findChildren(
  node: XmlNode | null | undefined,
  localName: string,
): XmlNode[] {
  if (!node) return [];
  const out: XmlNode[] = [];
  for (const c of node.children) {
    if (c.localName === localName) out.push(c);
  }
  return out;
}

export function findDescendant(
  node: XmlNode | null | undefined,
  localName: string,
): XmlNode | undefined {
  if (!node) return undefined;
  for (const c of node.children) {
    if (c.localName === localName) return c;
    const found = findDescendant(c, localName);
    if (found) return found;
  }
  return undefined;
}

export function findDescendants(
  node: XmlNode | null | undefined,
  localName: string,
  acc: XmlNode[] = [],
): XmlNode[] {
  if (!node) return acc;
  for (const c of node.children) {
    if (c.localName === localName) {
      acc.push(c);
    }
    findDescendants(c, localName, acc);
  }
  return acc;
}

export function getAttr(
  node: XmlNode | null | undefined,
  nameOrLocal: string,
): string | undefined {
  if (!node) return undefined;
  if (nameOrLocal in node.attrs) {
    return node.attrs[nameOrLocal];
  }
  const suffix = `:${nameOrLocal}`;
  for (const [k, v] of Object.entries(node.attrs)) {
    if (k === nameOrLocal || k.endsWith(suffix)) {
      return v;
    }
  }
  return undefined;
}

export function getIntAttr(
  node: XmlNode | null | undefined,
  nameOrLocal: string,
  fallback = 0,
): number {
  const raw = getAttr(node, nameOrLocal);
  if (raw === undefined) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function getFloatAttr(
  node: XmlNode | null | undefined,
  nameOrLocal: string,
  fallback = 0,
): number {
  const raw = getAttr(node, nameOrLocal);
  if (raw === undefined) return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function getBoolAttr(
  node: XmlNode | null | undefined,
  nameOrLocal: string,
  defaultValue = false,
): boolean {
  const raw = getAttr(node, nameOrLocal);
  if (raw === undefined) return defaultValue;
  const lower = raw.trim().toLowerCase();
  if (lower === '1' || lower === 'true' || lower === 't' || lower === 'on') {
    return true;
  }
  if (lower === '0' || lower === 'false' || lower === 'f' || lower === 'off') {
    return false;
  }
  return defaultValue;
}

// ============================================================================
// OOXML Package Path & .rels Resolution
// ============================================================================

export function getRelsPathForPart(partZipPath: string): string {
  const normalized = partZipPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const dir = path.posix.dirname(normalized);
  const base = path.posix.basename(normalized);
  return dir === '.' ? `_rels/${base}.rels` : `${dir}/_rels/${base}.rels`;
}

export function resolveOoxmlTargetPath(
  ownerPartZipPath: string,
  target: string,
): string {
  if (!target) return '';
  if (
    target.startsWith('http://') ||
    target.startsWith('https://') ||
    target.startsWith('mailto:')
  ) {
    return target;
  }
  const cleanTarget = target.replace(/\\/g, '/');
  if (cleanTarget.startsWith('/')) {
    return path.posix.normalize(cleanTarget.slice(1));
  }
  const baseDir = path.posix.dirname(
    ownerPartZipPath.replace(/\\/g, '/').replace(/^\/+/, ''),
  );
  return path.posix.normalize(
    baseDir === '.' ? cleanTarget : `${baseDir}/${cleanTarget}`,
  );
}

export function parseRelationshipsXml(
  ownerPartZipPath: string,
  relsXmlText: string | undefined,
): Map<string, OoxmlRelationship> {
  const map = new Map<string, OoxmlRelationship>();
  if (!relsXmlText) return map;
  const doc = parseXml(relsXmlText, false);
  const relsNode = findChild(doc, 'Relationships') ?? doc;
  for (const rel of findChildren(relsNode, 'Relationship')) {
    const id = rel.attrs['Id'];
    const type = rel.attrs['Type'] ?? '';
    const target = rel.attrs['Target'] ?? '';
    const targetMode = rel.attrs['TargetMode'];
    if (!id) continue;
    const resolvedPath =
      targetMode === 'External'
        ? target
        : resolveOoxmlTargetPath(ownerPartZipPath, target);
    map.set(id, {
      id,
      type,
      target,
      resolvedPath,
      targetMode,
    });
  }
  return map;
}
