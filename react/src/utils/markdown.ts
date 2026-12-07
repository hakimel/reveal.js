import type { HTMLAttributes } from 'react';
import { Marked } from 'marked';
import { markedSmartypants } from 'marked-smartypants';
import type { MarkdownOptions } from '../types';

export const DEFAULT_SLIDE_SEPARATOR = '\r?\n---\r?\n';
export const DEFAULT_VERTICAL_SEPARATOR = null;
export const DEFAULT_NOTES_SEPARATOR = '^\\s*notes?:';
export const DEFAULT_ELEMENT_ATTRIBUTES_SEPARATOR = '\\.element\\s*?(.+?)$';
export const DEFAULT_SLIDE_ATTRIBUTES_SEPARATOR = '\\.slide:\\s*?(\\S.+?)$';

const CODE_LINE_NUMBER_REGEX = /\[\s*((\d*):)?\s*([\s\d,|-]*)\]/;

const HTML_ESCAPE_MAP: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
};

type MarkdownLeaf = {
	key: string;
	html: string;
};

export type MarkdownRenderNode =
	| {
			type: 'slide';
			key: string;
			slide: MarkdownLeaf;
	  }
	| {
			type: 'stack';
			key: string;
			slides: MarkdownLeaf[];
	  };

export function normalizeMarkdownSource(markdown: string) {
	const leadingWhitespace = markdown.match(/^\n?(\s*)/)?.[1].length ?? 0;
	const leadingTabs = markdown.match(/^\n?(\t*)/)?.[1].length ?? 0;

	if (leadingTabs > 0) {
		return markdown.replace(new RegExp(`\\n?\\t{${leadingTabs}}(.*)`, 'g'), (_match, line) => {
			return `\n${line}`;
		});
	}

	if (leadingWhitespace > 1) {
		return markdown.replace(new RegExp(`\\n? {${leadingWhitespace}}(.*)`, 'g'), (_match, line) => {
			return `\n${line}`;
		});
	}

	return markdown;
}

