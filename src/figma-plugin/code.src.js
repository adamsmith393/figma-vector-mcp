// Figma Vector MCP — plugin main thread
// Handles all Figma API commands dispatched from ui.html via postMessage.
//
// Architecture: WebSocket lives in ui.html (not sandboxed).
// Commands flow: WS → ui.html → postMessage → here → Figma API → postMessage → ui.html → WS
//
// NOTE: The Figma plugin sandbox does NOT support ES module imports.
// setCharacters is inlined below from setcharacters.js (source: sonnylazuardi, MIT).

// ─── setCharacters (inlined — Copyright (c) 2025 sonnylazuardi, MIT License) ─

function uniqBy(arr, predicate) {
  const cb = typeof predicate === 'function' ? predicate : (o) => o[predicate];
  return Array.from(
    arr.reduce(function(map, item) {
      const key = item === null || item === undefined ? item : cb(item);
      map.has(key) || map.set(key, item);
      return map;
    }, new Map()).values()
  );
}

async function setCharacters(node, characters, options) {
  const fallbackFont = (options && options.fallbackFont) || { family: 'Roboto', style: 'Regular' };
  try {
    if (node.fontName === figma.mixed) {
      if (options && options.smartStrategy === 'prevail') {
        const fontHashTree = {};
        for (let i = 1; i < node.characters.length; i++) {
          const charFont = node.getRangeFontName(i - 1, i);
          const key = `${charFont.family}::${charFont.style}`;
          fontHashTree[key] = fontHashTree[key] ? fontHashTree[key] + 1 : 1;
        }
        const prevailedTreeItem = Object.entries(fontHashTree).sort((a, b) => b[1] - a[1])[0];
        const [family, style] = prevailedTreeItem[0].split('::');
        const prevailedFont = { family, style };
        await figma.loadFontAsync(prevailedFont);
        node.fontName = prevailedFont;
      } else if (options && options.smartStrategy === 'strict') {
        return setCharactersWithStrictMatchFont(node, characters, fallbackFont);
      } else if (options && options.smartStrategy === 'experimental') {
        return setCharactersWithSmartMatchFont(node, characters, fallbackFont);
      } else {
        const firstCharFont = node.getRangeFontName(0, 1);
        await figma.loadFontAsync(firstCharFont);
        node.fontName = firstCharFont;
      }
    } else {
      await figma.loadFontAsync({ family: node.fontName.family, style: node.fontName.style });
    }
  } catch (err) {
    console.warn(`Failed to load font, using fallback "${fallbackFont.family} ${fallbackFont.style}"`, err);
    await figma.loadFontAsync(fallbackFont);
    node.fontName = fallbackFont;
  }
  try {
    node.characters = characters;
    return true;
  } catch (err) {
    console.warn('Failed to set characters. Skipped.', err);
    return false;
  }
}

async function setCharactersWithStrictMatchFont(node, characters, fallbackFont) {
  const fontHashTree = {};
  for (let i = 1; i < node.characters.length; i++) {
    const startIdx = i - 1;
    const startCharFont = node.getRangeFontName(startIdx, i);
    const startCharFontVal = `${startCharFont.family}::${startCharFont.style}`;
    while (i < node.characters.length) {
      i++;
      const charFont = node.getRangeFontName(i - 1, i);
      if (startCharFontVal !== `${charFont.family}::${charFont.style}`) break;
    }
    fontHashTree[`${startIdx}_${i}`] = startCharFontVal;
  }
  await figma.loadFontAsync(fallbackFont);
  node.fontName = fallbackFont;
  node.characters = characters;
  await Promise.all(
    Object.keys(fontHashTree).map(async (range) => {
      const [start, end] = range.split('_');
      const [family, style] = fontHashTree[range].split('::');
      const matchedFont = { family, style };
      await figma.loadFontAsync(matchedFont);
      return node.setRangeFontName(Number(start), Number(end), matchedFont);
    })
  );
  return true;
}

function getDelimiterPos(str, delimiter, startIdx = 0, endIdx = str.length) {
  const indices = [];
  let temp = startIdx;
  for (let i = startIdx; i < endIdx; i++) {
    if (str[i] === delimiter && i + startIdx !== endIdx && temp !== i + startIdx) {
      indices.push([temp, i + startIdx]);
      temp = i + startIdx + 1;
    }
  }
  temp !== endIdx && indices.push([temp, endIdx]);
  return indices.filter(Boolean);
}

function buildLinearOrder(node) {
  const fontTree = [];
  const newLinesPos = getDelimiterPos(node.characters, '\n');
  newLinesPos.forEach(([newLinesRangeStart, newLinesRangeEnd]) => {
    const newLinesRangeFont = node.getRangeFontName(newLinesRangeStart, newLinesRangeEnd);
    if (newLinesRangeFont === figma.mixed) {
      const spacesPos = getDelimiterPos(node.characters, ' ', newLinesRangeStart, newLinesRangeEnd);
      spacesPos.forEach(([spacesRangeStart, spacesRangeEnd]) => {
        const spacesRangeFont = node.getRangeFontName(spacesRangeStart, spacesRangeEnd);
        if (spacesRangeFont === figma.mixed) {
          const f = node.getRangeFontName(spacesRangeStart, spacesRangeStart[0]);
          fontTree.push({ start: spacesRangeStart, delimiter: ' ', family: f.family, style: f.style });
        } else {
          fontTree.push({ start: spacesRangeStart, delimiter: ' ', family: spacesRangeFont.family, style: spacesRangeFont.style });
        }
      });
    } else {
      fontTree.push({ start: newLinesRangeStart, delimiter: '\n', family: newLinesRangeFont.family, style: newLinesRangeFont.style });
    }
  });
  return fontTree.sort((a, b) => +a.start - +b.start).map(({ family, style, delimiter }) => ({ family, style, delimiter }));
}

async function setCharactersWithSmartMatchFont(node, characters, fallbackFont) {
  const rangeTree = buildLinearOrder(node);
  const fontsToLoad = uniqBy(rangeTree, ({ family, style }) => `${family}::${style}`).map(({ family, style }) => ({ family, style }));
  await Promise.all(fontsToLoad.concat([fallbackFont]).map(function(f) { return figma.loadFontAsync(f); }));
  node.fontName = fallbackFont;
  node.characters = characters;
  let prevPos = 0;
  rangeTree.forEach(({ family, style, delimiter }) => {
    if (prevPos < node.characters.length) {
      const delimiterPos = node.characters.indexOf(delimiter, prevPos);
      const endPos = delimiterPos > prevPos ? delimiterPos : node.characters.length;
      node.setRangeFontName(prevPos, endPos, { family, style });
      prevPos = endPos + 1;
    }
  });
  return true;
}

// ─── End inlined setCharacters ────────────────────────────────────────────────

figma.showUI(__html__, { width: 320, height: 420 });

// Restore persisted settings on open
(async () => {
  const lastChannel = await figma.clientStorage.getAsync('lastChannel');
  const lastUrl = await figma.clientStorage.getAsync('lastUrl');
  figma.ui.postMessage({ type: 'init', lastChannel: lastChannel || '', lastUrl: lastUrl || 'ws://localhost:3055' });
})();

// Messages from ui.html
figma.ui.onmessage = async (msg) => {
  if (msg.type === 'notify') {
    figma.notify(msg.message);
    return;
  }

  if (msg.type === 'persist-channel') {
    await figma.clientStorage.setAsync('lastChannel', msg.channel);
    await figma.clientStorage.setAsync('lastUrl', msg.url);
    return;
  }

  if (msg.type === 'execute-command') {
    let result;
    try {
      result = await handleCommand(msg.command, msg.params);
      figma.ui.postMessage({ type: 'command-result', id: msg.id, result });
    } catch (err) {
      figma.ui.postMessage({ type: 'command-error', id: msg.id, error: err.message || String(err) });
    }
  }
};

