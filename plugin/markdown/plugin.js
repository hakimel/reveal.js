/*!
 * The reveal.js markdown plugin. Handles parsing of
 * markdown inside of presentations as well as loading
 * of external markdown documents.
 */

import { Marked } from 'marked';
import { markedSmartypants } from 'marked-smartypants';

const DEFAULT_SLIDE_SEPARATOR = '\r?\n---\r?\n',
	  DEFAULT_VERTICAL_SEPARATOR = null,
	  DEFAULT_NOTES_SEPARATOR = '^\s*notes?:',
	  DEFAULT_ELEMENT_ATTRIBUTES_SEPARATOR = '\\\.element\\\s*?(.+?)$',
	  DEFAULT_SLIDE_ATTRIBUTES_SEPARATOR = '\\\.slide:\\\s*?(\\\S.+?)$';

const SCRIPT_END_PLACEHOLDER = '__SCRIPT_END__';

// Math spans ($...$, $$...$$, \(...\), \[...\]) must reach the
// math plugin untouched. Marked would otherwise strip the
// backslashes that LaTeX needs, so that $\,1\mathrm{J}$ comes
// out as a comma (#3813), $\{ x \}$ comes out as { x } (#3809)
// and \\ line breaks in aligned blocks collapse to a single
// backslash. Extract math spans before parsing and restore
// them afterwards, so marked only ever sees an inert word.
const MATH_PLACEHOLDER_PREFIX = 'RevealMathPlaceholder';

/**
 * True when the character at `index` is escaped by an odd
 * number of preceding backslashes.
 */
function isEscaped( text, index ) {

	let backslashes = 0;
	for( let i = index - 1; i >= 0 && text[i] === '\\'; i-- ) backslashes++;
	return backslashes % 2 === 1;

}

/**
 * Pulls math spans out of a markdown string, replacing each
 * with a placeholder word that marked passes through
 * unchanged. Math inside fenced code blocks and inline code
 * spans is left alone so it keeps rendering as literal code.
 * Returns the redacted text, the extracted spans in order and
 * the placeholder prefix used (chosen to not occur in the input).
 */