function escapeForHTML(input: string) {
	return input.replace(/([&<>'"])/g, (char) => HTML_ESCAPE_MAP[char]);
}

// Math spans ($...$, $$...$$, \(...\), \[...\]) must reach the
// math plugin untouched. Marked would otherwise strip the
// backslashes that LaTeX needs, so that $\,1\mathrm{J}$ comes
// out as a comma (#3813), $\{ x \}$ comes out as { x } (#3809)
// and \\ line breaks in aligned blocks collapse to a single
// backslash. This mirrors the core markdown plugin: extract
// math spans before parsing and restore them afterwards, so
// marked only ever sees an inert word.
const MATH_PLACEHOLDER_PREFIX = 'RevealMathPlaceholder';

function isEscaped(text: string, index: number): boolean {
	let backslashes = 0;
	for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) backslashes++;
	return backslashes % 2 === 1;
}

type ExtractedMath = {
	text: string;
	mathSpans: string[];
	placeholderBase: string;
};

function extractMathSpans(markdown: string): ExtractedMath {
	let placeholderBase = MATH_PLACEHOLDER_PREFIX;
	while (markdown.includes(placeholderBase)) placeholderBase += 'X';

	const mathSpans: string[] = [];
	let output = '';
	let i = 0;
	const length = markdown.length;

	let fenceChar: string | null = null;
	let fenceLength = 0;
	let codeSpanTicks = 0;

	const atLineStart = (index: number) => index === 0 || markdown[index - 1] === '\n';

	const runLength = (index: number, char: string) => {
		let end = index;
		while (end < length && markdown[end] === char) end++;
		return end - index;
	};

	// Tries to extract a math span starting at `index` using the
	// given delimiters. `singleLine` restricts the span to one
	// line (inline math). Returns the index just past the span,
	// or -1 when there is no valid span here.
	const tryMath = (index: number, left: string, right: string, singleLine: boolean): number => {
		if (isEscaped(markdown, index)) return -1;
		const contentStart = index + left.length;
		let close = -1;
		let searchFrom = contentStart;
		while (true) {
			const found = markdown.indexOf(right, searchFrom);
			if (found === -1) return -1;
			if (singleLine && markdown.slice(contentStart, found).includes('\n')) return -1;
			if (isEscaped(markdown, found)) {
				searchFrom = found + right.length;
				continue;
			}
			close = found;
			break;
		}
		const content = markdown.slice(contentStart, close);
		if (content.trim().length === 0) return -1;
		// Inline math must not start/end with whitespace and its
		// closing $ must not be followed by a digit, so that
		// prices like "$5 and $10" are not mistaken for math
		if (singleLine) {
			if (/^\s|\s$/.test(content)) return -1;
			if (/\d/.test(markdown[close + right.length] || '')) return -1;
		}
		const placeholder = placeholderBase + mathSpans.length + 'X';
		mathSpans.push(markdown.slice(index, close + right.length));
		output += placeholder;
		return close + right.length;
	};

	while (i < length) {
		// Fenced code blocks: copy whole lines verbatim, tracking
		// open/close fences so math inside code stays literal
		if (atLineStart(i) && codeSpanTicks === 0) {
			let j = i;
			while (j < length && markdown[j] === ' ' && j - i < 4) j++;
			const char = markdown[j];
			if (char === '`' || char === '~') {
				const ticks = runLength(j, char);
				if (ticks >= 3) {
					if (fenceChar === null) {
						fenceChar = char;
						fenceLength = ticks;
					} else if (char === fenceChar && ticks >= fenceLength) {
						fenceChar = null;
						fenceLength = 0;
					}
					const lineEnd = markdown.indexOf('\n', j);
					const end = lineEnd === -1 ? length : lineEnd + 1;
					output += markdown.slice(i, end);
					i = end;
					continue;
				}
			}
			if (fenceChar !== null) {
				const lineEnd = markdown.indexOf('\n', i);
				const end = lineEnd === -1 ? length : lineEnd + 1;
				output += markdown.slice(i, end);
				i = end;
				continue;
			}
		}

		if (fenceChar !== null) {
			output += markdown[i];
			i++;
			continue;
		}

		// Inline code spans: copy verbatim until the matching
		// run of backticks closes the span
		if (markdown[i] === '`') {
			const ticks = runLength(i, '`');
			if (codeSpanTicks === 0) {
				codeSpanTicks = ticks;
			} else if (ticks === codeSpanTicks) {
				codeSpanTicks = 0;
			}
			output += markdown.slice(i, i + ticks);
			i += ticks;
			continue;
		}

		if (codeSpanTicks !== 0) {
			output += markdown[i];
			i++;
			continue;
		}

		// Display math first ($$ has to come before $)
		if (markdown.startsWith('$$', i)) {
			const next = tryMath(i, '$$', '$$', false);
			if (next !== -1) {
				i = next;
				continue;
			}
		} else if (markdown.startsWith('\\[', i)) {
			const next = tryMath(i, '\\[', '\\]', false);
			if (next !== -1) {
				i = next;
				continue;
			}
		} else if (markdown.startsWith('\\(', i)) {
			const next = tryMath(i, '\\(', '\\)', false);
			if (next !== -1) {
				i = next;
				continue;
			}
		} else if (markdown[i] === '$') {
			const next = tryMath(i, '$', '$', true);
			if (next !== -1) {
				i = next;
				continue;
			}
		}

		output += markdown[i];
		i++;
	}

	return { text: output, mathSpans, placeholderBase };
}

function restoreMathSpans(html: string, mathSpans: string[], placeholderBase: string): string {
	let result = html;
	mathSpans.forEach((math, index) => {
		const placeholder = placeholderBase + index + 'X';
		result = result.split(placeholder).join(escapeForHTML(math));
	});
	return result;
}

export function parseMarkdownPreservingMath(markdown: string, markedInstance: Marked): string {
	const { text, mathSpans, placeholderBase } = extractMathSpans(markdown);
	const html = ensureParsedMarkdown(markedInstance.parse(text));
	return restoreMathSpans(html, mathSpans, placeholderBase);
}

export function createMarkedInstance(options: MarkdownOptions = {}) {
	const { renderer: customRenderer, animateLists, smartypants, ...markedOptions } = options;

	const renderer =
		customRenderer ||
		({
			code({ text, lang }: { text: string; lang?: string }) {
				let language = lang || '';
				let lineNumberOffset = '';
				let lineNumbers = '';

				if (CODE_LINE_NUMBER_REGEX.test(language)) {
					const lineNumberOffsetMatch = language.match(CODE_LINE_NUMBER_REGEX)?.[2];
					if (lineNumberOffsetMatch) {
						lineNumberOffset = `data-ln-start-from="${lineNumberOffsetMatch.trim()}"`;
					}

					lineNumbers = language.match(CODE_LINE_NUMBER_REGEX)?.[3]?.trim() || '';
					lineNumbers = `data-line-numbers="${lineNumbers}"`;
					language = language.replace(CODE_LINE_NUMBER_REGEX, '').trim();
				}

				text = escapeForHTML(text);

				return `<pre><code ${lineNumbers} ${lineNumberOffset} class="${language}">${text}</code></pre>`;
			},
		} satisfies Record<string, unknown>);

	if (animateLists === true && !customRenderer) {
		(renderer as { listitem?: (this: any, token: any) => string }).listitem = function (
			this: { parser: { parseInline(tokens: unknown[]): string } },
			token: { tokens?: unknown[]; text?: string }
		) {
			const text = token.tokens ? this.parser.parseInline(token.tokens) : token.text || '';
			return `<li class="fragment">${text}</li>`;
		};
	}

	const markedInstance = new Marked();
	markedInstance.use({ renderer, ...markedOptions });

	if (smartypants) {
		markedInstance.use(markedSmartypants());
	}

	return markedInstance;
}

function ensureParsedMarkdown(result: string | Promise<string>) {
	if (typeof result === 'string') return result;

	throw new Error(
		'Async markdown parsing is not supported here because Reveal markdown parsing is synchronous.'
	);
}

function createSlideHtml(markdown: string, markedInstance: Marked, notesSeparator: string) {
	const notesMatch = markdown.split(new RegExp(notesSeparator, 'mgi'));
	let slideMarkdown = markdown;
	let notesHtml = '';

	if (notesMatch.length === 2) {
		slideMarkdown = notesMatch[0];
		notesHtml = `<aside class="notes">${parseMarkdownPreservingMath(notesMatch[1].trim(), markedInstance)}</aside>`;
	}

	return `${parseMarkdownPreservingMath(slideMarkdown, markedInstance)}${notesHtml}`;
}

export function buildMarkdownNodes(
	markdown: string,
	markedInstance: Marked,
	separator: string,
	verticalSeparator: string | null,
	notesSeparator: string
): MarkdownRenderNode[] {
	const separatorRegex = new RegExp(
		separator + (verticalSeparator ? `|${verticalSeparator}` : ''),
		'mg'
	);
	const horizontalSeparatorRegex = new RegExp(separator);

	let matches: RegExpExecArray | null;
	let lastIndex = 0;
	let isHorizontal = true;
	let wasHorizontal = true;
	const sectionStack: Array<string | string[]> = [];

	// This mirrors the core plugin's slidify pass so that horizontal and vertical
	// separators produce the exact same section nesting as reveal.js markdown does.
	while ((matches = separatorRegex.exec(markdown))) {
		isHorizontal = horizontalSeparatorRegex.test(matches[0]);

		if (!isHorizontal && wasHorizontal) {
			sectionStack.push([]);
		}

		const content = markdown.substring(lastIndex, matches.index);

		if (isHorizontal && wasHorizontal) {
			sectionStack.push(content);
		} else {
			(sectionStack[sectionStack.length - 1] as string[]).push(content);
		}

		lastIndex = separatorRegex.lastIndex;
		wasHorizontal = isHorizontal;
	}

	(wasHorizontal ? sectionStack : (sectionStack[sectionStack.length - 1] as string[])).push(
		markdown.substring(lastIndex)
	);

	return sectionStack.map((entry, horizontalIndex) => {
		if (Array.isArray(entry)) {
			return {
				type: 'stack' as const,
				key: `h${horizontalIndex}`,
				slides: entry.map((slideMarkdown, verticalIndex) => ({
					key: `h${horizontalIndex}-v${verticalIndex}`,
					html: createSlideHtml(slideMarkdown, markedInstance, notesSeparator),
				})),
			};
		}

		return {
			type: 'slide' as const,
			key: `h${horizontalIndex}`,
			slide: {
				key: `h${horizontalIndex}`,
				html: createSlideHtml(entry, markedInstance, notesSeparator),
			},
		};
	});
}

function addAttributeInElement(node: ChildNode, elementTarget: Element | null, separator: string) {
	if (!elementTarget || node.nodeType !== Node.COMMENT_NODE || node.nodeValue == null) {
		return false;
	}

	const markdownClassesInElementsRegex = new RegExp(separator, 'mg');
	const markdownClassRegex = new RegExp('([^"= ]+?)="([^"]+?)"|(data-[^"= ]+?)(?=[" ])', 'mg');
	let nodeValue = node.nodeValue;
	const matches = markdownClassesInElementsRegex.exec(nodeValue);

	if (!matches) return false;

	const classes = matches[1];
	nodeValue =
		nodeValue.substring(0, matches.index) +
		nodeValue.substring(markdownClassesInElementsRegex.lastIndex);
	node.nodeValue = nodeValue;

	let matchesClass: RegExpExecArray | null;
	while ((matchesClass = markdownClassRegex.exec(classes))) {
		if (matchesClass[2]) {
			elementTarget.setAttribute(matchesClass[1], matchesClass[2]);
		} else {
			elementTarget.setAttribute(matchesClass[3], '');
		}
	}

	return true;
}

export function addAttributes(
	section: HTMLElement,
	element: ChildNode | HTMLElement,
	previousElement: Element | null,
	separatorElementAttributes: string,
	separatorSectionAttributes: string
) {
	if ('childNodes' in element && element.childNodes.length > 0) {
		let previousParentElement: Element | null =
			element instanceof Element ? element : previousElement;

		for (let index = 0; index < element.childNodes.length; index += 1) {
			const childElement = element.childNodes[index];

			if (index > 0) {
				let previousIndex = index - 1;
				while (previousIndex >= 0) {
					const previousChildElement = element.childNodes[previousIndex];
					if (
						typeof (previousChildElement as Element).setAttribute === 'function' &&
						(previousChildElement as Element).tagName !== 'BR'
					) {
						previousParentElement = previousChildElement as Element;
						break;
					}
					previousIndex -= 1;
				}
			}

			let parentSection = section;
			if ((childElement as Element).nodeName === 'SECTION') {
				parentSection = childElement as HTMLElement;
				previousParentElement = childElement as Element;
			}

			if (
				typeof (childElement as Element).setAttribute === 'function' ||
				childElement.nodeType === Node.COMMENT_NODE
			) {
				addAttributes(
					parentSection,
					childElement as ChildNode | HTMLElement,
					previousParentElement,
					separatorElementAttributes,
					separatorSectionAttributes
				);
			}
		}
	}

	if (element.nodeType !== Node.COMMENT_NODE) return;

	let targetElement = previousElement;
	if (targetElement && (targetElement.tagName === 'UL' || targetElement.tagName === 'OL')) {
		targetElement = targetElement.lastElementChild || targetElement;
	}

	if (addAttributeInElement(element, targetElement, separatorElementAttributes) === false) {
		addAttributeInElement(element, section, separatorSectionAttributes);
	}
}

export function hashString(input: string) {
	let hash = 5381;

	for (let index = 0; index < input.length; index += 1) {
		hash = (hash * 33) ^ input.charCodeAt(index);
	}

	return (hash >>> 0).toString(36);
}

function serializeSignatureValue(value: unknown): unknown {
	if (
		value == null ||
		typeof value === 'string' ||
		typeof value === 'number' ||
		typeof value === 'boolean'
	) {
		return value;
	}

	if (Array.isArray(value)) {
		return value.map(serializeSignatureValue);
	}

	if (typeof value === 'object') {
		return Object.entries(value as Record<string, unknown>)
			.filter(([, entryValue]) => entryValue !== undefined && typeof entryValue !== 'function')
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([key, entryValue]) => [key, serializeSignatureValue(entryValue)]);
	}

	return String(value);
}

export function getSectionPropsSignature(attributes: HTMLAttributes<HTMLElement>) {
	return JSON.stringify(
		Object.entries(attributes)
			.filter(([, value]) => value !== undefined && typeof value !== 'function')
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([key, value]) => [key, serializeSignatureValue(value)])
	);
}

export function getErrorMessage(error: unknown) {
	if (error instanceof Error && error.message) return error.message;
	return String(error);
}