// ─── Command dispatcher ───────────────────────────────────────────────────────

async function handleCommand(command, params) {
  switch (command) {

    // ── Vector creation (primary) ──
    case 'create_vector_from_svg':  return createVectorFromSvg(params);
    case 'create_path':             return createPath(params);
    case 'create_polyline':         return createPolyline(params);

    // ── Primitives ──
    case 'create_frame':            return createFrame(params);
    case 'create_rectangle':        return createRectangle(params);
    case 'create_ellipse':          return createEllipse(params);
    case 'create_text':             return createText(params);

    // ── Gradient ──
    case 'set_gradient_fill':       return setGradientFill(params);

    // ── Layout ──
    case 'set_auto_layout':         return setAutoLayout(params);

    // ── Components ──
    case 'create_component':        return createComponent(params);
    case 'create_instance':         return createInstance(params);

    // ── Node manipulation ──
    case 'set_fill_color':          return setFillColor(params);
    case 'set_stroke':              return setStroke(params);
    case 'set_stroke_color':        return setStrokeColor(params);
    case 'set_text_style':          return setTextStyle(params);
    case 'set_corner_radius':       return setCornerRadius(params);
    case 'move_node':               return moveNode(params);
    case 'resize_node':             return resizeNode(params);
    case 'delete_node':             return deleteNode(params);
    case 'clone_node':              return cloneNode(params);
    case 'set_opacity':             return setOpacity(params);
    case 'rename_node':             return renameNode(params);
    case 'set_visibility':          return setVisibility(params);
    case 'reorder_node':            return reorderNode(params);
    case 'set_effect':              return setEffect(params);
    case 'set_blend_mode':          return setBlendMode(params);
    case 'set_image_fill':          return setImageFill(params);
    case 'group_nodes':             return groupNodes(params);
    case 'ungroup_nodes':           return ungroupNodes(params);

    // ── Batch ──
    case 'create_batch':            return createBatch(params);
    case 'batch_set_properties':    return batchSetProperties(params);

    // ── Document / selection ──
    case 'get_document_info':       return getDocumentInfo();
    case 'find_nodes':              return findNodes(params);
    case 'create_page':             return createPage(params);
    case 'duplicate_frame_to_page': return duplicateFrameToPage(params);
    case 'get_selection':           return getSelection();
    case 'get_node_info':           return getNodeInfo(params);
    case 'set_focus':               return setFocus(params);
    case 'get_page_list':           return getPageList();
    case 'switch_page':             return switchPage(params);

    // ── Wishlist tools ──
    case 'boolean_operation':       return booleanOperation(params);
    case 'set_layout_grid':         return setLayoutGrid(params);
    case 'register_node':           return registerNode(params);
    case 'resolve_node':            return resolveNode(params);
    case 'screenshot_current_page': return screenshotCurrentPage(params);
    case 'get_library_components':  return getLibraryComponents(params);
    case 'create_mask':             return createMask(params);

    // ── Color registry (F-005) ──
    case 'register_color':          return registerColor(params);
    case 'resolve_color':           return resolveColor(params);
    case 'list_colors':             return listColors();

    // ── Styles ──
    case 'get_styles':              return getStyles();
    case 'apply_style':             return applyStyle(params);
    case 'get_components':          return getComponents();
    case 'get_available_fonts':     return getAvailableFonts(params);

    // ── Export ──
    case 'export_node_as_svg':      return exportNodeAsSvg(params);
    case 'export_node_as_png':      return exportNodeAsPng(params);

    // ── Health ──
    case 'health_check':            return healthCheck();

    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function nodeInfo(node) {
  return { id: node.id, name: node.name, type: node.type };
}

async function resolveParent(parentId) {
  if (!parentId) return figma.currentPage;
  const parent = await figma.getNodeByIdAsync(parentId);
  if (!parent || !('appendChild' in parent)) throw new Error(`Parent node ${parentId} not found or cannot contain children`);
  return parent;
}

function applyPosition(node, x, y) {
  node.x = (x != null) ? x : 0;
  node.y = (y != null) ? y : 0;
}

// Select new nodes, but only move the view when one of them is out of sight.
// Zooming to every shape made the canvas lurch while a drawing was being built.
function selectAndFocus(nodes) {
  figma.currentPage.selection = nodes;
  if (!nodes.every(isInView)) figma.viewport.scrollAndZoomIntoView(nodes);
}

function isInView(node) {
  const box = node.absoluteBoundingBox;
  const view = figma.viewport.bounds;
  if (!box || !view) return false;
  return box.x >= view.x && box.y >= view.y &&
    box.x + box.width <= view.x + view.width &&
    box.y + box.height <= view.y + view.height;
}

/** Strip SVG tags Figma cannot handle before passing to createNodeFromSvg */
function sanitizeSvg(svg) {
  // Strip elements that cause figma.createNodeFromSvg() to hang or error.
  // Gradients, filters, masks, and patterns are not supported — strip the
  // entire <defs> block, then replace any url(#...) references with safe fallbacks.
  return svg
    // Unsupported structural elements
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    // Animations
    .replace(/<animate[^>]*\/>/gi, '')
    .replace(/<animate[^>]*>[\s\S]*?<\/animate>/gi, '')
    .replace(/<animateTransform[^>]*\/>/gi, '')
    .replace(/<animateTransform[^>]*>[\s\S]*?<\/animateTransform>/gi, '')
    // Gradient / filter / mask / pattern definitions — these hang the parser
    .replace(/<defs[\s\S]*?<\/defs>/gi, '')
    // Replace url(#...) fill/stroke references left behind after defs removal
    .replace(/fill="url\([^)]*\)"/gi, 'fill="none"')
    .replace(/stroke="url\([^)]*\)"/gi, 'stroke="none"')
    .replace(/fill:url\([^)]*\)/gi, 'fill:none')
    .replace(/stroke:url\([^)]*\)/gi, 'stroke:none');
}

// Colors throughout the MCP API are 0–1 normalized (matching Figma's internal
// representation). This function is now a passthrough — no /255 division.
function rgbaToFigma(r, g, b, a = 1) {
  return { r: r, g: g, b: b, a };
}

// SVG wants 0–255 channels. Passing 0–1 values straight through rounds them to black.
function svgPaint(attr, color) {
  const channels = [color.r, color.g, color.b].map(c => Math.round(c * 255)).join(',');
  const alpha = (color.a != null) ? ` ${attr}-opacity="${color.a}"` : '';
  return `${attr}="rgb(${channels})"${alpha}`;
}

// Paths and polylines don't say how big they are, so the SVG wrapper is a guess.
// Size the frame to what was drawn and stop it clipping anything past the guess.
function fitFrameToContent(frame) {
  frame.clipsContent = false;
  const right = frame.children.reduce((max, c) => Math.max(max, c.x + c.width), 1);
  const bottom = frame.children.reduce((max, c) => Math.max(max, c.y + c.height), 1);
  frame.resizeWithoutConstraints(right, bottom);
}

// ─── Vector creation ─────────────────────────────────────────────────────────

async function createVectorFromSvg(params) {
  const { svg, x, y, name, parentId, fitToContent } = params;
  if (!svg) throw new Error('svg parameter is required');
  const clean = sanitizeSvg(svg);
  const node = figma.createNodeFromSvg(clean);
  node.name = name || 'Vector';
  if (fitToContent) fitFrameToContent(node);
  applyPosition(node, x, y);
  (await resolveParent(parentId)).appendChild(node);
  selectAndFocus([node]);
  return nodeInfo(node);
}

