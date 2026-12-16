"use strict";
(() => {
  // src/figma-plugin/code.src.js
  function uniqBy(arr, predicate) {
    const cb = typeof predicate === "function" ? predicate : (o) => o[predicate];
    return Array.from(
      arr.reduce(function(map, item) {
        const key = item === null || item === void 0 ? item : cb(item);
        map.has(key) || map.set(key, item);
        return map;
      }, /* @__PURE__ */ new Map()).values()
    );
  }
  async function setCharacters(node, characters, options) {
    const fallbackFont = options && options.fallbackFont || { family: "Roboto", style: "Regular" };
    try {
      if (node.fontName === figma.mixed) {
        if (options && options.smartStrategy === "prevail") {
          const fontHashTree = {};
          for (let i = 1; i < node.characters.length; i++) {
            const charFont = node.getRangeFontName(i - 1, i);
            const key = `${charFont.family}::${charFont.style}`;
            fontHashTree[key] = fontHashTree[key] ? fontHashTree[key] + 1 : 1;
          }
          const prevailedTreeItem = Object.entries(fontHashTree).sort((a, b) => b[1] - a[1])[0];
          const [family, style] = prevailedTreeItem[0].split("::");
          const prevailedFont = { family, style };
          await figma.loadFontAsync(prevailedFont);
          node.fontName = prevailedFont;
        } else if (options && options.smartStrategy === "strict") {
          return setCharactersWithStrictMatchFont(node, characters, fallbackFont);
        } else if (options && options.smartStrategy === "experimental") {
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
      console.warn("Failed to set characters. Skipped.", err);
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
        const [start, end] = range.split("_");
        const [family, style] = fontHashTree[range].split("::");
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
    const newLinesPos = getDelimiterPos(node.characters, "\n");
    newLinesPos.forEach(([newLinesRangeStart, newLinesRangeEnd]) => {
      const newLinesRangeFont = node.getRangeFontName(newLinesRangeStart, newLinesRangeEnd);
      if (newLinesRangeFont === figma.mixed) {
        const spacesPos = getDelimiterPos(node.characters, " ", newLinesRangeStart, newLinesRangeEnd);
        spacesPos.forEach(([spacesRangeStart, spacesRangeEnd]) => {
          const spacesRangeFont = node.getRangeFontName(spacesRangeStart, spacesRangeEnd);
          if (spacesRangeFont === figma.mixed) {
            const f = node.getRangeFontName(spacesRangeStart, spacesRangeStart[0]);
            fontTree.push({ start: spacesRangeStart, delimiter: " ", family: f.family, style: f.style });
          } else {
            fontTree.push({ start: spacesRangeStart, delimiter: " ", family: spacesRangeFont.family, style: spacesRangeFont.style });
          }
        });
      } else {
        fontTree.push({ start: newLinesRangeStart, delimiter: "\n", family: newLinesRangeFont.family, style: newLinesRangeFont.style });
      }
    });
    return fontTree.sort((a, b) => +a.start - +b.start).map(({ family, style, delimiter }) => ({ family, style, delimiter }));
  }
  async function setCharactersWithSmartMatchFont(node, characters, fallbackFont) {
    const rangeTree = buildLinearOrder(node);
    const fontsToLoad = uniqBy(rangeTree, ({ family, style }) => `${family}::${style}`).map(({ family, style }) => ({ family, style }));
    await Promise.all(fontsToLoad.concat([fallbackFont]).map(function(f) {
      return figma.loadFontAsync(f);
    }));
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
  figma.showUI(__html__, { width: 320, height: 420 });
  (async () => {
    const lastChannel = await figma.clientStorage.getAsync("lastChannel");
    const lastUrl = await figma.clientStorage.getAsync("lastUrl");
    figma.ui.postMessage({ type: "init", lastChannel: lastChannel || "", lastUrl: lastUrl || "ws://localhost:3055" });
  })();
  figma.ui.onmessage = async (msg) => {
    if (msg.type === "notify") {
      figma.notify(msg.message);
      return;
    }
    if (msg.type === "persist-channel") {
      await figma.clientStorage.setAsync("lastChannel", msg.channel);
      await figma.clientStorage.setAsync("lastUrl", msg.url);
      return;
    }
    if (msg.type === "execute-command") {
      let result;
      try {
        result = await handleCommand(msg.command, msg.params);
        figma.ui.postMessage({ type: "command-result", id: msg.id, result });
      } catch (err) {
        figma.ui.postMessage({ type: "command-error", id: msg.id, error: err.message || String(err) });
      }
    }
  };
  async function handleCommand(command, params) {
    switch (command) {
      // ── Vector creation (primary) ──
      case "create_vector_from_svg":
        return createVectorFromSvg(params);
      case "create_path":
        return createPath(params);
      case "create_polyline":
        return createPolyline(params);
      // ── Primitives ──
      case "create_frame":
        return createFrame(params);
      case "create_rectangle":
        return createRectangle(params);
      case "create_ellipse":
        return createEllipse(params);
      case "create_text":
        return createText(params);
      // ── Gradient ──
      case "set_gradient_fill":
        return setGradientFill(params);
      // ── Layout ──
      case "set_auto_layout":
        return setAutoLayout(params);
      // ── Components ──
      case "create_component":
        return createComponent(params);
      case "create_instance":
        return createInstance(params);
      // ── Node manipulation ──
      case "set_fill_color":
        return setFillColor(params);
      case "set_stroke":
        return setStroke(params);
      case "set_stroke_color":
        return setStrokeColor(params);
      case "set_text_style":
        return setTextStyle(params);
      case "set_corner_radius":
        return setCornerRadius(params);
      case "move_node":
        return moveNode(params);
      case "resize_node":
        return resizeNode(params);
      case "delete_node":
        return deleteNode(params);
      case "clone_node":
        return cloneNode(params);
      case "set_opacity":
        return setOpacity(params);
      case "rename_node":
        return renameNode(params);
      case "set_visibility":
        return setVisibility(params);
      case "reorder_node":
        return reorderNode(params);
      case "set_effect":
        return setEffect(params);
      case "set_blend_mode":
        return setBlendMode(params);
      case "set_image_fill":
        return setImageFill(params);
      case "group_nodes":
        return groupNodes(params);
      case "ungroup_nodes":
        return ungroupNodes(params);
      // ── Batch ──
      case "create_batch":
        return createBatch(params);
      case "batch_set_properties":
        return batchSetProperties(params);
      // ── Document / selection ──
      case "get_document_info":
        return getDocumentInfo();
      case "find_nodes":
        return findNodes(params);
      case "create_page":
        return createPage(params);
      case "duplicate_frame_to_page":
        return duplicateFrameToPage(params);
      case "get_selection":
        return getSelection();
      case "get_node_info":
        return getNodeInfo(params);
      case "set_focus":
        return setFocus(params);
      case "get_page_list":
        return getPageList();
      case "switch_page":
        return switchPage(params);
      // ── Wishlist tools ──
      case "boolean_operation":
        return booleanOperation(params);
      case "set_layout_grid":
        return setLayoutGrid(params);
      case "register_node":
        return registerNode(params);
      case "resolve_node":
        return resolveNode(params);
      case "screenshot_current_page":
        return screenshotCurrentPage(params);
      case "get_library_components":
        return getLibraryComponents(params);
      case "create_mask":
        return createMask(params);
      // ── Color registry (F-005) ──
      case "register_color":
        return registerColor(params);
      case "resolve_color":
        return resolveColor(params);
      case "list_colors":
        return listColors();
      // ── Styles ──
      case "get_styles":
        return getStyles();
      case "apply_style":
        return applyStyle(params);
      case "get_components":
        return getComponents();
      case "get_available_fonts":
        return getAvailableFonts(params);
      // ── Export ──
      case "export_node_as_svg":
        return exportNodeAsSvg(params);
      case "export_node_as_png":
        return exportNodeAsPng(params);
      // ── Health ──
      case "health_check":
        return healthCheck();
      default:
        throw new Error(`Unknown command: ${command}`);
    }
  }
  function nodeInfo(node) {
    return { id: node.id, name: node.name, type: node.type };
  }
  async function resolveParent(parentId) {
    if (!parentId) return figma.currentPage;
    const parent = await figma.getNodeByIdAsync(parentId);
    if (!parent || !("appendChild" in parent)) throw new Error(`Parent node ${parentId} not found or cannot contain children`);
    return parent;
  }
  function applyPosition(node, x, y) {
    node.x = x != null ? x : 0;
    node.y = y != null ? y : 0;
  }
  function selectAndFocus(nodes) {
    figma.currentPage.selection = nodes;
    if (!nodes.every(isInView)) figma.viewport.scrollAndZoomIntoView(nodes);
  }
  function isInView(node) {
    const box = node.absoluteBoundingBox;
    const view = figma.viewport.bounds;
    if (!box || !view) return false;
    return box.x >= view.x && box.y >= view.y && box.x + box.width <= view.x + view.width && box.y + box.height <= view.y + view.height;
  }
  function sanitizeSvg(svg) {
    return svg.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "").replace(/<animate[^>]*\/>/gi, "").replace(/<animate[^>]*>[\s\S]*?<\/animate>/gi, "").replace(/<animateTransform[^>]*\/>/gi, "").replace(/<animateTransform[^>]*>[\s\S]*?<\/animateTransform>/gi, "").replace(/<defs[\s\S]*?<\/defs>/gi, "").replace(/fill="url\([^)]*\)"/gi, 'fill="none"').replace(/stroke="url\([^)]*\)"/gi, 'stroke="none"').replace(/fill:url\([^)]*\)/gi, "fill:none").replace(/stroke:url\([^)]*\)/gi, "stroke:none");
  }
  function rgbaToFigma(r, g, b, a = 1) {
    return { r, g, b, a };
  }
  function svgPaint(attr, color) {
    const channels = [color.r, color.g, color.b].map((c) => Math.round(c * 255)).join(",");
    const alpha = color.a != null ? ` ${attr}-opacity="${color.a}"` : "";
    return `${attr}="rgb(${channels})"${alpha}`;
  }
  function fitFrameToContent(frame) {
    frame.clipsContent = false;
    const right = frame.children.reduce((max, c) => Math.max(max, c.x + c.width), 1);
    const bottom = frame.children.reduce((max, c) => Math.max(max, c.y + c.height), 1);
    frame.resizeWithoutConstraints(right, bottom);
  }
  async function createVectorFromSvg(params) {
    const { svg, x, y, name, parentId, fitToContent } = params;
    if (!svg) throw new Error("svg parameter is required");
    const clean = sanitizeSvg(svg);
    const node = figma.createNodeFromSvg(clean);
    node.name = name || "Vector";
    if (fitToContent) fitFrameToContent(node);
    applyPosition(node, x, y);
    (await resolveParent(parentId)).appendChild(node);
    selectAndFocus([node]);
    return nodeInfo(node);
  }
  async function createPath(params) {
    const { d, x, y, name, parentId, fillColor, strokeColor, strokeWeight } = params;
    if (!d) throw new Error("d parameter is required");
    const w = 100, h = 100;
    const fill = fillColor ? svgPaint("fill", fillColor) : 'fill="none"';
    const stroke = strokeColor ? `${svgPaint("stroke", strokeColor)} stroke-width="${strokeWeight || 1}"` : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path d="${d}" ${fill} ${stroke}/></svg>`;
    return createVectorFromSvg({ svg, x, y, name: name || "Path", parentId, fitToContent: true });
  }
  async function createPolyline(params) {
    const { points, x, y, name, parentId, strokeColor, strokeWeight = 1, closed = false } = params;
    if (!points || !Array.isArray(points) || points.length < 2) throw new Error("points must be an array of at least 2 [x,y] pairs");
    const pts = points.map(([px, py]) => `${px},${py}`).join(" ");
    const tag = closed ? "polygon" : "polyline";
    const stroke = svgPaint("stroke", strokeColor || { r: 0, g: 0, b: 0 });
    const fill = closed ? strokeColor ? "none" : "none" : "none";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><${tag} points="${pts}" fill="${fill}" ${stroke} stroke-width="${strokeWeight}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return createVectorFromSvg({ svg, x, y, name: name || "Polyline", parentId, fitToContent: true });
  }
  async function createFrame(params) {
    const { x, y, width = 100, height = 100, name, parentId, fillColor } = params;
    const node = figma.createFrame();
    node.name = name || "Frame";
    node.resize(width, height);
    applyPosition(node, x, y);
    if (fillColor) node.fills = [{ type: "SOLID", color: rgbaToFigma(fillColor.r, fillColor.g, fillColor.b), opacity: fillColor.a != null ? fillColor.a : 1 }];
    (await resolveParent(parentId)).appendChild(node);
    selectAndFocus([node]);
    return nodeInfo(node);
  }
  async function createRectangle(params) {
    const { x, y, width = 100, height = 100, name, parentId, fillColor } = params;
    const node = figma.createRectangle();
    node.name = name || "Rectangle";
    node.resize(width, height);
    applyPosition(node, x, y);
    if (fillColor) node.fills = [{ type: "SOLID", color: rgbaToFigma(fillColor.r, fillColor.g, fillColor.b), opacity: fillColor.a != null ? fillColor.a : 1 }];
    (await resolveParent(parentId)).appendChild(node);
    selectAndFocus([node]);
    return nodeInfo(node);
  }
  async function createEllipse(params) {
    const { x, y, width = 100, height = 100, name, parentId, fillColor } = params;
    const node = figma.createEllipse();
    node.name = name || "Ellipse";
    node.resize(width, height);
    applyPosition(node, x, y);
    if (fillColor) node.fills = [{ type: "SOLID", color: rgbaToFigma(fillColor.r, fillColor.g, fillColor.b), opacity: fillColor.a != null ? fillColor.a : 1 }];
    (await resolveParent(parentId)).appendChild(node);
    selectAndFocus([node]);
    return nodeInfo(node);
  }
  async function createText(params) {
    var x = params.x;
    var y = params.y;
    var text = params.text != null ? params.text : "";
    var name = params.name;
    var parentId = params.parentId;
    var fontSize = params.fontSize != null ? params.fontSize : 16;
    var fillColor = params.fillColor;
    var fontFamily = params.fontFamily || "Inter";
    var fontStyle = params.fontStyle || "Regular";
    var width = params.width || null;
    var height = params.height || null;
    var textAutoResize = params.textAutoResize || null;
    try {
      await figma.loadFontAsync({ family: fontFamily, style: fontStyle });
    } catch (err) {
      throw new Error(
        'Font not available: "' + fontFamily + " " + fontStyle + '". Call get_available_fonts to list loadable fonts in this environment.'
      );
    }
    var node = figma.createText();
    node.name = name || "Text";
    node.fontName = { family: fontFamily, style: fontStyle };
    await setCharacters(node, text);
    node.fontSize = fontSize;
    applyPosition(node, x, y);
    if (fillColor) node.fills = [{ type: "SOLID", color: rgbaToFigma(fillColor.r, fillColor.g, fillColor.b), opacity: fillColor.a != null ? fillColor.a : 1 }];
    if (width != null) {
      node.textAutoResize = "NONE";
      node.resize(width, height != null ? height : node.height);
      if (textAutoResize) {
        node.textAutoResize = textAutoResize;
      } else {
        node.textAutoResize = "HEIGHT";
      }
    } else if (textAutoResize) {
      node.textAutoResize = textAutoResize;
    }
    (await resolveParent(parentId)).appendChild(node);
    selectAndFocus([node]);
    return nodeInfo(node);
  }
  async function setGradientFill(params) {
    var nodeId = params.nodeId;
    var type = params.type || "LINEAR";
    var stops = params.stops;
    var angle = params.angle != null ? params.angle : 0;
    var center = params.center;
    var gradientTransformOverride = params.gradientTransform;
    if (!stops || !Array.isArray(stops) || stops.length < 2) {
      throw new Error("stops must be an array of at least 2 {color, position} objects");
    }
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (!("fills" in node)) throw new Error("Node " + nodeId + " does not support fills");
    var gradientStops = stops.map(function(s) {
      var c = s.color;
      return {
        position: s.position,
        color: { r: c.r, g: c.g, b: c.b, a: c.a != null ? c.a : 1 }
      };
    });
    var paint;
    if (gradientTransformOverride) {
      var figmaType = "GRADIENT_LINEAR";
      if (type === "RADIAL") figmaType = "GRADIENT_RADIAL";
      if (type === "ANGULAR") figmaType = "GRADIENT_ANGULAR";
      if (type === "DIAMOND") figmaType = "GRADIENT_DIAMOND";
      paint = {
        type: figmaType,
        gradientTransform: gradientTransformOverride,
        gradientStops
      };
    } else if (type === "RADIAL") {
      var cx = center && center[0] != null ? center[0] : 0.5;
      var cy = center && center[1] != null ? center[1] : 0.5;
      paint = {
        type: "GRADIENT_RADIAL",
        gradientTransform: [[1, 0, 0.5 - cx], [0, 1, 0.5 - cy]],
        gradientStops
      };
    } else if (type === "ANGULAR") {
      var rad = (angle - 90) * Math.PI / 180;
      var cos = Math.cos(rad);
      var sin = Math.sin(rad);
      var tx = 0.5 - 0.5 * cos + 0.5 * sin;
      var ty = 0.5 - 0.5 * sin - 0.5 * cos;
      paint = {
        type: "GRADIENT_ANGULAR",
        gradientTransform: [
          [cos, -sin, tx],
          [sin, cos, ty]
        ],
        gradientStops
      };
    } else if (type === "DIAMOND") {
      var dcx = center && center[0] != null ? center[0] : 0.5;
      var dcy = center && center[1] != null ? center[1] : 0.5;
      paint = {
        type: "GRADIENT_DIAMOND",
        gradientTransform: [[1, 0, 0.5 - dcx], [0, 1, 0.5 - dcy]],
        gradientStops
      };
    } else {
      var lrad = (angle - 90) * Math.PI / 180;
      var lcos = Math.cos(lrad);
      var lsin = Math.sin(lrad);
      var ltx = 0.5 - 0.5 * lcos + 0.5 * lsin;
      var lty = 0.5 - 0.5 * lsin - 0.5 * lcos;
      paint = {
        type: "GRADIENT_LINEAR",
        gradientTransform: [
          [lcos, -lsin, ltx],
          [lsin, lcos, lty]
        ],
        gradientStops
      };
    }
    node.fills = [paint];
    return nodeInfo(node);
  }
  async function setAutoLayout(params) {
    var nodeId = params.nodeId;
    var direction = params.direction || "HORIZONTAL";
    var spacing = params.spacing != null ? params.spacing : 0;
    var padding = params.padding;
    var primaryAxisAlign = params.primaryAxisAlign || "MIN";
    var counterAxisAlign = params.counterAxisAlign || "MIN";
    var wrap = params.wrap || false;
    var primaryAxisSizingMode = params.primaryAxisSizingMode || null;
    var counterAxisSizingMode = params.counterAxisSizingMode || null;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (node.type !== "FRAME") throw new Error("set_auto_layout only works on frames (type FRAME, got " + node.type + ")");
    if (direction === "NONE") {
      node.layoutMode = "NONE";
      return nodeInfo(node);
    }
    node.layoutMode = direction;
    node.itemSpacing = spacing;
    node.primaryAxisAlignItems = primaryAxisAlign;
    node.counterAxisAlignItems = counterAxisAlign;
    node.layoutWrap = wrap ? "WRAP" : "NO_WRAP";
    if (primaryAxisSizingMode) node.primaryAxisSizingMode = primaryAxisSizingMode;
    if (counterAxisSizingMode) node.counterAxisSizingMode = counterAxisSizingMode;
    if (padding != null) {
      if (typeof padding === "number") {
        node.paddingTop = padding;
        node.paddingRight = padding;
        node.paddingBottom = padding;
        node.paddingLeft = padding;
      } else {
        if (padding.top != null) node.paddingTop = padding.top;
        if (padding.right != null) node.paddingRight = padding.right;
        if (padding.bottom != null) node.paddingBottom = padding.bottom;
        if (padding.left != null) node.paddingLeft = padding.left;
      }
    }
    return nodeInfo(node);
  }
  async function createComponent(params) {
    var nodeId = params.nodeId;
    var name = params.name;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (!("clone" in node)) throw new Error("Node " + nodeId + " cannot be converted to a component");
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
    if (!component) throw new Error("Component " + componentId + " not found");
    if (component.type !== "COMPONENT") throw new Error("Node " + componentId + " is not a COMPONENT");
    var instance = component.createInstance();
    if (name) instance.name = name;
    if (x != null) instance.x = x;
    if (y != null) instance.y = y;
    (await resolveParent(parentId)).appendChild(instance);
    selectAndFocus([instance]);
    return nodeInfo(instance);
  }
  async function setFillColor(params) {
    const { nodeId, r, g, b, a = 1 } = params;
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    if (!("fills" in node)) throw new Error(`Node ${nodeId} does not support fills`);
    node.fills = [{ type: "SOLID", color: rgbaToFigma(r, g, b), opacity: a }];
    return nodeInfo(node);
  }
  async function setStrokeColor(params) {
    const { nodeId, r, g, b, a = 1, weight } = params;
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    if (!("strokes" in node)) throw new Error(`Node ${nodeId} does not support strokes`);
    node.strokes = [{ type: "SOLID", color: rgbaToFigma(r, g, b), opacity: a }];
    if (weight != null && "strokeWeight" in node) node.strokeWeight = weight;
    return nodeInfo(node);
  }
  async function setStroke(params) {
    var nodeId = params.nodeId;
    var color = params.color;
    var weight = params.weight;
    var position = params.position;
    var dashPattern = params.dashPattern;
    var lineCap = params.lineCap;
    var lineJoin = params.lineJoin;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (!("strokes" in node)) throw new Error("Node " + nodeId + " does not support strokes");
    if (color) {
      node.strokes = [{ type: "SOLID", color: rgbaToFigma(color.r, color.g, color.b), opacity: color.a != null ? color.a : 1 }];
    }
    if (weight != null && "strokeWeight" in node) node.strokeWeight = weight;
    if (position && "strokeAlign" in node) node.strokeAlign = position;
    if (dashPattern && Array.isArray(dashPattern) && "dashPattern" in node) node.dashPattern = dashPattern;
    if (lineCap && "strokeCap" in node) node.strokeCap = lineCap;
    if (lineJoin && "strokeJoin" in node) node.strokeJoin = lineJoin;
    return nodeInfo(node);
  }
  async function setTextStyle(params) {
    var nodeId = params.nodeId;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (node.type !== "TEXT") throw new Error("Node " + nodeId + " is not a text node");
    var family = params.fontFamily || (node.fontName && node.fontName !== figma.mixed ? node.fontName.family : "Inter");
    var style = params.fontStyle || (node.fontName && node.fontName !== figma.mixed ? node.fontName.style : "Regular");
    await figma.loadFontAsync({ family, style });
    if (params.fontFamily || params.fontStyle) node.fontName = { family, style };
    if (params.fontSize != null) node.fontSize = params.fontSize;
    if (params.letterSpacing != null) node.letterSpacing = { value: params.letterSpacing, unit: "PIXELS" };
    if (params.lineHeight != null) {
      node.lineHeight = params.lineHeight === "AUTO" ? { unit: "AUTO" } : { value: params.lineHeight, unit: "PIXELS" };
    }
    if (params.textAlign) node.textAlignHorizontal = params.textAlign;
    if (params.fillColor) {
      var fc = params.fillColor;
      node.fills = [{ type: "SOLID", color: rgbaToFigma(fc.r, fc.g, fc.b), opacity: fc.a != null ? fc.a : 1 }];
    }
    if (params.width != null) {
      node.textAutoResize = "NONE";
      node.resize(params.width, params.height != null ? params.height : node.height);
      node.textAutoResize = params.textAutoResize || "HEIGHT";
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
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (!("cornerRadius" in node)) throw new Error("Node " + nodeId + " does not support corner radius");
    var hasIndividual = params.topLeft != null || params.topRight != null || params.bottomLeft != null || params.bottomRight != null;
    if (hasIndividual) {
      if (params.topLeft != null) node.topLeftRadius = params.topLeft;
      if (params.topRight != null) node.topRightRadius = params.topRight;
      if (params.bottomLeft != null) node.bottomLeftRadius = params.bottomLeft;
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
    if (!("x" in node)) throw new Error(`Node ${nodeId} cannot be moved`);
    node.x = x;
    node.y = y;
    return nodeInfo(node);
  }
  async function resizeNode(params) {
    const { nodeId, width, height } = params;
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    if (!("resize" in node)) throw new Error(`Node ${nodeId} cannot be resized`);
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
    if (!("clone" in node)) throw new Error(`Node ${nodeId} cannot be cloned`);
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
    if (!("opacity" in node)) throw new Error(`Node ${nodeId} does not support opacity`);
    node.opacity = Math.max(0, Math.min(1, opacity));
    return nodeInfo(node);
  }
  async function renameNode(params) {
    var nodeId = params.nodeId;
    var name = params.name;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    node.name = name;
    return { id: node.id, name: node.name, type: node.type };
  }
  async function setVisibility(params) {
    var nodeId = params.nodeId;
    var visible = params.visible;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (!("visible" in node)) throw new Error("Node " + nodeId + " does not support visibility");
    node.visible = visible;
    return { id: node.id, name: node.name, type: node.type, visible: node.visible };
  }
  async function reorderNode(params) {
    var nodeId = params.nodeId;
    var action = params.action || null;
    var index = params.index != null ? params.index : null;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    var parent = node.parent;
    if (!parent) throw new Error("Node " + nodeId + " has no parent");
    var siblings = parent.children;
    var currentIndex = siblings.indexOf(node);
    var targetIndex;
    if (index != null) {
      targetIndex = Math.max(0, Math.min(siblings.length - 1, index));
    } else if (action === "BRING_TO_FRONT") {
      targetIndex = siblings.length - 1;
    } else if (action === "SEND_TO_BACK") {
      targetIndex = 0;
    } else if (action === "BRING_FORWARD") {
      targetIndex = Math.min(siblings.length - 1, currentIndex + 1);
    } else if (action === "SEND_BACKWARD") {
      targetIndex = Math.max(0, currentIndex - 1);
    } else {
      throw new Error("reorder_node: provide action or index");
    }
    parent.insertChild(targetIndex, node);
    return { id: node.id, name: node.name, type: node.type, index: targetIndex };
  }
  async function setEffect(params) {
    var nodeId = params.nodeId;
    var effects = params.effects;
    var mode = params.mode || "REPLACE";
    if (!Array.isArray(effects)) throw new Error("effects must be an array");
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (!("effects" in node)) throw new Error("Node " + nodeId + " does not support effects");
    var mapped = effects.map(function(e) {
      var base = {
        type: e.type,
        visible: e.visible !== false,
        radius: e.blur != null ? e.blur : 4
      };
      if (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW") {
        var c = e.color || { r: 0, g: 0, b: 0, a: 0.25 };
        base.color = { r: c.r, g: c.g, b: c.b, a: c.a != null ? c.a : 0.25 };
        base.offset = e.offset || { x: 0, y: 4 };
        base.spread = e.spread != null ? e.spread : 0;
        base.blendMode = "NORMAL";
      }
      return base;
    });
    node.effects = mode === "APPEND" ? Array.from(node.effects).concat(mapped) : mapped;
    return nodeInfo(node);
  }
  async function setBlendMode(params) {
    var node = await figma.getNodeByIdAsync(params.nodeId);
    if (!node) throw new Error("Node " + params.nodeId + " not found");
    if (!("blendMode" in node)) throw new Error("Node " + params.nodeId + " does not support blend modes");
    node.blendMode = params.mode;
    return nodeInfo(node);
  }
  async function setImageFill(params) {
    var node = await figma.getNodeByIdAsync(params.nodeId);
    if (!node) throw new Error("Node " + params.nodeId + " not found");
    if (!("fills" in node)) throw new Error("Node " + params.nodeId + " does not support fills");
    var b64 = params.base64;
    var binary = atob(b64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    var image = figma.createImage(bytes);
    var scaleMode = params.scaleMode || "FILL";
    var opacity = params.opacity != null ? params.opacity : 1;
    node.fills = [{
      type: "IMAGE",
      imageHash: image.hash,
      scaleMode,
      opacity
    }];
    return nodeInfo(node);
  }
  async function groupNodes(params) {
    const { nodeIds, name, parentId } = params;
    if (!nodeIds || !Array.isArray(nodeIds) || nodeIds.length < 1) throw new Error("nodeIds must be a non-empty array");
    const nodes = await Promise.all(nodeIds.map(async (id) => {
      const n = await figma.getNodeByIdAsync(id);
      if (!n) throw new Error(`Node ${id} not found`);
      return n;
    }));
    const parent = await resolveParent(parentId);
    const group = figma.group(nodes, parent);
    group.name = name || "Group";
    selectAndFocus([group]);
    return nodeInfo(group);
  }
  async function ungroupNodes(params) {
    const { nodeId } = params;
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    if (node.type !== "GROUP") throw new Error(`Node ${nodeId} is not a group`);
    const ungrouped = figma.ungroup(node);
    const results = Array.isArray(ungrouped) ? ungrouped : [ungrouped];
    selectAndFocus(results);
    return { ungrouped: results.map(nodeInfo) };
  }
  function resolveBatchRefs(params, results) {
    if (!params || typeof params !== "object") return params;
    var resolved = {};
    var keys = Object.keys(params);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var val = params[key];
      if (typeof val === "string") {
        if (val === "$prev") {
          var last = results.length > 0 ? results[results.length - 1] : null;
          val = last && last.result != null ? last.result : val;
        } else if (val === "$prev.id") {
          var lastR = results.length > 0 ? results[results.length - 1] : null;
          val = lastR && lastR.result && lastR.result.id != null ? lastR.result.id : val;
        } else {
          var m = val.match(/^\$results\.(\d+)\.(.+)$/);
          if (m) {
            var idx = parseInt(m[1], 10);
            var field = m[2];
            if (idx < results.length && results[idx].result != null) {
              val = results[idx].result[field] !== void 0 ? results[idx].result[field] : val;
            }
          }
        }
      } else if (val && typeof val === "object" && !Array.isArray(val)) {
        val = resolveBatchRefs(val, results);
      }
      resolved[key] = val;
    }
    return resolved;
  }
  async function createBatch(params) {
    const { commands } = params;
    if (!commands || !Array.isArray(commands)) throw new Error("commands must be an array");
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
  async function getDocumentInfo() {
    await figma.currentPage.loadAsync();
    const page = figma.currentPage;
    return {
      name: figma.root.name,
      currentPage: { id: page.id, name: page.name, childCount: page.children.length },
      pages: figma.root.children.map((p) => ({ id: p.id, name: p.name })),
      children: page.children.map(nodeInfo)
    };
  }
  async function getSelection() {
    return {
      selectionCount: figma.currentPage.selection.length,
      selection: figma.currentPage.selection.map(function(n) {
        return Object.assign({}, nodeInfo(n), {
          x: "x" in n ? n.x : void 0,
          y: "y" in n ? n.y : void 0,
          width: "width" in n ? n.width : void 0,
          height: "height" in n ? n.height : void 0
        });
      })
    };
  }
  async function getNodeInfo(params) {
    var nodeId = params.nodeId;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) {
      await figma.loadAllPagesAsync();
      node = await figma.getNodeByIdAsync(nodeId);
    }
    if (!node) throw new Error("Node " + nodeId + " not found");
    var info = Object.assign({}, nodeInfo(node), {
      x: "x" in node ? node.x : void 0,
      y: "y" in node ? node.y : void 0,
      width: "width" in node ? node.width : void 0,
      height: "height" in node ? node.height : void 0,
      opacity: "opacity" in node ? node.opacity : void 0,
      visible: "visible" in node ? node.visible : void 0,
      locked: "locked" in node ? node.locked : void 0,
      children: "children" in node ? node.children.map(nodeInfo) : void 0
    });
    if ("fills" in node && node.fills !== figma.mixed) info.fills = node.fills;
    if ("strokes" in node) info.strokes = node.strokes;
    if ("strokeWeight" in node) info.strokeWeight = node.strokeWeight;
    if ("strokeAlign" in node) info.strokeAlign = node.strokeAlign;
    if ("dashPattern" in node) info.dashPattern = node.dashPattern;
    if ("cornerRadius" in node) {
      info.cornerRadius = node.cornerRadius === figma.mixed ? {
        topLeft: node.topLeftRadius,
        topRight: node.topRightRadius,
        bottomLeft: node.bottomLeftRadius,
        bottomRight: node.bottomRightRadius
      } : node.cornerRadius;
    }
    if ("constraints" in node) info.constraints = node.constraints;
    if ("layoutMode" in node) {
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
    if (node.type === "TEXT") {
      info.characters = node.characters;
      info.fontSize = node.fontSize !== figma.mixed ? node.fontSize : "mixed";
      info.fontName = node.fontName !== figma.mixed ? node.fontName : "mixed";
      info.textAlignHorizontal = node.textAlignHorizontal;
      info.letterSpacing = node.letterSpacing !== figma.mixed ? node.letterSpacing : "mixed";
      info.lineHeight = node.lineHeight !== figma.mixed ? node.lineHeight : "mixed";
      info.textAutoResize = node.textAutoResize;
    }
    if ("effects" in node && node.effects) {
      info.effects = Array.from(node.effects).map(function(e) {
        var out = { type: e.type, visible: e.visible, blur: e.radius };
        if (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW") {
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
      pages: figma.root.children.map((p) => ({ id: p.id, name: p.name }))
    };
  }
  async function switchPage(params) {
    const { pageId, pageName } = params;
    let page;
    if (pageId) {
      page = figma.root.children.find((p) => p.id === pageId);
    } else if (pageName) {
      page = figma.root.children.find((p) => p.name === pageName);
    }
    if (!page) throw new Error(`Page not found: ${pageId || pageName}`);
    await figma.setCurrentPageAsync(page);
    return { id: page.id, name: page.name };
  }
  async function findNodes(params) {
    var query = params.query ? params.query.toLowerCase() : null;
    var types = params.type ? Array.isArray(params.type) ? params.type : [params.type] : null;
    var recursive = params.recursive !== false;
    var page;
    if (params.pageId) {
      page = figma.root.children.find(function(p) {
        return p.id === params.pageId;
      });
      if (!page) throw new Error("Page not found: " + params.pageId);
    } else {
      page = figma.currentPage;
    }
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
          x: "x" in node ? node.x : 0,
          y: "y" in node ? node.y : 0,
          width: "width" in node ? node.width : 0,
          height: "height" in node ? node.height : 0
        });
      }
      if (recursive && "children" in node) {
        node.children.forEach(walk);
      }
    }
    page.children.forEach(walk);
    return { nodes: results };
  }
  async function createPage(params) {
    var name = params.name || "New Page";
    var page = figma.createPage();
    page.name = name;
    return { id: page.id, name: page.name };
  }
  async function duplicateFrameToPage(params) {
    var node = await figma.getNodeByIdAsync(params.nodeId);
    if (!node) throw new Error("Node not found: " + params.nodeId);
    var targetPage = figma.root.children.find(function(p) {
      return p.id === params.targetPageId;
    });
    if (!targetPage) throw new Error("Target page not found: " + params.targetPageId);
    await targetPage.loadAsync();
    var clone = node.clone();
    targetPage.appendChild(clone);
    if (params.x !== void 0) clone.x = params.x;
    if (params.y !== void 0) clone.y = params.y;
    return { id: clone.id, name: clone.name, pageId: targetPage.id, pageName: targetPage.name };
  }
  async function batchSetProperties(params) {
    var operations = params.operations;
    if (!Array.isArray(operations)) throw new Error("operations must be an array");
    var results = [];
    for (var i = 0; i < operations.length; i++) {
      var op = operations[i];
      try {
        var node = await figma.getNodeByIdAsync(op.nodeId);
        if (!node) throw new Error("Node not found: " + op.nodeId);
        if (op.fillColor !== void 0 && "fills" in node) {
          var fc = op.fillColor;
          node.fills = [{ type: "SOLID", color: { r: fc.r, g: fc.g, b: fc.b }, opacity: fc.a !== void 0 ? fc.a : 1 }];
        }
        if (op.strokeColor !== void 0 && "strokes" in node) {
          var sc = op.strokeColor;
          node.strokes = [{ type: "SOLID", color: { r: sc.r, g: sc.g, b: sc.b }, opacity: sc.a !== void 0 ? sc.a : 1 }];
        }
        if (op.opacity !== void 0 && "opacity" in node) {
          node.opacity = op.opacity;
        }
        if (op.x !== void 0 && "x" in node) node.x = op.x;
        if (op.y !== void 0 && "y" in node) node.y = op.y;
        if (op.width !== void 0 && op.height !== void 0 && "resize" in node) {
          node.resize(op.width, op.height);
        } else if (op.width !== void 0 && "resize" in node) {
          node.resize(op.width, node.height);
        } else if (op.height !== void 0 && "resize" in node) {
          node.resize(node.width, op.height);
        }
        results.push({ nodeId: op.nodeId, success: true });
      } catch (e) {
        results.push({ nodeId: op.nodeId, success: false, error: e.message });
      }
    }
    return { results };
  }
  async function booleanOperation(params) {
    var nodeIds = params.nodeIds;
    var operation = params.operation;
    var name = params.name;
    if (!Array.isArray(nodeIds) || nodeIds.length < 2) {
      throw new Error("nodeIds must be an array of at least 2 node IDs");
    }
    var nodes = [];
    for (var i = 0; i < nodeIds.length; i++) {
      var n = await figma.getNodeByIdAsync(nodeIds[i]);
      if (!n) throw new Error("Node not found: " + nodeIds[i]);
      nodes.push(n);
    }
    var result;
    if (operation === "UNION") result = figma.union(nodes, nodes[0].parent);
    else if (operation === "SUBTRACT") result = figma.subtract(nodes, nodes[0].parent);
    else if (operation === "INTERSECT") result = figma.intersect(nodes, nodes[0].parent);
    else if (operation === "EXCLUDE") result = figma.exclude(nodes, nodes[0].parent);
    else throw new Error("Unknown boolean operation: " + operation);
    if (name) result.name = name;
    selectAndFocus([result]);
    return nodeInfo(result);
  }
  async function setLayoutGrid(params) {
    var node = await figma.getNodeByIdAsync(params.nodeId);
    if (!node) throw new Error("Node " + params.nodeId + " not found");
    if (!("layoutGrids" in node)) throw new Error("Node does not support layout grids");
    var grids = params.grids;
    if (!Array.isArray(grids)) throw new Error("grids must be an array");
    node.layoutGrids = grids.map(function(g) {
      var grid = {
        pattern: g.pattern || "COLUMNS",
        visible: g.visible !== false,
        color: g.color ? { r: g.color.r, g: g.color.g, b: g.color.b, a: g.color.a != null ? g.color.a : 0.1 } : { r: 0.6, g: 0.6, b: 1, a: 0.1 }
      };
      if (g.pattern === "GRID") {
        grid.sectionSize = g.sectionSize != null ? g.sectionSize : 8;
      } else {
        grid.count = g.count != null ? g.count : 12;
        grid.gutterSize = g.gutterSize != null ? g.gutterSize : 16;
        grid.offset = g.offset != null ? g.offset : 0;
        grid.alignment = g.alignment || "STRETCH";
        if (g.sectionSize != null) grid.sectionSize = g.sectionSize;
      }
      return grid;
    });
    return nodeInfo(node);
  }
  async function registerNode(params) {
    var alias = params.alias;
    var nodeId = params.nodeId;
    if (!alias || !nodeId) throw new Error("alias and nodeId are required");
    var key = "node-registry-" + figma.root.id;
    var raw = await figma.clientStorage.getAsync(key);
    var registry = raw ? JSON.parse(raw) : {};
    registry[alias] = nodeId;
    await figma.clientStorage.setAsync(key, JSON.stringify(registry));
    return { alias, nodeId, registered: true };
  }
  async function resolveNode(params) {
    var alias = params.alias;
    if (!alias) throw new Error("alias is required");
    var key = "node-registry-" + figma.root.id;
    var raw = await figma.clientStorage.getAsync(key);
    var registry = raw ? JSON.parse(raw) : {};
    if (!registry[alias]) throw new Error('Alias not found: "' + alias + '". Use register_node to create it.');
    return { alias, nodeId: registry[alias] };
  }
  function colorRegistryKey() {
    return "color-registry-" + figma.root.id;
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
    var a = params.a != null ? params.a : 1;
    if (!alias) throw new Error("alias is required");
    if (r == null || g == null || b == null) throw new Error("r, g, b are required (0\u20131)");
    var registry = await getColorRegistry();
    registry[alias] = { r, g, b, a };
    await saveColorRegistry(registry);
    return { alias, r, g, b, a, registered: true };
  }
  async function resolveColor(params) {
    var alias = params.alias;
    if (!alias) throw new Error("alias is required");
    var registry = await getColorRegistry();
    if (!registry[alias]) throw new Error('Color alias not found: "' + alias + '". Use register_color to create it.');
    var c = registry[alias];
    return { alias, r: c.r, g: c.g, b: c.b, a: c.a };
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
    return { colors };
  }
  async function screenshotCurrentPage(params) {
    var scale = params && params.scale != null ? params.scale : 1;
    var page = figma.currentPage;
    await page.loadAsync();
    if (page.children.length === 0) return { base64: "", note: "Page is empty" };
    var bytes = await page.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } });
    var CHUNK = 8192;
    var result = "";
    for (var i = 0; i < bytes.length; i += CHUNK) {
      var chunk = bytes.subarray(i, i + CHUNK);
      result += String.fromCharCode.apply(null, chunk);
    }
    return { base64: btoa(result), scale };
  }
  async function getLibraryComponents(params) {
    var query = params.query ? params.query.toLowerCase() : null;
    await figma.loadAllPagesAsync();
    var local = figma.root.findAllWithCriteria({ types: ["COMPONENT"] });
    var filtered = query ? local.filter(function(c) {
      return c.name.toLowerCase().indexOf(query) !== -1;
    }) : local;
    return {
      components: filtered.map(function(c) {
        return { id: c.id, name: c.name, key: c.key || null, description: c.description || "" };
      }),
      note: "Returns local components only. Team library access requires additional manifest permissions."
    };
  }
  async function createMask(params) {
    var maskNode = await figma.getNodeByIdAsync(params.maskNodeId);
    if (!maskNode) throw new Error("Mask node not found: " + params.maskNodeId);
    var targetNode = await figma.getNodeByIdAsync(params.targetNodeId);
    if (!targetNode) throw new Error("Target node not found: " + params.targetNodeId);
    var parent = maskNode.parent;
    if (!parent) throw new Error("Mask node has no parent");
    var group = figma.group([maskNode, targetNode], parent);
    group.insertChild(0, maskNode);
    group.insertChild(1, targetNode);
    maskNode.isMask = true;
    group.name = params.name || maskNode.name + " mask";
    selectAndFocus([group]);
    return nodeInfo(group);
  }
  async function getStyles() {
    const paintStyles = (await figma.getLocalPaintStylesAsync()).map((s) => ({
      id: s.id,
      name: s.name,
      type: "PAINT",
      paints: s.paints
    }));
    const textStyles = (await figma.getLocalTextStylesAsync()).map((s) => ({
      id: s.id,
      name: s.name,
      type: "TEXT",
      fontSize: s.fontSize,
      fontName: s.fontName
    }));
    return { paintStyles, textStyles };
  }
  async function applyStyle(params) {
    const { nodeId, styleId, styleType } = params;
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    const style = figma.getStyleById(styleId);
    if (!style) throw new Error(`Style ${styleId} not found`);
    if (styleType === "fill" || style.type === "PAINT") {
      if (!("fillStyleId" in node)) throw new Error(`Node does not support fill styles`);
      node.fillStyleId = styleId;
    } else if (styleType === "text" || style.type === "TEXT") {
      if (!("textStyleId" in node)) throw new Error(`Node does not support text styles`);
      node.textStyleId = styleId;
    }
    return nodeInfo(node);
  }
  async function getComponents() {
    await figma.loadAllPagesAsync();
    var components = figma.root.findAllWithCriteria({ types: ["COMPONENT"] });
    return {
      components: components.map(function(c) {
        return Object.assign({}, nodeInfo(c), { description: c.description || "" });
      })
    };
  }
  async function getAvailableFonts(params) {
    var query = params.query ? params.query.toLowerCase() : null;
    var all = await figma.listAvailableFontsAsync();
    var filtered = query ? all.filter(function(f) {
      return f.fontName.family.toLowerCase().indexOf(query) !== -1;
    }) : all;
    var families = {};
    filtered.forEach(function(f) {
      var fam = f.fontName.family;
      if (!families[fam]) families[fam] = [];
      families[fam].push(f.fontName.style);
    });
    return { families, total: filtered.length };
  }
  async function exportNodeAsSvg(params) {
    var nodeId = params.nodeId;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (!("exportAsync" in node)) throw new Error("Node " + nodeId + " cannot be exported");
    var bytes = await node.exportAsync({ format: "SVG" });
    var svg = "";
    var chunkSize = 8192;
    for (var i = 0; i < bytes.length; i += chunkSize) {
      svg += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return { svg, nodeId };
  }
  async function exportNodeAsPng(params) {
    var nodeId = params.nodeId;
    var scale = params.scale != null ? params.scale : 2;
    var node = await figma.getNodeByIdAsync(nodeId);
    if (!node) throw new Error("Node " + nodeId + " not found");
    if (!("exportAsync" in node)) throw new Error("Node " + nodeId + " cannot be exported");
    var bytes = await node.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } });
    var result = "";
    var chunkSize = 8192;
    for (var i = 0; i < bytes.length; i += chunkSize) {
      result += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    var base64 = btoa(result);
    return { base64, nodeId, scale };
  }
  async function healthCheck() {
    return {
      status: "ok",
      plugin: "Figma Vector MCP",
      version: "0.3.4",
      currentPage: { id: figma.currentPage.id, name: figma.currentPage.name },
      timestamp: Date.now()
    };
  }
})();