function extractMathSpans( markdown ) {

	let placeholderBase = MATH_PLACEHOLDER_PREFIX;
	while( markdown.includes( placeholderBase ) ) placeholderBase += 'X';

	const mathSpans = [];
	let output = '';
	let i = 0;
	const length = markdown.length;

	let fenceChar = null,
		fenceLength = 0,
		codeSpanTicks = 0;

	const atLineStart = index => index === 0 || markdown[index - 1] === '\n';

	// Returns the length of the run of `char` starting at `index`
	const runLength = ( index, char ) => {
		let end = index;
		while( end < length && markdown[end] === char ) end++;
		return end - index;
	};

	// Tries to extract a math span starting at `index` using the
	// given delimiters. `singleLine` restricts the span to one
	// line (inline math). Returns the index just past the span,
	// or -1 when there is no valid span here.
	const tryMath = ( index, left, right, singleLine ) => {
		if( isEscaped( markdown, index ) ) return -1;
		const contentStart = index + left.length;
		let close = -1;
		let searchFrom = contentStart;
		while( true ) {
			const found = markdown.indexOf( right, searchFrom );
			if( found === -1 ) return -1;
			if( singleLine && markdown.slice( contentStart, found ).includes( '\n' ) ) return -1;
			if( isEscaped( markdown, found ) ) {
				searchFrom = found + right.length;
				continue;
			}
			close = found;
			break;
		}
		const content = markdown.slice( contentStart, close );
		if( content.trim().length === 0 ) return -1;
		// Inline math must not start/end with whitespace and its
		// closing $ must not be followed by a digit, so that
		// prices like "$5 and $10" are not mistaken for math
		if( singleLine ) {
			if( /^\s|\s$/.test( content ) ) return -1;
			if( /\d/.test( markdown[close + right.length] || '' ) ) return -1;
		}
		const placeholder = placeholderBase + mathSpans.length + 'X';
		mathSpans.push( markdown.slice( index, close + right.length ) );
		output += placeholder;
		return close + right.length;
	};

	while( i < length ) {

		// Fenced code blocks: copy whole lines verbatim, tracking
		// open/close fences so math inside code stays literal
		if( atLineStart( i ) && codeSpanTicks === 0 ) {
			let j = i;
			while( j < length && markdown[j] === ' ' && j - i < 4 ) j++;
			const char = markdown[j];
			if( ( char === '`' || char === '~' ) ) {
				const ticks = runLength( j, char );
				if( ticks >= 3 ) {
					if( fenceChar === null ) {
						fenceChar = char;
						fenceLength = ticks;
					}
					else if( char === fenceChar && ticks >= fenceLength ) {
						fenceChar = null;
						fenceLength = 0;
					}
					const lineEnd = markdown.indexOf( '\n', j );
					const end = lineEnd === -1 ? length : lineEnd + 1;
					output += markdown.slice( i, end );
					i = end;
					continue;
				}
			}
			if( fenceChar !== null ) {
				const lineEnd = markdown.indexOf( '\n', i );
				const end = lineEnd === -1 ? length : lineEnd + 1;
				output += markdown.slice( i, end );
				i = end;
				continue;
			}
		}

		if( fenceChar !== null ) {
			output += markdown[i];
			i++;
			continue;
		}

		// Inline code spans: copy verbatim until the matching
		// run of backticks closes the span
		if( markdown[i] === '`' ) {
			const ticks = runLength( i, '`' );
			if( codeSpanTicks === 0 ) {
				codeSpanTicks = ticks;
			}
			else if( ticks === codeSpanTicks ) {
				codeSpanTicks = 0;
			}
			output += markdown.slice( i, i + ticks );
			i += ticks;
			continue;
		}

		if( codeSpanTicks !== 0 ) {
			output += markdown[i];
			i++;
			continue;
		}

		// Display math first ($$ has to come before $)
		if( markdown.startsWith( '$$', i ) ) {
			const next = tryMath( i, '$$', '$$', false );
			if( next !== -1 ) {
				i = next;
				continue;
			}
		}
		else if( markdown.startsWith( '\\[', i ) ) {
			const next = tryMath( i, '\\[', '\\]', false );
			if( next !== -1 ) {
				i = next;
				continue;
			}
		}
		else if( markdown.startsWith( '\\(', i ) ) {
			const next = tryMath( i, '\\(', '\\)', false );
			if( next !== -1 ) {
				i = next;
				continue;
			}
		}
		else if( markdown[i] === '$' ) {
			const next = tryMath( i, '$', '$', true );
			if( next !== -1 ) {
				i = next;
				continue;
			}
		}

		output += markdown[i];
		i++;

	}

	return { text: output, mathSpans, placeholderBase };

}

/**
 * Puts the math spans extracted by extractMathSpans back
 * into parsed HTML. The spans are HTML-escaped so that
 * characters like < and & survive the innerHTML round trip
 * and still reach the math plugin as the original text.
 */