async function createPath(params) {
  const { d, x, y, name, parentId, fillColor, strokeColor, strokeWeight } = params;
  if (!d) throw new Error('d parameter is required');
  const w = 100, h = 100;
  const fill = fillColor
    ? svgPaint('fill', fillColor)
    : 'fill="none"';
  const stroke = strokeColor
    ? `${svgPaint('stroke', strokeColor)} stroke-width="${strokeWeight || 1}"`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path d="${d}" ${fill} ${stroke}/></svg>`;
  return createVectorFromSvg({ svg, x, y, name: name || 'Path', parentId, fitToContent: true });
}

async function createPolyline(params) {
  const { points, x, y, name, parentId, strokeColor, strokeWeight = 1, closed = false } = params;
  if (!points || !Array.isArray(points) || points.length < 2) throw new Error('points must be an array of at least 2 [x,y] pairs');
  const pts = points.map(([px, py]) => `${px},${py}`).join(' ');
  const tag = closed ? 'polygon' : 'polyline';
  const stroke = svgPaint('stroke', strokeColor || { r: 0, g: 0, b: 0 });
  const fill = closed ? (strokeColor ? 'none' : 'none') : 'none';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><${tag} points="${pts}" fill="${fill}" ${stroke} stroke-width="${strokeWeight}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return createVectorFromSvg({ svg, x, y, name: name || 'Polyline', parentId, fitToContent: true });
}

// ─── Primitives ──────────────────────────────────────────────────────────────

async function createFrame(params) {
  const { x, y, width = 100, height = 100, name, parentId, fillColor } = params;
  const node = figma.createFrame();
  node.name = name || 'Frame';
  node.resize(width, height);
  applyPosition(node, x, y);
  if (fillColor) node.fills = [{ type: 'SOLID', color: rgbaToFigma(fillColor.r, fillColor.g, fillColor.b), opacity: (fillColor.a != null) ? fillColor.a : 1 }];
  (await resolveParent(parentId)).appendChild(node);
  selectAndFocus([node]);
  return nodeInfo(node);
}

async function createRectangle(params) {
  const { x, y, width = 100, height = 100, name, parentId, fillColor } = params;
  const node = figma.createRectangle();
  node.name = name || 'Rectangle';
  node.resize(width, height);
  applyPosition(node, x, y);
  if (fillColor) node.fills = [{ type: 'SOLID', color: rgbaToFigma(fillColor.r, fillColor.g, fillColor.b), opacity: (fillColor.a != null) ? fillColor.a : 1 }];
  (await resolveParent(parentId)).appendChild(node);
  selectAndFocus([node]);
  return nodeInfo(node);
}

async function createEllipse(params) {
  const { x, y, width = 100, height = 100, name, parentId, fillColor } = params;
  const node = figma.createEllipse();
  node.name = name || 'Ellipse';
  node.resize(width, height);
  applyPosition(node, x, y);
  if (fillColor) node.fills = [{ type: 'SOLID', color: rgbaToFigma(fillColor.r, fillColor.g, fillColor.b), opacity: (fillColor.a != null) ? fillColor.a : 1 }];
  (await resolveParent(parentId)).appendChild(node);
  selectAndFocus([node]);
  return nodeInfo(node);
}

async function createText(params) {
  var x = params.x;
  var y = params.y;
  var text = (params.text != null) ? params.text : '';
  var name = params.name;
  var parentId = params.parentId;
  var fontSize = (params.fontSize != null) ? params.fontSize : 16;
  var fillColor = params.fillColor;
  var fontFamily = params.fontFamily || 'Inter';
  var fontStyle = params.fontStyle || 'Regular';
  // F-002: text bounds + wrapping
  var width = params.width || null;
  var height = params.height || null;
  var textAutoResize = params.textAutoResize || null; // 'WIDTH_AND_HEIGHT' | 'HEIGHT' | 'NONE'

  // Load the requested font first — throw a clear error if it is not available.
  // This must happen before setCharacters, which re-reads node.fontName internally.
  try {
    await figma.loadFontAsync({ family: fontFamily, style: fontStyle });
  } catch (err) {
    throw new Error(
      'Font not available: "' + fontFamily + ' ' + fontStyle + '". ' +
      'Call get_available_fonts to list loadable fonts in this environment.'
    );
  }
  var node = figma.createText();
  node.name = name || 'Text';
  // Set fontName before setCharacters so it uses the correct font internally.
  node.fontName = { family: fontFamily, style: fontStyle };
  await setCharacters(node, text);
  node.fontSize = fontSize;
  applyPosition(node, x, y);
  if (fillColor) node.fills = [{ type: 'SOLID', color: rgbaToFigma(fillColor.r, fillColor.g, fillColor.b), opacity: (fillColor.a != null) ? fillColor.a : 1 }];

  // F-002: apply width/height constraints before appending
  if (width != null) {
    // Set to NONE or HEIGHT first so resize takes effect, then set mode
    node.textAutoResize = 'NONE';
    node.resize(width, height != null ? height : node.height);
    if (textAutoResize) {
      node.textAutoResize = textAutoResize;
    } else {
      // default: fix width, let height grow with content
      node.textAutoResize = 'HEIGHT';
    }
  } else if (textAutoResize) {
    node.textAutoResize = textAutoResize;
  }

  (await resolveParent(parentId)).appendChild(node);
  selectAndFocus([node]);
  return nodeInfo(node);
}

// ─── Gradient fill ───────────────────────────────────────────────────────────

async function setGradientFill(params) {
  var nodeId = params.nodeId;
  var type = params.type || 'LINEAR'; // 'LINEAR' | 'RADIAL' | 'ANGULAR' | 'DIAMOND'
  var stops = params.stops;           // [{color:{r,g,b,a}, position:0..1}, ...]
  var angle = (params.angle != null) ? params.angle : 0; // degrees (LINEAR / ANGULAR)
  var center = params.center;         // [cx, cy] 0..1 — RADIAL focal point
  var gradientTransformOverride = params.gradientTransform; // raw 2x3 matrix override

  if (!stops || !Array.isArray(stops) || stops.length < 2) {
    throw new Error('stops must be an array of at least 2 {color, position} objects');
  }

  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (!('fills' in node)) throw new Error('Node ' + nodeId + ' does not support fills');

  var gradientStops = stops.map(function(s) {
    var c = s.color;
    return {
      position: s.position,
      color: { r: c.r, g: c.g, b: c.b, a: (c.a != null) ? c.a : 1 },
    };
  });

  var paint;

  // Raw gradientTransform override takes precedence over all shorthand params.
  if (gradientTransformOverride) {
    var figmaType = 'GRADIENT_LINEAR';
    if (type === 'RADIAL')   figmaType = 'GRADIENT_RADIAL';
    if (type === 'ANGULAR')  figmaType = 'GRADIENT_ANGULAR';
    if (type === 'DIAMOND')  figmaType = 'GRADIENT_DIAMOND';
    paint = {
      type: figmaType,
      gradientTransform: gradientTransformOverride,
      gradientStops: gradientStops,
    };
  } else if (type === 'RADIAL') {
    // RADIAL: circular gradient centred at `center` (default 0.5, 0.5).
    // Figma's gradientTransform maps node space to gradient space, where the gradient's
    // centre is (0.5, 0.5), so moving the centre to (cx, cy) is a shift of 0.5 - cx, 0.5 - cy.
    // Scale 1 puts the last stop half the node's width/height from the centre.
    var cx = (center && center[0] != null) ? center[0] : 0.5;
    var cy = (center && center[1] != null) ? center[1] : 0.5;
    paint = {
      type: 'GRADIENT_RADIAL',
      gradientTransform: [[1, 0, 0.5 - cx], [0, 1, 0.5 - cy]],
      gradientStops: gradientStops,
    };
  } else if (type === 'ANGULAR') {
    // ANGULAR (conic) gradient: sweeps around a centre point.
    // angle rotates the start position; centre is always 0.5,0.5.
    var rad = ((angle - 90) * Math.PI) / 180;
    var cos = Math.cos(rad);
    var sin = Math.sin(rad);
    var tx = 0.5 - 0.5 * cos + 0.5 * sin;
    var ty = 0.5 - 0.5 * sin - 0.5 * cos;
    paint = {
      type: 'GRADIENT_ANGULAR',
      gradientTransform: [
        [cos, -sin, tx],
        [sin,  cos, ty],
      ],
      gradientStops: gradientStops,
    };
  } else if (type === 'DIAMOND') {
    // DIAMOND gradient: like radial but diamond-shaped. Same transform convention as RADIAL.
    var dcx = (center && center[0] != null) ? center[0] : 0.5;
    var dcy = (center && center[1] != null) ? center[1] : 0.5;
    paint = {
      type: 'GRADIENT_DIAMOND',
      gradientTransform: [[1, 0, 0.5 - dcx], [0, 1, 0.5 - dcy]],
      gradientStops: gradientStops,
    };
  } else {
    // LINEAR: angle in degrees, where 0° = top→bottom, 90° = left→right.
    // Figma's gradientTransform maps node space to gradient space.
    var lrad = ((angle - 90) * Math.PI) / 180;
    var lcos = Math.cos(lrad);
    var lsin = Math.sin(lrad);
    var ltx = 0.5 - 0.5 * lcos + 0.5 * lsin;
    var lty = 0.5 - 0.5 * lsin - 0.5 * lcos;
    paint = {
      type: 'GRADIENT_LINEAR',
      gradientTransform: [
        [lcos, -lsin, ltx],
        [lsin,  lcos, lty],
      ],
      gradientStops: gradientStops,
    };
  }

  node.fills = [paint];
  return nodeInfo(node);
}

// ─── Auto-layout ─────────────────────────────────────────────────────────────

async function setAutoLayout(params) {
  var nodeId = params.nodeId;
  var direction = params.direction || 'HORIZONTAL'; // 'HORIZONTAL' | 'VERTICAL' | 'NONE'
  var spacing = (params.spacing != null) ? params.spacing : 0;
  var padding = params.padding;
  var primaryAxisAlign = params.primaryAxisAlign || 'MIN';   // MIN | CENTER | MAX | SPACE_BETWEEN
  var counterAxisAlign = params.counterAxisAlign || 'MIN';   // MIN | CENTER | MAX | BASELINE
  var wrap = params.wrap || false;
  var primaryAxisSizingMode = params.primaryAxisSizingMode || null; // 'FIXED' | 'AUTO'
  var counterAxisSizingMode = params.counterAxisSizingMode || null; // 'FIXED' | 'AUTO'

  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (node.type !== 'FRAME') throw new Error('set_auto_layout only works on frames (type FRAME, got ' + node.type + ')');

  if (direction === 'NONE') {
    node.layoutMode = 'NONE';
    return nodeInfo(node);
  }

  node.layoutMode = direction; // 'HORIZONTAL' or 'VERTICAL'
  node.itemSpacing = spacing;
  node.primaryAxisAlignItems = primaryAxisAlign;
  node.counterAxisAlignItems = counterAxisAlign;
  node.layoutWrap = wrap ? 'WRAP' : 'NO_WRAP';

  // Sizing mode: FIXED keeps the frame at its set dimensions; AUTO hugs children (default).
  if (primaryAxisSizingMode) node.primaryAxisSizingMode = primaryAxisSizingMode;
  if (counterAxisSizingMode) node.counterAxisSizingMode = counterAxisSizingMode;

  // padding: number (all sides) or {top, right, bottom, left}
  if (padding != null) {
    if (typeof padding === 'number') {
      node.paddingTop = padding;
      node.paddingRight = padding;
      node.paddingBottom = padding;
      node.paddingLeft = padding;
    } else {
      if (padding.top != null)    node.paddingTop    = padding.top;
      if (padding.right != null)  node.paddingRight  = padding.right;
      if (padding.bottom != null) node.paddingBottom = padding.bottom;
      if (padding.left != null)   node.paddingLeft   = padding.left;
    }
  }

  return nodeInfo(node);
}

// ─── Components ──────────────────────────────────────────────────────────────

async function createComponent(params) {
  var nodeId = params.nodeId;
  var name = params.name;
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (!('clone' in node)) throw new Error('Node ' + nodeId + ' cannot be converted to a component');
  var component = figma.createComponentFromNode(node);
  if (name) component.name = name;
  selectAndFocus([component]);
  return Object.assign({}, nodeInfo(component), { componentId: component.id });
}

async function createInstance(params) {
  var componentId = params.componentId;
  var x = params.x;
  var y = params.y;
  var name = params.name;
  var parentId = params.parentId;
  var component = await figma.getNodeByIdAsync(componentId);
  if (!component) throw new Error('Component ' + componentId + ' not found');
  if (component.type !== 'COMPONENT') throw new Error('Node ' + componentId + ' is not a COMPONENT');
  var instance = component.createInstance();
  if (name) instance.name = name;
  if (x != null) instance.x = x;
  if (y != null) instance.y = y;
  (await resolveParent(parentId)).appendChild(instance);
  selectAndFocus([instance]);
  return nodeInfo(instance);
}

// ─── Node manipulation ───────────────────────────────────────────────────────

async function setFillColor(params) {
  const { nodeId, r, g, b, a = 1 } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('fills' in node)) throw new Error(`Node ${nodeId} does not support fills`);
  node.fills = [{ type: 'SOLID', color: rgbaToFigma(r, g, b), opacity: a }];
  return nodeInfo(node);
}

async function setStrokeColor(params) {
  const { nodeId, r, g, b, a = 1, weight } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('strokes' in node)) throw new Error(`Node ${nodeId} does not support strokes`);
  node.strokes = [{ type: 'SOLID', color: rgbaToFigma(r, g, b), opacity: a }];
  if (weight != null && 'strokeWeight' in node) node.strokeWeight = weight;
  return nodeInfo(node);
}

async function setStroke(params) {
  var nodeId = params.nodeId;
  var color = params.color;
  var weight = params.weight;
  var position = params.position; // 'CENTER' | 'INSIDE' | 'OUTSIDE'
  var dashPattern = params.dashPattern; // e.g. [8, 4]
  var lineCap = params.lineCap;   // 'NONE'|'ROUND'|'SQUARE'|'ARROW_LINES'|'ARROW_EQUILATERAL'
  var lineJoin = params.lineJoin; // 'MITER'|'BEVEL'|'ROUND'

  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (!('strokes' in node)) throw new Error('Node ' + nodeId + ' does not support strokes');

  if (color) {
    node.strokes = [{ type: 'SOLID', color: rgbaToFigma(color.r, color.g, color.b), opacity: (color.a != null) ? color.a : 1 }];
  }
  if (weight != null && 'strokeWeight' in node) node.strokeWeight = weight;
  if (position && 'strokeAlign' in node) node.strokeAlign = position;
  if (dashPattern && Array.isArray(dashPattern) && 'dashPattern' in node) node.dashPattern = dashPattern;
  if (lineCap && 'strokeCap' in node) node.strokeCap = lineCap;
  if (lineJoin && 'strokeJoin' in node) node.strokeJoin = lineJoin;
  return nodeInfo(node);
}

async function setTextStyle(params) {
  var nodeId = params.nodeId;
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (node.type !== 'TEXT') throw new Error('Node ' + nodeId + ' is not a text node');

  // Load font before making any text changes
  var family = params.fontFamily || (node.fontName && node.fontName !== figma.mixed ? node.fontName.family : 'Inter');
  var style  = params.fontStyle  || (node.fontName && node.fontName !== figma.mixed ? node.fontName.style  : 'Regular');
  await figma.loadFontAsync({ family: family, style: style });

  if (params.fontFamily || params.fontStyle) node.fontName = { family: family, style: style };
  if (params.fontSize != null) node.fontSize = params.fontSize;
  if (params.letterSpacing != null) node.letterSpacing = { value: params.letterSpacing, unit: 'PIXELS' };
  if (params.lineHeight != null) {
    node.lineHeight = params.lineHeight === 'AUTO'
      ? { unit: 'AUTO' }
      : { value: params.lineHeight, unit: 'PIXELS' };
  }
  if (params.textAlign) node.textAlignHorizontal = params.textAlign;
  if (params.fillColor) {
    var fc = params.fillColor;
    node.fills = [{ type: 'SOLID', color: rgbaToFigma(fc.r, fc.g, fc.b), opacity: (fc.a != null) ? fc.a : 1 }];
  }
  // F-002: width / textAutoResize on existing text node
  if (params.width != null) {
    node.textAutoResize = 'NONE';
    node.resize(params.width, params.height != null ? params.height : node.height);
    node.textAutoResize = params.textAutoResize || 'HEIGHT';
  } else if (params.textAutoResize) {
    node.textAutoResize = params.textAutoResize;
  }
  return nodeInfo(node);
}

async function setCornerRadius(params) {
  var nodeId = params.nodeId;
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) {
    await figma.loadAllPagesAsync();
    node = await figma.getNodeByIdAsync(nodeId);
  }
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (!('cornerRadius' in node)) throw new Error('Node ' + nodeId + ' does not support corner radius');

  // F-003: individual corner radii — set directly, never touch cornerRadius when using individual values
  var hasIndividual = params.topLeft != null || params.topRight != null || params.bottomLeft != null || params.bottomRight != null;
  if (hasIndividual) {
    if (params.topLeft != null)     node.topLeftRadius     = params.topLeft;
    if (params.topRight != null)    node.topRightRadius    = params.topRight;
    if (params.bottomLeft != null)  node.bottomLeftRadius  = params.bottomLeft;
    if (params.bottomRight != null) node.bottomRightRadius = params.bottomRight;
  } else if (params.radius != null) {
    node.cornerRadius = params.radius;
  }
  return nodeInfo(node);
}

async function moveNode(params) {
  const { nodeId, x, y } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('x' in node)) throw new Error(`Node ${nodeId} cannot be moved`);
  node.x = x;
  node.y = y;
  return nodeInfo(node);
}

async function resizeNode(params) {
  const { nodeId, width, height } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('resize' in node)) throw new Error(`Node ${nodeId} cannot be resized`);
  node.resize(width, height);
  return nodeInfo(node);
}

async function deleteNode(params) {
  const { nodeId } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  node.remove();
  return { deleted: nodeId };
}

async function cloneNode(params) {
  const { nodeId, x, y, parentId } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('clone' in node)) throw new Error(`Node ${nodeId} cannot be cloned`);
  const clone = node.clone();
  if (x != null) clone.x = x;
  if (y != null) clone.y = y;
  (await resolveParent(parentId)).appendChild(clone);
  selectAndFocus([clone]);
  return nodeInfo(clone);
}

async function setOpacity(params) {
  const { nodeId, opacity } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('opacity' in node)) throw new Error(`Node ${nodeId} does not support opacity`);
  node.opacity = Math.max(0, Math.min(1, opacity));
  return nodeInfo(node);
}

// ─── Node rename, visibility, reorder ────────────────────────────────────────

async function renameNode(params) {
  var nodeId = params.nodeId;
  var name = params.name;
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  node.name = name;
  return { id: node.id, name: node.name, type: node.type };
}

async function setVisibility(params) {
  var nodeId = params.nodeId;
  var visible = params.visible;
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (!('visible' in node)) throw new Error('Node ' + nodeId + ' does not support visibility');
  node.visible = visible;
  return { id: node.id, name: node.name, type: node.type, visible: node.visible };
}

async function reorderNode(params) {
  var nodeId = params.nodeId;
  var action = params.action || null;
  var index = (params.index != null) ? params.index : null;
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  var parent = node.parent;
  if (!parent) throw new Error('Node ' + nodeId + ' has no parent');
  var siblings = parent.children;
  var currentIndex = siblings.indexOf(node);
  var targetIndex;
  if (index != null) {
    targetIndex = Math.max(0, Math.min(siblings.length - 1, index));
  } else if (action === 'BRING_TO_FRONT') {
    targetIndex = siblings.length - 1;
  } else if (action === 'SEND_TO_BACK') {
    targetIndex = 0;
  } else if (action === 'BRING_FORWARD') {
    targetIndex = Math.min(siblings.length - 1, currentIndex + 1);
  } else if (action === 'SEND_BACKWARD') {
    targetIndex = Math.max(0, currentIndex - 1);
  } else {
    throw new Error('reorder_node: provide action or index');
  }
  parent.insertChild(targetIndex, node);
  return { id: node.id, name: node.name, type: node.type, index: targetIndex };
}

// ─── Effects, blend modes, image fill ────────────────────────────────────────

async function setEffect(params) {
  var nodeId = params.nodeId;
  var effects = params.effects;
  var mode = params.mode || 'REPLACE'; // F-004: 'REPLACE' | 'APPEND'
  if (!Array.isArray(effects)) throw new Error('effects must be an array');

  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (!('effects' in node)) throw new Error('Node ' + nodeId + ' does not support effects');

  var mapped = effects.map(function(e) {
    var base = {
      type: e.type,
      visible: e.visible !== false,
      radius: (e.blur != null) ? e.blur : 4,
    };
    if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
      var c = e.color || { r: 0, g: 0, b: 0, a: 0.25 };
      base.color = { r: c.r, g: c.g, b: c.b, a: (c.a != null) ? c.a : 0.25 };
      base.offset = e.offset || { x: 0, y: 4 };
      base.spread = (e.spread != null) ? e.spread : 0;
      base.blendMode = 'NORMAL';
    }
    return base;
  });

  // F-004: APPEND merges with existing effects array; REPLACE overwrites
  node.effects = (mode === 'APPEND') ? Array.from(node.effects).concat(mapped) : mapped;

  return nodeInfo(node);
}

async function setBlendMode(params) {
  var node = await figma.getNodeByIdAsync(params.nodeId);
  if (!node) throw new Error('Node ' + params.nodeId + ' not found');
  if (!('blendMode' in node)) throw new Error('Node ' + params.nodeId + ' does not support blend modes');
  node.blendMode = params.mode;
  return nodeInfo(node);
}

async function setImageFill(params) {
  var node = await figma.getNodeByIdAsync(params.nodeId);
  if (!node) throw new Error('Node ' + params.nodeId + ' not found');
  if (!('fills' in node)) throw new Error('Node ' + params.nodeId + ' does not support fills');

  // Decode base64 string to Uint8Array without TextDecoder (sandbox safe).
  var b64 = params.base64;
  var binary = atob(b64);
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  var image = figma.createImage(bytes);
  var scaleMode = params.scaleMode || 'FILL'; // 'FILL' | 'FIT' | 'CROP' | 'TILE'
  var opacity = (params.opacity != null) ? params.opacity : 1;

  node.fills = [{
    type: 'IMAGE',
    imageHash: image.hash,
    scaleMode: scaleMode,
    opacity: opacity,
  }];

  return nodeInfo(node);
}

async function groupNodes(params) {
  const { nodeIds, name, parentId } = params;
  if (!nodeIds || !Array.isArray(nodeIds) || nodeIds.length < 1) throw new Error('nodeIds must be a non-empty array');
  const nodes = await Promise.all(nodeIds.map(async id => {
    const n = await figma.getNodeByIdAsync(id);
    if (!n) throw new Error(`Node ${id} not found`);
    return n;
  }));
  const parent = await resolveParent(parentId);
  const group = figma.group(nodes, parent);
  group.name = name || 'Group';
  selectAndFocus([group]);
  return nodeInfo(group);
}

async function ungroupNodes(params) {
  const { nodeId } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type !== 'GROUP') throw new Error(`Node ${nodeId} is not a group`);
  const ungrouped = figma.ungroup(node);
  const results = Array.isArray(ungrouped) ? ungrouped : [ungrouped];
  selectAndFocus(results);
  return { ungrouped: results.map(nodeInfo) };
}

// ─── Batch ───────────────────────────────────────────────────────────────────

// Resolve $prev and $results.N.field reference tokens in batch params (N-002).
// Walks every string value in a params object and replaces tokens with actual values.
function resolveBatchRefs(params, results) {
  if (!params || typeof params !== 'object') return params;
  var resolved = {};
  var keys = Object.keys(params);
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var val = params[key];
    if (typeof val === 'string') {
      // $prev — last result's value at this same key, or the whole result object
      if (val === '$prev') {
        var last = results.length > 0 ? results[results.length - 1] : null;
        val = (last && last.result != null) ? last.result : val;
      } else if (val === '$prev.id') {
        var lastR = results.length > 0 ? results[results.length - 1] : null;
        val = (lastR && lastR.result && lastR.result.id != null) ? lastR.result.id : val;
      } else {
        // $results.N.field — e.g. "$results.0.id"
        var m = val.match(/^\$results\.(\d+)\.(.+)$/);
        if (m) {
          var idx = parseInt(m[1], 10);
          var field = m[2];
          if (idx < results.length && results[idx].result != null) {
            val = results[idx].result[field] !== undefined ? results[idx].result[field] : val;
          }
        }
      }
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      val = resolveBatchRefs(val, results);
    }
    resolved[key] = val;
  }
  return resolved;
}

async function createBatch(params) {
  const { commands } = params;
  if (!commands || !Array.isArray(commands)) throw new Error('commands must be an array');
  const results = [];
  for (const cmd of commands) {
    try {
      const resolvedParams = resolveBatchRefs(cmd.params || {}, results);
      const result = await handleCommand(cmd.command, resolvedParams);
      results.push({ command: cmd.command, success: true, result });
    } catch (err) {
      results.push({ command: cmd.command, success: false, error: err.message || String(err) });
    }
  }
  return { results };
}

// ─── Document / selection ────────────────────────────────────────────────────

async function getDocumentInfo() {
  await figma.currentPage.loadAsync();
  const page = figma.currentPage;
  return {
    name: figma.root.name,
    currentPage: { id: page.id, name: page.name, childCount: page.children.length },
    pages: figma.root.children.map(p => ({ id: p.id, name: p.name })),
    children: page.children.map(nodeInfo),
  };
}

async function getSelection() {
  return {
    selectionCount: figma.currentPage.selection.length,
    selection: figma.currentPage.selection.map(function(n) {
      return Object.assign({}, nodeInfo(n), {
        x: 'x' in n ? n.x : undefined,
        y: 'y' in n ? n.y : undefined,
        width: 'width' in n ? n.width : undefined,
        height: 'height' in n ? n.height : undefined,
      });
    }),
  };
}

async function getNodeInfo(params) {
  var nodeId = params.nodeId;
  var node = await figma.getNodeByIdAsync(nodeId);
  // Retry after loading all pages — dynamic-page mode may not have the node's page in memory (INC-011).
  if (!node) {
    await figma.loadAllPagesAsync();
    node = await figma.getNodeByIdAsync(nodeId);
  }
  if (!node) throw new Error('Node ' + nodeId + ' not found');

  var info = Object.assign({}, nodeInfo(node), {
    x:       'x' in node ? node.x : undefined,
    y:       'y' in node ? node.y : undefined,
    width:   'width' in node ? node.width : undefined,
    height:  'height' in node ? node.height : undefined,
    opacity: 'opacity' in node ? node.opacity : undefined,
    visible: 'visible' in node ? node.visible : undefined,
    locked:  'locked' in node ? node.locked : undefined,
    children: 'children' in node ? node.children.map(nodeInfo) : undefined,
  });

  // Fills & strokes
  if ('fills' in node && node.fills !== figma.mixed) info.fills = node.fills;
  if ('strokes' in node) info.strokes = node.strokes;
  if ('strokeWeight' in node) info.strokeWeight = node.strokeWeight;
  if ('strokeAlign' in node) info.strokeAlign = node.strokeAlign;
  if ('dashPattern' in node) info.dashPattern = node.dashPattern;

  // Corner radius
  if ('cornerRadius' in node) {
    info.cornerRadius = (node.cornerRadius === figma.mixed)
      ? { topLeft: node.topLeftRadius, topRight: node.topRightRadius,
          bottomLeft: node.bottomLeftRadius, bottomRight: node.bottomRightRadius }
      : node.cornerRadius;
  }

  // Constraints
  if ('constraints' in node) info.constraints = node.constraints;

  // Auto-layout (frames)
  if ('layoutMode' in node) {
    info.layoutMode = node.layoutMode;
    info.itemSpacing = node.itemSpacing;
    info.paddingTop = node.paddingTop;
    info.paddingRight = node.paddingRight;
    info.paddingBottom = node.paddingBottom;
    info.paddingLeft = node.paddingLeft;
    info.primaryAxisAlignItems = node.primaryAxisAlignItems;
    info.counterAxisAlignItems = node.counterAxisAlignItems;
    info.primaryAxisSizingMode = node.primaryAxisSizingMode;
    info.counterAxisSizingMode = node.counterAxisSizingMode;
  }

  // Text properties
  if (node.type === 'TEXT') {
    info.characters = node.characters;
    info.fontSize = node.fontSize !== figma.mixed ? node.fontSize : 'mixed';
    info.fontName = node.fontName !== figma.mixed ? node.fontName : 'mixed';
    info.textAlignHorizontal = node.textAlignHorizontal;
    info.letterSpacing = node.letterSpacing !== figma.mixed ? node.letterSpacing : 'mixed';
    info.lineHeight = node.lineHeight !== figma.mixed ? node.lineHeight : 'mixed';
    info.textAutoResize = node.textAutoResize;
  }

  // Effects (INC-015)
  if ('effects' in node && node.effects) {
    info.effects = Array.from(node.effects).map(function(e) {
      var out = { type: e.type, visible: e.visible, blur: e.radius };
      if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
        out.color = { r: e.color.r, g: e.color.g, b: e.color.b, a: e.color.a };
        out.offset = { x: e.offset.x, y: e.offset.y };
        out.spread = e.spread;
      }
      return out;
    });
  }

  return info;
}

async function setFocus(params) {
  const { nodeId } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  figma.currentPage.selection = [node];
  figma.viewport.scrollAndZoomIntoView([node]);
  return nodeInfo(node);
}

async function getPageList() {
  return {
    currentPageId: figma.currentPage.id,
    pages: figma.root.children.map(p => ({ id: p.id, name: p.name })),
  };
}

async function switchPage(params) {
  const { pageId, pageName } = params;
  let page;
  if (pageId) {
    page = figma.root.children.find(p => p.id === pageId);
  } else if (pageName) {
    page = figma.root.children.find(p => p.name === pageName);
  }
  if (!page) throw new Error(`Page not found: ${pageId || pageName}`);
  await figma.setCurrentPageAsync(page); // sync assignment disallowed in dynamic-page mode (INC-008)
  return { id: page.id, name: page.name };
}

// ─── P3 Agent Quality-of-Life ────────────────────────────────────────────────

async function findNodes(params) {
  var query = params.query ? params.query.toLowerCase() : null;
  var types = params.type
    ? (Array.isArray(params.type) ? params.type : [params.type])
    : null;
  var recursive = params.recursive !== false; // default true

  var page;
  if (params.pageId) {
    page = figma.root.children.find(function(p) { return p.id === params.pageId; });
    if (!page) throw new Error('Page not found: ' + params.pageId);
  } else {
    page = figma.currentPage;
  }
  // Always load the page to ensure recently created nodes are visible (N-003).
  await page.loadAsync();

  var results = [];
  function walk(node) {
    var nameMatch = !query || node.name.toLowerCase().indexOf(query) !== -1;
    var typeMatch = !types || types.indexOf(node.type) !== -1;
    if (nameMatch && typeMatch) {
      results.push({
        id: node.id,
        name: node.name,
        type: node.type,
        x: 'x' in node ? node.x : 0,
        y: 'y' in node ? node.y : 0,
        width: 'width' in node ? node.width : 0,
        height: 'height' in node ? node.height : 0,
      });
    }
    if (recursive && 'children' in node) {
      node.children.forEach(walk);
    }
  }
  page.children.forEach(walk);
  return { nodes: results };
}

async function createPage(params) {
  var name = params.name || 'New Page';
  var page = figma.createPage();
  page.name = name;
  return { id: page.id, name: page.name };
}

async function duplicateFrameToPage(params) {
  var node = await figma.getNodeByIdAsync(params.nodeId);
  if (!node) throw new Error('Node not found: ' + params.nodeId);

  var targetPage = figma.root.children.find(function(p) { return p.id === params.targetPageId; });
  if (!targetPage) throw new Error('Target page not found: ' + params.targetPageId);

  // Must load the target page before appending — dynamic-page mode requires explicit load (INC-012).
  await targetPage.loadAsync();

  var clone = node.clone();
  targetPage.appendChild(clone);

  if (params.x !== undefined) clone.x = params.x;
  if (params.y !== undefined) clone.y = params.y;

  return { id: clone.id, name: clone.name, pageId: targetPage.id, pageName: targetPage.name };
}

async function batchSetProperties(params) {
  var operations = params.operations;
  if (!Array.isArray(operations)) throw new Error('operations must be an array');

  var results = [];
  for (var i = 0; i < operations.length; i++) {
    var op = operations[i];
    try {
      var node = await figma.getNodeByIdAsync(op.nodeId);
      if (!node) throw new Error('Node not found: ' + op.nodeId);

      if (op.fillColor !== undefined && 'fills' in node) {
        var fc = op.fillColor;
        node.fills = [{ type: 'SOLID', color: { r: fc.r, g: fc.g, b: fc.b }, opacity: fc.a !== undefined ? fc.a : 1 }];
      }
      if (op.strokeColor !== undefined && 'strokes' in node) {
        var sc = op.strokeColor;
        node.strokes = [{ type: 'SOLID', color: { r: sc.r, g: sc.g, b: sc.b }, opacity: sc.a !== undefined ? sc.a : 1 }];
      }
      if (op.opacity !== undefined && 'opacity' in node) {
        node.opacity = op.opacity;
      }
      if (op.x !== undefined && 'x' in node) node.x = op.x;
      if (op.y !== undefined && 'y' in node) node.y = op.y;
      if (op.width !== undefined && op.height !== undefined && 'resize' in node) {
        node.resize(op.width, op.height);
      } else if (op.width !== undefined && 'resize' in node) {
        node.resize(op.width, node.height);
      } else if (op.height !== undefined && 'resize' in node) {
        node.resize(node.width, op.height);
      }

      results.push({ nodeId: op.nodeId, success: true });
    } catch (e) {
      results.push({ nodeId: op.nodeId, success: false, error: e.message });
    }
  }
  return { results: results };
}

// ─── Sprint 4 Wishlist Tools ─────────────────────────────────────────────────

// W-004 — Boolean operations
async function booleanOperation(params) {
  var nodeIds = params.nodeIds;
  var operation = params.operation; // 'UNION' | 'SUBTRACT' | 'INTERSECT' | 'EXCLUDE'
  var name = params.name;

  if (!Array.isArray(nodeIds) || nodeIds.length < 2) {
    throw new Error('nodeIds must be an array of at least 2 node IDs');
  }

  var nodes = [];
  for (var i = 0; i < nodeIds.length; i++) {
    var n = await figma.getNodeByIdAsync(nodeIds[i]);
    if (!n) throw new Error('Node not found: ' + nodeIds[i]);
    nodes.push(n);
  }

  var result;
  if (operation === 'UNION')     result = figma.union(nodes, nodes[0].parent);
  else if (operation === 'SUBTRACT')  result = figma.subtract(nodes, nodes[0].parent);
  else if (operation === 'INTERSECT') result = figma.intersect(nodes, nodes[0].parent);
  else if (operation === 'EXCLUDE')   result = figma.exclude(nodes, nodes[0].parent);
  else throw new Error('Unknown boolean operation: ' + operation);

  if (name) result.name = name;
  selectAndFocus([result]);
  return nodeInfo(result);
}

// W-005 — Layout grids
async function setLayoutGrid(params) {
  var node = await figma.getNodeByIdAsync(params.nodeId);
  if (!node) throw new Error('Node ' + params.nodeId + ' not found');
  if (!('layoutGrids' in node)) throw new Error('Node does not support layout grids');

  var grids = params.grids;
  if (!Array.isArray(grids)) throw new Error('grids must be an array');

  node.layoutGrids = grids.map(function(g) {
    var grid = {
      pattern: g.pattern || 'COLUMNS',
      visible: g.visible !== false,
      color: g.color
        ? { r: g.color.r, g: g.color.g, b: g.color.b, a: (g.color.a != null) ? g.color.a : 0.1 }
        : { r: 0.6, g: 0.6, b: 1, a: 0.1 },
    };
    if (g.pattern === 'GRID') {
      grid.sectionSize = (g.sectionSize != null) ? g.sectionSize : 8;
    } else {
      // COLUMNS or ROWS
      grid.count = (g.count != null) ? g.count : 12;
      grid.gutterSize = (g.gutterSize != null) ? g.gutterSize : 16;
      grid.offset = (g.offset != null) ? g.offset : 0;
      grid.alignment = g.alignment || 'STRETCH';
      if (g.sectionSize != null) grid.sectionSize = g.sectionSize;
    }
    return grid;
  });

  return nodeInfo(node);
}

// W-006 — Named node registry (persisted in figma.clientStorage per document)
async function registerNode(params) {
  var alias = params.alias;
  var nodeId = params.nodeId;
  if (!alias || !nodeId) throw new Error('alias and nodeId are required');

  var key = 'node-registry-' + figma.root.id;
  var raw = await figma.clientStorage.getAsync(key);
  var registry = raw ? JSON.parse(raw) : {};
  registry[alias] = nodeId;
  await figma.clientStorage.setAsync(key, JSON.stringify(registry));
  return { alias: alias, nodeId: nodeId, registered: true };
}

async function resolveNode(params) {
  var alias = params.alias;
  if (!alias) throw new Error('alias is required');

  var key = 'node-registry-' + figma.root.id;
  var raw = await figma.clientStorage.getAsync(key);
  var registry = raw ? JSON.parse(raw) : {};

  if (!registry[alias]) throw new Error('Alias not found: "' + alias + '". Use register_node to create it.');
  return { alias: alias, nodeId: registry[alias] };
}

// F-005 — Color token registry (persisted in clientStorage alongside node registry)

function colorRegistryKey() {
  return 'color-registry-' + figma.root.id;
}

async function getColorRegistry() {
  var raw = await figma.clientStorage.getAsync(colorRegistryKey());
  return raw ? JSON.parse(raw) : {};
}

async function saveColorRegistry(registry) {
  await figma.clientStorage.setAsync(colorRegistryKey(), JSON.stringify(registry));
}

async function registerColor(params) {
  var alias = params.alias;
  var r = params.r;
  var g = params.g;
  var b = params.b;
  var a = (params.a != null) ? params.a : 1;
  if (!alias) throw new Error('alias is required');
  if (r == null || g == null || b == null) throw new Error('r, g, b are required (0–1)');
  var registry = await getColorRegistry();
  registry[alias] = { r: r, g: g, b: b, a: a };
  await saveColorRegistry(registry);
  return { alias: alias, r: r, g: g, b: b, a: a, registered: true };
}

async function resolveColor(params) {
  var alias = params.alias;
  if (!alias) throw new Error('alias is required');
  var registry = await getColorRegistry();
  if (!registry[alias]) throw new Error('Color alias not found: "' + alias + '". Use register_color to create it.');
  var c = registry[alias];
  return { alias: alias, r: c.r, g: c.g, b: c.b, a: c.a };
}

async function listColors() {
  var registry = await getColorRegistry();
  var colors = [];
  var keys = Object.keys(registry);
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var c = registry[key];
    colors.push({ alias: key, r: c.r, g: c.g, b: c.b, a: c.a });
  }
  return { colors: colors };
}

// W-007 — Viewport screenshot (export current page as PNG)
async function screenshotCurrentPage(params) {
  var scale = (params && params.scale != null) ? params.scale : 1;
  // Export all top-level nodes on the current page at the requested scale.
  // Figma does not expose a direct viewport screenshot API from the plugin sandbox,
  // so we export the full page bounding box by temporarily selecting all nodes.
  var page = figma.currentPage;
  await page.loadAsync();
  if (page.children.length === 0) return { base64: '', note: 'Page is empty' };

  // Use the first top-level node's exportAsync as a proxy, or export all children
  // wrapped in a group temporarily. Simpler: export page.children[0] with fill,
  // or use a direct approach: export the page itself.
  var bytes = await page.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: scale } });

  // Encode to base64 in chunks (sandbox-safe, no TextDecoder needed)
  var CHUNK = 8192;
  var result = '';
  for (var i = 0; i < bytes.length; i += CHUNK) {
    var chunk = bytes.subarray(i, i + CHUNK);
    result += String.fromCharCode.apply(null, chunk);
  }
  return { base64: btoa(result), scale: scale };
}

// W-008 — Library components (from linked team libraries)
async function getLibraryComponents(params) {
  var query = params.query ? params.query.toLowerCase() : null;
  // figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync is for variables;
  // for components we use figma.teamLibrary.getComponentSetsInFileAsync — however
  // this requires the Plugin API with the 'teamlibrary' permission in the manifest.
  // We return local components plus a note if team library access is unavailable.
  await figma.loadAllPagesAsync();
  var local = figma.root.findAllWithCriteria({ types: ['COMPONENT'] });
  var filtered = query
    ? local.filter(function(c) { return c.name.toLowerCase().indexOf(query) !== -1; })
    : local;

  return {
    components: filtered.map(function(c) {
      return { id: c.id, name: c.name, key: c.key || null, description: c.description || '' };
    }),
    note: 'Returns local components only. Team library access requires additional manifest permissions.',
  };
}

// W-009 — Masking
async function createMask(params) {
  var maskNode = await figma.getNodeByIdAsync(params.maskNodeId);
  if (!maskNode) throw new Error('Mask node not found: ' + params.maskNodeId);
  var targetNode = await figma.getNodeByIdAsync(params.targetNodeId);
  if (!targetNode) throw new Error('Target node not found: ' + params.targetNodeId);

  // Both nodes must share a parent. Group them, then set the bottom one as mask.
  var parent = maskNode.parent;
  if (!parent) throw new Error('Mask node has no parent');

  // Ensure mask node is positioned below target in the layer stack (bottom = mask).
  var group = figma.group([maskNode, targetNode], parent);
  // In Figma, the bottom-most child of a group becomes the mask when isMask = true.
  // Reorder: maskNode at index 0 (bottom), targetNode at index 1 (top).
  group.insertChild(0, maskNode);
  group.insertChild(1, targetNode);
  maskNode.isMask = true;

  group.name = params.name || (maskNode.name + ' mask');
  selectAndFocus([group]);
  return nodeInfo(group);
}

// ─── Styles ──────────────────────────────────────────────────────────────────

async function getStyles() {
  const paintStyles = (await figma.getLocalPaintStylesAsync()).map(s => ({
    id: s.id,
    name: s.name,
    type: 'PAINT',
    paints: s.paints,
  }));
  const textStyles = (await figma.getLocalTextStylesAsync()).map(s => ({
    id: s.id,
    name: s.name,
    type: 'TEXT',
    fontSize: s.fontSize,
    fontName: s.fontName,
  }));
  return { paintStyles, textStyles };
}

async function applyStyle(params) {
  const { nodeId, styleId, styleType } = params;
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  const style = figma.getStyleById(styleId);
  if (!style) throw new Error(`Style ${styleId} not found`);
  if (styleType === 'fill' || style.type === 'PAINT') {
    if (!('fillStyleId' in node)) throw new Error(`Node does not support fill styles`);
    node.fillStyleId = styleId;
  } else if (styleType === 'text' || style.type === 'TEXT') {
    if (!('textStyleId' in node)) throw new Error(`Node does not support text styles`);
    node.textStyleId = styleId;
  }
  return nodeInfo(node);
}

async function getComponents() {
  // findAllWithCriteria traverses all pages — must load them first in dynamic-page mode (INC-012).
  await figma.loadAllPagesAsync();
  var components = figma.root.findAllWithCriteria({ types: ['COMPONENT'] });
  return {
    components: components.map(function(c) {
      return Object.assign({}, nodeInfo(c), { description: c.description || '' });
    }),
  };
}

async function getAvailableFonts(params) {
  var query = params.query ? params.query.toLowerCase() : null;
  var all = await figma.listAvailableFontsAsync();
  var filtered = query
    ? all.filter(function(f) { return f.fontName.family.toLowerCase().indexOf(query) !== -1; })
    : all;
  var families = {};
  filtered.forEach(function(f) {
    var fam = f.fontName.family;
    if (!families[fam]) families[fam] = [];
    families[fam].push(f.fontName.style);
  });
  return { families: families, total: filtered.length };
}

// ─── Export ──────────────────────────────────────────────────────────────────

async function exportNodeAsSvg(params) {
  var nodeId = params.nodeId;
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (!('exportAsync' in node)) throw new Error('Node ' + nodeId + ' cannot be exported');
  var bytes = await node.exportAsync({ format: 'SVG' });
  // TextDecoder is not available in the Figma plugin sandbox (INC-005).
  // SVG output from Figma is ASCII-safe (special chars are entity-escaped),
  // so chunked String.fromCharCode is a correct and safe replacement.
  var svg = '';
  var chunkSize = 8192;
  for (var i = 0; i < bytes.length; i += chunkSize) {
    svg += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return { svg: svg, nodeId: nodeId };
}

async function exportNodeAsPng(params) {
  var nodeId = params.nodeId;
  var scale = (params.scale != null) ? params.scale : 2;
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error('Node ' + nodeId + ' not found');
  if (!('exportAsync' in node)) throw new Error('Node ' + nodeId + ' cannot be exported');
  var bytes = await node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: scale } });
  // Chunked btoa — String.fromCharCode.apply(null, largeArray) exceeds the JS call stack
  // argument limit for large PNG exports. Process in 8192-byte chunks instead.
  var result = '';
  var chunkSize = 8192;
  for (var i = 0; i < bytes.length; i += chunkSize) {
    result += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  var base64 = btoa(result);
  return { base64: base64, nodeId: nodeId, scale: scale };
}

// ─── Health ──────────────────────────────────────────────────────────────────

async function healthCheck() {
  return {
    status: 'ok',
    plugin: 'Figma Vector MCP',
    version: '0.3.3',
    currentPage: { id: figma.currentPage.id, name: figma.currentPage.name },
    timestamp: Date.now(),
  };
}