function restoreMathSpans( html, mathSpans, placeholderBase ) {

	let result = html;
	mathSpans.forEach( ( math, index ) => {
		const placeholder = placeholderBase + index + 'X';
		const escaped = math.replace( /([&<>'"])/g, char => HTML_ESCAPE_MAP[char] );
		result = result.split( placeholder ).join( escaped );
	} );
	return result;

}

// match an optional line number offset and highlight line numbers
// [<line numbers>] or [<offset>: <line numbers>]
const CODE_LINE_NUMBER_REGEX = /\[\s*((\d*):)?\s*([\s\d,|-]*)\]/;

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

const Plugin = () => {

	// The reveal.js instance this plugin is attached to
	let deck;
	let markedInstance = null;

	/**
	 * Retrieves the markdown contents of a slide section
	 * element. Normalizes leading tabs/whitespace.
	 */
	function getMarkdownFromSlide( section ) {

		// look for a <script> or <textarea data-template> wrapper
		const template = section.querySelector( '[data-template]' ) || section.querySelector( 'script' );

		// strip leading whitespace so it isn't evaluated as code
		let text = ( template || section ).textContent;

		// restore script end tags
		text = text.replace( new RegExp( SCRIPT_END_PLACEHOLDER, 'g' ), '</script>' );

		const leadingWs = text.match( /^\n?(\s*)/ )[1].length,
			leadingTabs = text.match( /^\n?(\t*)/ )[1].length;

		if( leadingTabs > 0 ) {
			text = text.replace( new RegExp('\\n?\\t{' + leadingTabs + '}(.*)','g'), function(m, p1) { return '\n' + p1 ; } );
		}
		else if( leadingWs > 1 ) {
			text = text.replace( new RegExp('\\n? {' + leadingWs + '}(.*)', 'g'), function(m, p1) { return '\n' + p1 ; } );
		}

		return text;

	}

	/**
	 * Given a markdown slide section element, this will
	 * return all arguments that aren't related to markdown
	 * parsing. Used to forward any other user-defined arguments
	 * to the output markdown slide.
	 */
	function getForwardedAttributes( section ) {

		const attributes = section.attributes;
		const result = [];

		for( let i = 0, len = attributes.length; i < len; i++ ) {
			const name = attributes[i].name,
				value = attributes[i].value;

			// disregard attributes that are used for markdown loading/parsing
			if( /data\-(markdown|separator|vertical|notes)/gi.test( name ) ) continue;

			if( value ) {
				result.push( name + '="' + value + '"' );
			}
			else {
				result.push( name );
			}
		}

		return result.join( ' ' );

	}

	/**
	 * Inspects the given options and fills out default
	 * values for what's not defined.
	 */
	function getSlidifyOptions( options ) {
		const markdownConfig = deck?.getConfig?.().markdown;

		options = options || {};
		options.separator = options.separator || markdownConfig?.separator || DEFAULT_SLIDE_SEPARATOR;
		options.verticalSeparator = options.verticalSeparator || markdownConfig?.verticalSeparator || DEFAULT_VERTICAL_SEPARATOR;
		options.notesSeparator = options.notesSeparator || markdownConfig?.notesSeparator || DEFAULT_NOTES_SEPARATOR;
		options.attributes = options.attributes || '';

		return options;

	}

	/**
	 * Parses markdown to HTML, shielding any math spans from
	 * marked so their LaTeX backslashes survive (see #3813, #3809).
	 */
	function parseMarkdownPreservingMath( markdown ) {

		const { text, mathSpans, placeholderBase } = extractMathSpans( markdown );
		const html = markedInstance.parse( text );
		return restoreMathSpans( html, mathSpans, placeholderBase );

	}

	/**
	 * Helper function for constructing a markdown slide.
	 */
	function createMarkdownSlide( content, options ) {

		options = getSlidifyOptions( options );

		const notesMatch = content.split( new RegExp( options.notesSeparator, 'mgi' ) );

		if( notesMatch.length === 2 && markedInstance ) {
			content = notesMatch[0] + '<aside class="notes">' + parseMarkdownPreservingMath(notesMatch[1].trim()) + '</aside>';
		}

		// prevent script end tags in the content from interfering
		// with parsing
		content = content.replace( /<\/script>/g, SCRIPT_END_PLACEHOLDER );

		return '<script type="text/template">' + content + '</script>';

	}

	/**
	 * Parses a data string into multiple slides based
	 * on the passed in separator arguments.
	 */
	function slidify( markdown, options ) {

		options = getSlidifyOptions( options );

		const separatorRegex = new RegExp( options.separator + ( options.verticalSeparator ? '|' + options.verticalSeparator : '' ), 'mg' ),
			horizontalSeparatorRegex = new RegExp( options.separator );

		let matches,
			lastIndex = 0,
			isHorizontal,
			wasHorizontal = true,
			content,
			sectionStack = [];

		// iterate until all blocks between separators are stacked up
		while( matches = separatorRegex.exec( markdown ) ) {
			const notes = null;

			// determine direction (horizontal by default)
			isHorizontal = horizontalSeparatorRegex.test( matches[0] );

			if( !isHorizontal && wasHorizontal ) {
				// create vertical stack
				sectionStack.push( [] );
			}

			// pluck slide content from markdown input
			content = markdown.substring( lastIndex, matches.index );

			if( isHorizontal && wasHorizontal ) {
				// add to horizontal stack
				sectionStack.push( content );
			}
			else {
				// add to vertical stack
				sectionStack[sectionStack.length-1].push( content );
			}

			lastIndex = separatorRegex.lastIndex;
			wasHorizontal = isHorizontal;
		}

		// add the remaining slide
		( wasHorizontal ? sectionStack : sectionStack[sectionStack.length-1] ).push( markdown.substring( lastIndex ) );

		let markdownSections = '';

		// flatten the hierarchical stack, and insert <section data-markdown> tags
		for( let i = 0, len = sectionStack.length; i < len; i++ ) {
			// vertical
			if( sectionStack[i] instanceof Array ) {
				markdownSections += '<section '+ options.attributes +'>';

				sectionStack[i].forEach( function( child ) {
					markdownSections += '<section data-markdown>' + createMarkdownSlide( child, options ) + '</section>';
				} );

				markdownSections += '</section>';
			}
			else {
				markdownSections += '<section '+ options.attributes +' data-markdown>' + createMarkdownSlide( sectionStack[i], options ) + '</section>';
			}
		}

		return markdownSections;

	}

	/**
	 * Parses any current data-markdown slides, splits
	 * multi-slide markdown into separate sections and
	 * handles loading of external markdown.
	 */
	function processSlides( scope ) {

		return new Promise( function( resolve ) {

			const externalPromises = [];

			[].slice.call( scope.querySelectorAll( 'section[data-markdown]:not([data-markdown-parsed])') ).forEach( function( section, i ) {

				if( section.getAttribute( 'data-markdown' ).length ) {

					externalPromises.push( loadExternalMarkdown( section ).then(

						// Finished loading external file
						function( xhr, url ) {
							section.outerHTML = slidify( xhr.responseText, {
								separator: section.getAttribute( 'data-separator' ),
								verticalSeparator: section.getAttribute( 'data-separator-vertical' ),
								notesSeparator: section.getAttribute( 'data-separator-notes' ),
								attributes: getForwardedAttributes( section )
							});
						},

						// Failed to load markdown
						function( xhr, url ) {
							section.outerHTML = '<section data-state="alert">' +
								'ERROR: The attempt to fetch ' + url + ' failed with HTTP status ' + xhr.status + '.' +
								'Check your browser\'s JavaScript console for more details.' +
								'<p>Remember that you need to serve the presentation HTML from a HTTP server.</p>' +
								'</section>';
						}

					) );

				}
				else {

					section.outerHTML = slidify( getMarkdownFromSlide( section ), {
						separator: section.getAttribute( 'data-separator' ),
						verticalSeparator: section.getAttribute( 'data-separator-vertical' ),
						notesSeparator: section.getAttribute( 'data-separator-notes' ),
						attributes: getForwardedAttributes( section )
					});

				}

			});

			Promise.all( externalPromises ).then( resolve );

		} );

	}

	function loadExternalMarkdown( section ) {

		return new Promise( function( resolve, reject ) {

			const xhr = new XMLHttpRequest(),
				url = section.getAttribute( 'data-markdown' );

			const datacharset = section.getAttribute( 'data-charset' );

			// see https://developer.mozilla.org/en-US/docs/Web/API/element.getAttribute#Notes
			if( datacharset !== null && datacharset !== '' ) {
				xhr.overrideMimeType( 'text/html; charset=' + datacharset );
			}

			xhr.onreadystatechange = function( section, xhr ) {
				if( xhr.readyState === 4 ) {
					// file protocol yields status code 0 (useful for local debug, mobile applications etc.)
					if ( ( xhr.status >= 200 && xhr.status < 300 ) || xhr.status === 0 ) {

						resolve( xhr, url );

					}
					else {

						reject( xhr, url );

					}
				}
			}.bind( this, section, xhr );

			xhr.open( 'GET', url, true );

			try {
				xhr.send();
			}
			catch ( e ) {
				console.warn( 'Failed to get the Markdown file ' + url + '. Make sure that the presentation and the file are served by a HTTP server and the file can be found there. ' + e );
				resolve( xhr, url );
			}

		} );

	}

	/**
	 * Check if a node value has the attributes pattern.
	 * If yes, extract it and add that value as one or several attributes
	 * to the target element.
	 *
	 * You need Cache Killer on Chrome to see the effect on any FOM transformation
	 * directly on refresh (F5)
	 * http://stackoverflow.com/questions/5690269/disabling-chrome-cache-for-website-development/7000899#answer-11786277
	 */
	function addAttributeInElement( node, elementTarget, separator ) {

		const markdownClassesInElementsRegex = new RegExp( separator, 'mg' );
		const markdownClassRegex = new RegExp( "([^\"= ]+?)=\"([^\"]+?)\"|(data-[^\"= ]+?)(?=[\" ])", 'mg' );
		let nodeValue = node.nodeValue;
		let matches,
			matchesClass;
		if( matches = markdownClassesInElementsRegex.exec( nodeValue ) ) {

			const classes = matches[1];
			nodeValue = nodeValue.substring( 0, matches.index ) + nodeValue.substring( markdownClassesInElementsRegex.lastIndex );
			node.nodeValue = nodeValue;
			while( matchesClass = markdownClassRegex.exec( classes ) ) {
				if( matchesClass[2] ) {
					elementTarget.setAttribute( matchesClass[1], matchesClass[2] );
				} else {
					elementTarget.setAttribute( matchesClass[3], "" );
				}
			}
			return true;
		}
		return false;
	}

	/**
	 * Add attributes to the parent element of a text node,
	 * or the element of an attribute node.
	 */
	function addAttributes( section, element, previousElement, separatorElementAttributes, separatorSectionAttributes ) {

		if ( element !== null && element.childNodes !== undefined && element.childNodes.length > 0 ) {
			let previousParentElement = element;
			for( let i = 0; i < element.childNodes.length; i++ ) {
				const childElement = element.childNodes[i];
				if ( i > 0 ) {
					let j = i - 1;
					while ( j >= 0 ) {
						const aPreviousChildElement = element.childNodes[j];
						if ( typeof aPreviousChildElement.setAttribute === 'function' && aPreviousChildElement.tagName !== "BR" ) {
							previousParentElement = aPreviousChildElement;
							break;
						}
						j = j - 1;
					}
				}
				let parentSection = section;
				if( childElement.nodeName ===  "section" ) {
					parentSection = childElement ;
					previousParentElement = childElement ;
				}
				if ( typeof childElement.setAttribute === 'function' || childElement.nodeType === Node.COMMENT_NODE ) {
					addAttributes( parentSection, childElement, previousParentElement, separatorElementAttributes, separatorSectionAttributes );
				}
			}
		}

		if ( element.nodeType === Node.COMMENT_NODE ) {
			let targetElement = previousElement;
			// A blank line targets the list; an adjacent comment targets its last item.
			const afterBlankLine = /\n[ \t]*\n/.test( element.previousSibling?.nodeValue || '' );
			if( targetElement && ( targetElement.tagName === 'UL' || targetElement.tagName === 'OL' ) && !afterBlankLine ) {
				targetElement = targetElement.lastElementChild || targetElement;
			}

			if ( addAttributeInElement( element, targetElement, separatorElementAttributes ) === false ) {
				addAttributeInElement( element, section, separatorSectionAttributes );
			}
		}
	}

	/**
	 * Converts any current data-markdown slides in the
	 * DOM to HTML.
	 */
	function convertSlides() {

		const sections = deck.getRevealElement().querySelectorAll( '[data-markdown]:not([data-markdown-parsed])');

		[].slice.call( sections ).forEach( function( section ) {

			section.setAttribute( 'data-markdown-parsed', true )

			const notes = section.querySelector( 'aside.notes' );
			const markdown = getMarkdownFromSlide( section );

			section.innerHTML = markedInstance ? parseMarkdownPreservingMath( markdown ) : markdown;
			addAttributes( 	section, section, null, section.getAttribute( 'data-element-attributes' ) ||
							section.parentNode.getAttribute( 'data-element-attributes' ) ||
							DEFAULT_ELEMENT_ATTRIBUTES_SEPARATOR,
							section.getAttribute( 'data-attributes' ) ||
							section.parentNode.getAttribute( 'data-attributes' ) ||
							DEFAULT_SLIDE_ATTRIBUTES_SEPARATOR);

			// If there were notes, we need to re-add them after
			// having overwritten the section's HTML
			if( notes ) {
				section.appendChild( notes );
			}

		} );

		return Promise.resolve();

	}

	function escapeForHTML( input ) {

	  return input.replace( /([&<>'"])/g, char => HTML_ESCAPE_MAP[char] );

	}

	return {
		id: 'markdown',

		/**
		 * Starts processing and converting Markdown within the
		 * current reveal.js deck.
		 */
		init: function( reveal ) {

			deck = reveal;

			let { renderer: customRenderer, animateLists, smartypants, ...markedOptions } = deck.getConfig().markdown || {};

			const renderer = customRenderer || {
				code( { text, lang } ) {
					let language = lang || '';
					let lineNumberOffset = '';
					let lineNumbers = '';

					if( CODE_LINE_NUMBER_REGEX.test( language ) ) {
						let lineNumberOffsetMatch =  language.match( CODE_LINE_NUMBER_REGEX )[2];
						if (lineNumberOffsetMatch){
							lineNumberOffset =  `data-ln-start-from="${lineNumberOffsetMatch.trim()}"`;
						}

						lineNumbers = language.match( CODE_LINE_NUMBER_REGEX )[3].trim();
						lineNumbers = `data-line-numbers="${lineNumbers}"`;
						language = language.replace( CODE_LINE_NUMBER_REGEX, '' ).trim();
					}

					text = escapeForHTML( text );

					return `<pre><code ${lineNumbers} ${lineNumberOffset} class="${language}">${text}</code></pre>`;
				},
			};
			if( animateLists === true && !customRenderer ) {
				renderer.listitem = function( token ) {
					const text = token.tokens ? this.parser.parseInline( token.tokens ) : ( token.text || '' );
					return `<li class="fragment">${text}</li>`;
				};
			}

			// Preserve Markdown blank lines so list attribute comments can distinguish
			// the whole list from its last item. Marked normally discards these tokens.
			markedInstance = new Marked( { renderer: { space: ( { raw } ) => raw } } );
			markedInstance.use( { renderer, ...markedOptions } );
			if( smartypants ) {
				markedInstance.use( markedSmartypants() );
			}

			return processSlides( deck.getRevealElement() ).then( convertSlides );

		},

		// TODO: Do these belong in the API?
		processSlides: processSlides,
		convertSlides: convertSlides,
		slidify: slidify,
		get marked() { return markedInstance; },
		get markdownOptions() { return deck ? deck.getConfig().markdown || {} : {}; }
	}

};

export default Plugin;
