#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import WebSocket from "ws";
import { v4 as uuidv4 } from "uuid";

// ─── Config ───────────────────────────────────────────────────────────────────

const WS_PORT = parseInt(process.env.FVMCP_PORT || "3055", 10);
const WS_URL = `ws://localhost:${WS_PORT}`;
const TIMEOUT_MS = parseInt(process.env.FVMCP_TIMEOUT_MS || "10000", 10);

const args = process.argv.slice(2);
const channelArg = args.find(a => a.startsWith("--channel="))?.split("=")[1];
const CHANNEL = channelArg || process.env.FVMCP_CHANNEL || "figma-vector-mcp";

// ─── Logger (stderr only — stdout is reserved for MCP protocol) ───────────────

const log = {
  info:  (m: string) => process.stderr.write(`[INFO]  ${m}\n`),
  warn:  (m: string) => process.stderr.write(`[WARN]  ${m}\n`),
  error: (m: string) => process.stderr.write(`[ERROR] ${m}\n`),
};

// ─── WebSocket state ──────────────────────────────────────────────────────────

let ws: WebSocket | null = null;
let currentChannel: string | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timeout: ReturnType<typeof setTimeout>;
}
const pendingRequests = new Map<string, PendingRequest>();

// ─── WebSocket connection ─────────────────────────────────────────────────────

function connectToFigma() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  log.info(`Connecting to socket relay at ${WS_URL}…`);
  ws = new WebSocket(WS_URL);

  ws.on("open", () => {
    log.info("Connected to socket relay");
    currentChannel = null;
    joinChannel(CHANNEL).catch(e => log.warn(`Auto-join failed: ${e}`));
  });

  ws.on("message", (data: Buffer) => {
    try {
      const json = JSON.parse(data.toString());
      const msg = json.message;
      if (!msg) return;

      if (msg.id && pendingRequests.has(msg.id)) {
        const req = pendingRequests.get(msg.id)!;
        clearTimeout(req.timeout);
        pendingRequests.delete(msg.id);
        if (msg.error) req.reject(new Error(msg.error));
        else req.resolve(msg.result);
      }
    } catch (e) {
      log.error(`Message parse error: ${e}`);
    }
  });

  ws.on("error", (e) => log.error(`WebSocket error: ${e}`));

  ws.on("close", () => {
    log.info("Disconnected from socket relay");
    ws = null;
    currentChannel = null;

    // Reject all in-flight requests
    for (const [id, req] of pendingRequests) {
      clearTimeout(req.timeout);
      req.reject(new Error("Connection closed"));
      pendingRequests.delete(id);
    }

    // Reconnect with backoff
    if (!reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectToFigma();
      }, 2000);
    }
  });
}

// ─── Channel join ─────────────────────────────────────────────────────────────

async function joinChannel(channel: string): Promise<void> {
  if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error("Not connected to socket relay");
  // Join is handled by the relay at transport level — it does not send a response message.
  // Send directly via ws.send() to avoid registering a pendingRequest that would always time out.
  ws.send(JSON.stringify({ type: "join", channel }));
  currentChannel = channel;
  log.info(`Joined channel: ${channel}`);
}

// ─── Command sender ───────────────────────────────────────────────────────────

// Per-tool timeout overrides (ms). Falls back to TIMEOUT_MS global default.
const TOOL_TIMEOUTS: Record<string, number> = {
  health_check:       3_000,
  export_node_as_png: 30_000,
  export_node_as_svg: 15_000,
  create_batch:       60_000,
};

function sendCommandToFigma(command: string, params: Record<string, unknown> = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      connectToFigma();
      return reject(new Error("Not connected to Figma. Reconnecting…"));
    }

    const isJoin = command === "join";
    if (!isJoin && !currentChannel) {
      return reject(new Error("Not joined to a channel. Call join_channel first."));
    }

    const id = uuidv4();
    const timeoutMs = TOOL_TIMEOUTS[command] ?? TIMEOUT_MS;

    const payload = isJoin
      ? { id, type: "join", channel: (params as any).channel }
      : { id, type: "message", channel: currentChannel, message: { id, command, params } };

    const timeout = setTimeout(() => {
      if (pendingRequests.has(id)) {
        pendingRequests.delete(id);
        reject(new Error(`Request timed out after ${timeoutMs}ms (command: ${command})`));
      }
    }, timeoutMs);

    pendingRequests.set(id, { resolve, reject, timeout });
    ws.send(JSON.stringify(payload));
  });
}

// ─── MCP tool helper ──────────────────────────────────────────────────────────

function ok(result: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
}

function err(label: string, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  log.error(`${label}: ${msg}`);
  return { content: [{ type: "text" as const, text: `Error — ${label}: ${msg}` }], isError: true };
}

// ─── Shared Zod schemas ───────────────────────────────────────────────────────

const Color = z.object({
  r: z.number().min(0).max(1).describe("Red 0–1"),
  g: z.number().min(0).max(1).describe("Green 0–1"),
  b: z.number().min(0).max(1).describe("Blue 0–1"),
  a: z.number().min(0).max(1).optional().describe("Alpha 0–1 (default 1)"),
});

const NodeId   = { nodeId: z.string().describe("Figma node ID") };
const Position = { x: z.number().optional(), y: z.number().optional() };
const Size     = { width: z.number().positive(), height: z.number().positive() };
const Name     = { name: z.string().optional().describe("Layer name") };
const ParentId = { parentId: z.string().optional().describe("Parent frame/group node ID") };

// ─── MCP Server ───────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "FigmaVectorMCP",
  version: "0.3.3",
});

// ── Connection ──────────────────────────────────────────────────────────────

server.tool(
  "join_channel",
  "Join a named channel on the Figma Vector MCP socket relay. Must be called before any drawing commands if the channel was not set via env/arg.",
  { channel: z.string().describe("Channel name (must match the Figma plugin)") },
  async ({ channel }) => {
    try {
      await joinChannel(channel);
      return ok({ joined: channel });
    } catch (e) { return err("join_channel", e); }
  }
);

// ── Health ──────────────────────────────────────────────────────────────────

server.tool(
  "health_check",
  "Ping the Figma plugin and confirm connectivity. Returns plugin version and current page.",
  {},
  async () => {
    try {
      return ok(await sendCommandToFigma("health_check"));
    } catch (e) { return err("health_check", e); }
  }
);

// ── Vector creation ─────────────────────────────────────────────────────────

server.tool(
  "create_vector_from_svg",
  "Place a fully editable vector node on the Figma canvas from an SVG string. Supports any valid SVG including paths, polylines, polygons, circles, and groups. The created node is fully editable in Figma. SVG gradients, filters and masks are removed on import, and a shape filled with url(#...) comes out invisible: give every shape a solid fill, then call set_gradient_fill on the vector. Returns a frame with the vectors inside it (use get_node_info to get their IDs).",
  {
    svg: z.string().describe("Complete SVG string including <svg> wrapper"),
    ...Position,
    ...Name,
    ...ParentId,
  },
  async ({ svg, x, y, name, parentId }) => {
    try {
      return ok(await sendCommandToFigma("create_vector_from_svg", { svg, x, y, name, parentId }));
    } catch (e) { return err("create_vector_from_svg", e); }
  }
);

server.tool(
  "create_path",
  "Create an editable vector from a single SVG path `d` attribute string. Shorthand for simple paths without a full SVG wrapper. Returns a frame sized to the path with the vector inside it; to add a gradient, call set_gradient_fill on that vector (use get_node_info to get its ID).",
  {
    d: z.string().describe("SVG path data string (the `d` attribute)"),
    ...Position,
    ...Name,
    ...ParentId,
    fillColor: Color.optional().describe("Fill color"),
    strokeColor: Color.optional().describe("Stroke color"),
    strokeWeight: z.number().positive().optional().describe("Stroke width in pixels"),
  },
  async (params) => {
    try {
      return ok(await sendCommandToFigma("create_path", params));
    } catch (e) { return err("create_path", e); }
  }
);

server.tool(
  "create_polyline",
  "Create an editable vector from an array of [x, y] point pairs. Use closed=true to produce a filled polygon.",
  {
    points: z.array(z.tuple([z.number(), z.number()])).min(2).describe("Array of [x, y] coordinate pairs"),
    ...Position,
    ...Name,
    ...ParentId,
    strokeColor: Color.optional(),
    strokeWeight: z.number().positive().optional().default(1),
    closed: z.boolean().optional().default(false).describe("Close the path into a polygon"),
  },
  async (params) => {
    try {
      return ok(await sendCommandToFigma("create_polyline", params));
    } catch (e) { return err("create_polyline", e); }
  }
);

// ── Primitives ──────────────────────────────────────────────────────────────

server.tool(
  "create_frame",
  "Create a Figma frame (container) on the canvas.",
  { ...Position, ...Size, ...Name, ...ParentId, fillColor: Color.optional() },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_frame", params)); }
    catch (e) { return err("create_frame", e); }
  }
);

server.tool(
  "create_rectangle",
  "Create a rectangle on the Figma canvas.",
  { ...Position, ...Size, ...Name, ...ParentId, fillColor: Color.optional() },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_rectangle", params)); }
    catch (e) { return err("create_rectangle", e); }
  }
);

server.tool(
  "create_ellipse",
  "Create an ellipse (or circle) on the Figma canvas.",
  { ...Position, ...Size, ...Name, ...ParentId, fillColor: Color.optional() },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_ellipse", params)); }
    catch (e) { return err("create_ellipse", e); }
  }
);

server.tool(
  "create_text",
  "Create a text node on the Figma canvas. Use width to fix the column width and enable text wrapping.",
  {
    text: z.string().describe("Text content"),
    ...Position,
    ...Name,
    ...ParentId,
    fontSize: z.number().positive().optional().default(16),
    fontFamily: z.string().optional().default("Inter"),
    fontStyle: z.string().optional().default("Regular"),
    fillColor: Color.optional(),
    width: z.number().positive().optional().describe("Fixed column width in px — enables text wrapping. Height grows automatically unless height is also set."),
    height: z.number().positive().optional().describe("Fixed height in px — clips or scrolls content. Only meaningful when width is also set."),
    textAutoResize: z.enum(["WIDTH_AND_HEIGHT", "HEIGHT", "NONE"]).optional().describe("Resize behaviour. HEIGHT (default when width set): fix width, grow height. NONE: fixed box. WIDTH_AND_HEIGHT: auto-size both (default)."),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_text", params)); }
    catch (e) { return err("create_text", e); }
  }
);

// ── Gradient fill ───────────────────────────────────────────────────────────

const GradientStop = z.object({
  color: Color.describe("Stop color (RGB 0–255, alpha 0–1)"),
  position: z.number().min(0).max(1).describe("Stop position along the gradient (0 = start, 1 = end)"),
});

server.tool(
  "set_gradient_fill",
  "Apply a gradient fill to a Figma node. Supports LINEAR, RADIAL, ANGULAR (conic), and DIAMOND types. Replaces any existing fills. Stops must be sorted by position (0 → 1).",
  {
    ...NodeId,
    type: z.enum(["LINEAR", "RADIAL", "ANGULAR", "DIAMOND"]).default("LINEAR").describe("Gradient type"),
    stops: z.array(GradientStop).min(2).describe("At least 2 colour stops, sorted by position 0→1"),
    angle: z.number().min(0).max(360).optional().default(0).describe("Rotation in degrees — 0 = top→bottom, 90 = left→right (LINEAR and ANGULAR)"),
    center: z.tuple([z.number(), z.number()]).optional().describe("Focal point [cx, cy] in 0–1 node-relative coordinates (RADIAL and DIAMOND, default [0.5, 0.5])"),
    gradientTransform: z.tuple([
      z.tuple([z.number(), z.number(), z.number()]),
      z.tuple([z.number(), z.number(), z.number()]),
    ]).optional().describe("Raw 2×3 affine gradientTransform matrix — overrides angle/center when provided"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_gradient_fill", params)); }
    catch (e) { return err("set_gradient_fill", e); }
  }
);

// ── Auto-layout ─────────────────────────────────────────────────────────────

server.tool(
  "set_auto_layout",
  "Enable auto-layout on a frame and configure direction, spacing, padding, and alignment. Set direction to NONE to disable auto-layout.",
  {
    ...NodeId,
    direction: z.enum(["HORIZONTAL", "VERTICAL", "NONE"]).default("HORIZONTAL").describe("Layout direction"),
    spacing: z.number().min(0).optional().default(0).describe("Gap between children in pixels"),
    padding: z.union([
      z.number().min(0),
      z.object({
        top: z.number().min(0).optional(),
        right: z.number().min(0).optional(),
        bottom: z.number().min(0).optional(),
        left: z.number().min(0).optional(),
      }),
    ]).optional().describe("Padding — single number (all sides) or {top, right, bottom, left}"),
    primaryAxisAlign: z.enum(["MIN", "CENTER", "MAX", "SPACE_BETWEEN"]).optional().default("MIN").describe("Alignment along main axis"),
    counterAxisAlign: z.enum(["MIN", "CENTER", "MAX", "BASELINE"]).optional().default("MIN").describe("Alignment along cross axis"),
    wrap: z.boolean().optional().default(false).describe("Enable wrapping (WRAP)"),
    primaryAxisSizingMode: z.enum(["FIXED", "AUTO"]).optional().describe("Sizing along main axis — FIXED holds the frame size, AUTO hugs children (default AUTO)"),
    counterAxisSizingMode: z.enum(["FIXED", "AUTO"]).optional().describe("Sizing along cross axis — FIXED holds the frame size, AUTO hugs children (default AUTO)"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_auto_layout", params)); }
    catch (e) { return err("set_auto_layout", e); }
  }
);

// ── Components ───────────────────────────────────────────────────────────────

server.tool(
  "create_component",
  "Convert an existing frame or group into a reusable Figma component.",
  { ...NodeId, ...Name },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_component", params)); }
    catch (e) { return err("create_component", e); }
  }
);

server.tool(
  "create_instance",
  "Place an instance of a local component on the canvas by component ID.",
  {
    componentId: z.string().describe("ID of the source component node"),
    x: z.number().optional(),
    y: z.number().optional(),
    ...Name,
    ...ParentId,
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_instance", params)); }
    catch (e) { return err("create_instance", e); }
  }
);

// ── Node manipulation ───────────────────────────────────────────────────────

server.tool(
  "set_fill_color",
  "Set the fill color of a Figma node.",
  { ...NodeId, r: z.number().min(0).max(1).describe("Red 0–1"), g: z.number().min(0).max(1).describe("Green 0–1"), b: z.number().min(0).max(1).describe("Blue 0–1"), a: z.number().min(0).max(1).optional().default(1) },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_fill_color", params)); }
    catch (e) { return err("set_fill_color", e); }
  }
);

server.tool(
  "set_stroke_color",
  "Set the stroke color (and optional weight) of a Figma node.",
  { ...NodeId, r: z.number().min(0).max(1).describe("Red 0–1"), g: z.number().min(0).max(1).describe("Green 0–1"), b: z.number().min(0).max(1).describe("Blue 0–1"), a: z.number().min(0).max(1).optional().default(1), weight: z.number().positive().optional() },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_stroke_color", params)); }
    catch (e) { return err("set_stroke_color", e); }
  }
);

server.tool(
  "set_stroke",
  "Set comprehensive stroke properties on a node: color, weight, position, dash pattern, line cap, and line join.",
  {
    ...NodeId,
    color: Color.optional().describe("Stroke color"),
    weight: z.number().positive().optional().describe("Stroke width in pixels"),
    position: z.enum(["CENTER", "INSIDE", "OUTSIDE"]).optional().describe("Stroke alignment"),
    dashPattern: z.array(z.number()).optional().describe("Dash pattern e.g. [8, 4] for dashed"),
    lineCap: z.enum(["NONE", "ROUND", "SQUARE", "ARROW_LINES", "ARROW_EQUILATERAL"]).optional(),
    lineJoin: z.enum(["MITER", "BEVEL", "ROUND"]).optional(),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_stroke", params)); }
    catch (e) { return err("set_stroke", e); }
  }
);

server.tool(
  "set_text_style",
  "Modify typographic properties of an existing text node without replacing its content. Also use to set or update text box width and wrapping.",
  {
    ...NodeId,
    fontSize: z.number().positive().optional(),
    fontFamily: z.string().optional(),
    fontStyle: z.string().optional().describe("e.g. Regular, Bold, Italic"),
    letterSpacing: z.number().optional().describe("Letter spacing in pixels"),
    lineHeight: z.union([z.number(), z.literal("AUTO")]).optional().describe("Line height in pixels or 'AUTO'"),
    textAlign: z.enum(["LEFT", "CENTER", "RIGHT", "JUSTIFIED"]).optional(),
    fillColor: Color.optional(),
    width: z.number().positive().optional().describe("Fix column width in px to enable wrapping"),
    height: z.number().positive().optional().describe("Fix height in px (clips content)"),
    textAutoResize: z.enum(["WIDTH_AND_HEIGHT", "HEIGHT", "NONE"]).optional(),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_text_style", params)); }
    catch (e) { return err("set_text_style", e); }
  }
);

server.tool(
  "set_corner_radius",
  "Set corner radius of a rectangle or frame. Use radius for uniform corners or topLeft/topRight/bottomLeft/bottomRight for individual corners (e.g. pill, tab, card shapes).",
  {
    ...NodeId,
    radius: z.number().min(0).optional().describe("Uniform radius for all corners"),
    topLeft: z.number().min(0).optional(),
    topRight: z.number().min(0).optional(),
    bottomLeft: z.number().min(0).optional(),
    bottomRight: z.number().min(0).optional(),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_corner_radius", params)); }
    catch (e) { return err("set_corner_radius", e); }
  }
);

server.tool(
  "set_opacity",
  "Set the opacity of a Figma node (0 = invisible, 1 = fully opaque).",
  { ...NodeId, opacity: z.number().min(0).max(1) },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_opacity", params)); }
    catch (e) { return err("set_opacity", e); }
  }
);

server.tool(
  "move_node",
  "Move a Figma node to a new position on the canvas.",
  { ...NodeId, x: z.number(), y: z.number() },
  async (params) => {
    try { return ok(await sendCommandToFigma("move_node", params)); }
    catch (e) { return err("move_node", e); }
  }
);

server.tool(
  "resize_node",
  "Resize a Figma node to the given width and height.",
  { ...NodeId, width: z.number().positive(), height: z.number().positive() },
  async (params) => {
    try { return ok(await sendCommandToFigma("resize_node", params)); }
    catch (e) { return err("resize_node", e); }
  }
);

server.tool(
  "delete_node",
  "Delete a node from the Figma canvas.",
  { ...NodeId },
  async (params) => {
    try { return ok(await sendCommandToFigma("delete_node", params)); }
    catch (e) { return err("delete_node", e); }
  }
);

server.tool(
  "clone_node",
  "Duplicate a Figma node, optionally repositioning the clone.",
  { ...NodeId, x: z.number().optional(), y: z.number().optional(), ...ParentId },
  async (params) => {
    try { return ok(await sendCommandToFigma("clone_node", params)); }
    catch (e) { return err("clone_node", e); }
  }
);

server.tool(
  "rename_node",
  "Rename a Figma node.",
  { ...NodeId, name: z.string().describe("New name for the node") },
  async (params) => {
    try { return ok(await sendCommandToFigma("rename_node", params)); }
    catch (e) { return err("rename_node", e); }
  }
);

server.tool(
  "set_visibility",
  "Show or hide a Figma node.",
  { ...NodeId, visible: z.boolean().describe("true = visible, false = hidden") },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_visibility", params)); }
    catch (e) { return err("set_visibility", e); }
  }
);

server.tool(
  "reorder_node",
  "Change a node's Z-order within its parent. Use action for relative moves or index for an absolute position (0 = bottom of stack).",
  {
    ...NodeId,
    action: z.enum(["BRING_TO_FRONT", "SEND_TO_BACK", "BRING_FORWARD", "SEND_BACKWARD"]).optional()
      .describe("Relative reorder action"),
    index: z.number().int().min(0).optional()
      .describe("Absolute stack index (0 = bottom). Overrides action if both provided."),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("reorder_node", params)); }
    catch (e) { return err("reorder_node", e); }
  }
);

server.tool(
  "group_nodes",
  "Group multiple Figma nodes into a group layer.",
  { nodeIds: z.array(z.string()).min(1).describe("Array of node IDs to group"), ...Name, ...ParentId },
  async (params) => {
    try { return ok(await sendCommandToFigma("group_nodes", params)); }
    catch (e) { return err("group_nodes", e); }
  }
);

server.tool(
  "ungroup_nodes",
  "Ungroup a group node, returning its children to the parent.",
  { ...NodeId },
  async (params) => {
    try { return ok(await sendCommandToFigma("ungroup_nodes", params)); }
    catch (e) { return err("ungroup_nodes", e); }
  }
);

// ── Batch ───────────────────────────────────────────────────────────────────

server.tool(
  "create_batch",
  "Execute multiple commands in a single round-trip. Commands run sequentially. Each result includes success/error status. Use this for complex compositions (e.g. place an SVG, add a label, group them) to avoid multiple round-trips.",
  {
    commands: z.array(
      z.object({
        command: z.string().describe("Command name (same as any other tool)"),
        params: z.record(z.unknown()).describe("Command parameters"),
      })
    ).min(1).describe("Ordered list of commands to execute"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_batch", params)); }
    catch (e) { return err("create_batch", e); }
  }
);

// ── Document / selection ────────────────────────────────────────────────────

server.tool(
  "get_document_info",
  "Get information about the current Figma document: name, current page, all pages, and top-level nodes.",
  {},
  async () => {
    try { return ok(await sendCommandToFigma("get_document_info")); }
    catch (e) { return err("get_document_info", e); }
  }
);

server.tool(
  "get_selection",
  "Get the currently selected nodes in Figma, including position and size.",
  {},
  async () => {
    try { return ok(await sendCommandToFigma("get_selection")); }
    catch (e) { return err("get_selection", e); }
  }
);

server.tool(
  "get_node_info",
  "Get detailed information about a specific node by ID: type, position, size, opacity, children.",
  { ...NodeId },
  async (params) => {
    try { return ok(await sendCommandToFigma("get_node_info", params)); }
    catch (e) { return err("get_node_info", e); }
  }
);

server.tool(
  "set_focus",
  "Scroll the Figma viewport to focus on a node and select it.",
  { ...NodeId },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_focus", params)); }
    catch (e) { return err("set_focus", e); }
  }
);

server.tool(
  "get_page_list",
  "List all pages in the current Figma document.",
  {},
  async () => {
    try { return ok(await sendCommandToFigma("get_page_list")); }
    catch (e) { return err("get_page_list", e); }
  }
);

server.tool(
  "switch_page",
  "Switch to a different page in the Figma document by ID or name.",
  {
    pageId: z.string().optional().describe("Page ID"),
    pageName: z.string().optional().describe("Page name (used if pageId not provided)"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("switch_page", params)); }
    catch (e) { return err("switch_page", e); }
  }
);

// ── Styles ──────────────────────────────────────────────────────────────────

server.tool(
  "get_styles",
  "Get all local paint styles and text styles defined in the Figma document. Use these IDs with apply_style to keep output on-brand.",
  {},
  async () => {
    try { return ok(await sendCommandToFigma("get_styles")); }
    catch (e) { return err("get_styles", e); }
  }
);

server.tool(
  "apply_style",
  "Apply a named document style (paint or text) to a node by style ID.",
  {
    ...NodeId,
    styleId: z.string().describe("Style ID from get_styles"),
    styleType: z.enum(["fill", "text"]).optional().describe("Hint for style type (auto-detected if omitted)"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("apply_style", params)); }
    catch (e) { return err("apply_style", e); }
  }
);

server.tool(
  "get_available_fonts",
  "List all fonts available in this Figma environment (system fonts + Figma font agent). Use before create_text to verify a font is loadable. Optionally filter by family name substring.",
  { query: z.string().optional().describe("Filter by family name (case-insensitive contains)") },
  async (params) => {
    try { return ok(await sendCommandToFigma("get_available_fonts", params)); }
    catch (e) { return err("get_available_fonts", e); }
  }
);

server.tool(
  "get_components",
  "List all local components in the Figma document.",
  {},
  async () => {
    try { return ok(await sendCommandToFigma("get_components")); }
    catch (e) { return err("get_components", e); }
  }
);

// ── Export ──────────────────────────────────────────────────────────────────

server.tool(
  "export_node_as_svg",
  "Export a Figma node as an SVG string. Useful for round-tripping: create a vector, modify it in Figma, export back.",
  { ...NodeId },
  async (params) => {
    try { return ok(await sendCommandToFigma("export_node_as_svg", params)); }
    catch (e) { return err("export_node_as_svg", e); }
  }
);

server.tool(
  "export_node_as_png",
  "Export a Figma node as a base64-encoded PNG at the specified pixel scale.",
  { ...NodeId, scale: z.number().positive().optional().default(2).describe("Pixel scale (1 = 1x, 2 = 2x, etc.)") },
  async (params) => {
    try { return ok(await sendCommandToFigma("export_node_as_png", params)); }
    catch (e) { return err("export_node_as_png", e); }
  }
);

// ── P3 Agent Quality-of-Life ────────────────────────────────────────────────

server.tool(
  "find_nodes",
  "Search for nodes by name (case-insensitive contains) and/or type. Scoped to a page (defaults to current page). Recursive by default.",
  {
    query: z.string().optional().describe("Name substring to search for (case-insensitive)"),
    type: z.union([z.string(), z.array(z.string())]).optional().describe("Node type(s) to filter by, e.g. 'FRAME', ['TEXT','RECTANGLE']"),
    pageId: z.string().optional().describe("Page ID to search in (defaults to current page)"),
    recursive: z.boolean().optional().default(true).describe("Search nested children (default true)"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("find_nodes", params)); }
    catch (e) { return err("find_nodes", e); }
  }
);

server.tool(
  "create_page",
  "Create a new page in the Figma document.",
  { name: z.string().describe("Name of the new page") },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_page", params)); }
    catch (e) { return err("create_page", e); }
  }
);

server.tool(
  "duplicate_frame_to_page",
  "Copy a node to a target page at an optional position.",
  {
    ...NodeId,
    targetPageId: z.string().describe("ID of the page to copy the node to"),
    x: z.number().optional().describe("X position on target page"),
    y: z.number().optional().describe("Y position on target page"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("duplicate_frame_to_page", params)); }
    catch (e) { return err("duplicate_frame_to_page", e); }
  }
);

server.tool(
  "batch_set_properties",
  "Update fill color, stroke color, opacity, position, and/or size on multiple nodes in a single round-trip.",
  {
    operations: z.array(z.object({
      nodeId: z.string().describe("ID of the node to update"),
      fillColor: z.object({ r: z.number(), g: z.number(), b: z.number(), a: z.number().optional() }).optional(),
      strokeColor: z.object({ r: z.number(), g: z.number(), b: z.number(), a: z.number().optional() }).optional(),
      opacity: z.number().min(0).max(1).optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().positive().optional(),
      height: z.number().positive().optional(),
    })).min(1).describe("Array of per-node property updates"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("batch_set_properties", params)); }
    catch (e) { return err("batch_set_properties", e); }
  }
);

// ── Trifecta: effects, blend modes, image fill ───────────────────────────────

const EffectColor = z.object({ r: z.number(), g: z.number(), b: z.number(), a: z.number().optional() });

server.tool(
  "set_effect",
  "Apply effects (drop shadow, inner shadow, layer blur, background blur) to a node. Use mode REPLACE (default) to overwrite all effects, or APPEND to add to existing ones.",
  {
    ...NodeId,
    effects: z.array(z.object({
      type: z.enum(["DROP_SHADOW", "INNER_SHADOW", "LAYER_BLUR", "BACKGROUND_BLUR"]),
      color: EffectColor.optional().describe("Shadow color with alpha (shadow types only)"),
      offset: z.object({ x: z.number(), y: z.number() }).optional().describe("Shadow offset in px (shadow types only, default {x:0, y:4})"),
      blur: z.number().min(0).optional().describe("Blur radius in px (default 4)"),
      spread: z.number().optional().describe("Shadow spread in px (shadow types only, default 0)"),
      visible: z.boolean().optional().default(true),
    })).min(1).describe("One or more effects to apply"),
    mode: z.enum(["REPLACE", "APPEND"]).optional().default("REPLACE").describe("REPLACE overwrites all existing effects (default). APPEND adds to the existing effects array."),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_effect", params)); }
    catch (e) { return err("set_effect", e); }
  }
);

server.tool(
  "set_blend_mode",
  "Set the blend mode of a node layer.",
  {
    ...NodeId,
    mode: z.enum([
      "NORMAL", "MULTIPLY", "SCREEN", "OVERLAY", "DARKEN", "LIGHTEN",
      "COLOR_DODGE", "COLOR_BURN", "HARD_LIGHT", "SOFT_LIGHT", "DIFFERENCE",
      "EXCLUSION", "HUE", "SATURATION", "COLOR", "LUMINOSITY",
    ]).describe("Figma blend mode"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_blend_mode", params)); }
    catch (e) { return err("set_blend_mode", e); }
  }
);

server.tool(
  "set_image_fill",
  "Set a node's fill to a base64-encoded image. Use with image generation APIs (Replicate, fal.ai) to place rendered imagery directly on canvas.",
  {
    ...NodeId,
    base64: z.string().describe("Base64-encoded image data (PNG, JPEG, or WebP)"),
    mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]).optional().default("image/png"),
    scaleMode: z.enum(["FILL", "FIT", "CROP", "TILE"]).optional().default("FILL").describe("How the image is scaled within the node bounds"),
    opacity: z.number().min(0).max(1).optional().default(1),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_image_fill", params)); }
    catch (e) { return err("set_image_fill", e); }
  }
);

// ── W-004–W-009 Wishlist ─────────────────────────────────────────────────────

server.tool(
  "boolean_operation",
  "Perform a boolean operation (union, subtract, intersect, exclude) on 2 or more vector nodes.",
  {
    nodeIds: z.array(z.string()).min(2).describe("IDs of nodes to combine (order matters for subtract)"),
    operation: z.enum(["UNION", "SUBTRACT", "INTERSECT", "EXCLUDE"]),
    name: z.string().optional().describe("Name for the resulting node"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("boolean_operation", params)); }
    catch (e) { return err("boolean_operation", e); }
  }
);

server.tool(
  "set_layout_grid",
  "Apply column, row, or uniform grid guides to a frame.",
  {
    ...NodeId,
    grids: z.array(z.object({
      pattern: z.enum(["COLUMNS", "ROWS", "GRID"]).default("COLUMNS"),
      count: z.number().int().positive().optional().describe("Number of columns/rows (COLUMNS/ROWS only)"),
      gutterSize: z.number().min(0).optional().describe("Gap between columns/rows in px"),
      sectionSize: z.number().positive().optional().describe("Cell size in px (GRID pattern)"),
      offset: z.number().optional().describe("Margin from edge in px"),
      alignment: z.enum(["MIN", "CENTER", "MAX", "STRETCH"]).optional().default("STRETCH"),
      color: z.object({ r: z.number(), g: z.number(), b: z.number(), a: z.number().optional() }).optional(),
      visible: z.boolean().optional().default(true),
    })).min(1),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("set_layout_grid", params)); }
    catch (e) { return err("set_layout_grid", e); }
  }
);

server.tool(
  "register_node",
  "Save a named alias for a node ID, persisted in the Figma document. Use resolve_node to retrieve it later.",
  {
    alias: z.string().describe("Semantic name, e.g. 'background', 'hero-frame'"),
    nodeId: z.string().describe("Node ID to associate with the alias"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("register_node", params)); }
    catch (e) { return err("register_node", e); }
  }
);

server.tool(
  "resolve_node",
  "Look up a node ID by its registered alias. Returns the node ID previously saved with register_node.",
  {
    alias: z.string().describe("The alias to look up"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("resolve_node", params)); }
    catch (e) { return err("resolve_node", e); }
  }
);

// ── Color token registry (F-005) ─────────────────────────────────────────────

server.tool(
  "register_color",
  "Save a named color alias to the document palette. All RGB values are 0–1. Use resolve_color or list_colors to retrieve.",
  {
    alias: z.string().describe("Name for this color, e.g. 'brand-blue', 'amber', 'near-black'"),
    r: z.number().min(0).max(1),
    g: z.number().min(0).max(1),
    b: z.number().min(0).max(1),
    a: z.number().min(0).max(1).optional().default(1),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("register_color", params)); }
    catch (e) { return err("register_color", e); }
  }
);

server.tool(
  "resolve_color",
  "Look up a color by its registered alias. Returns r, g, b, a values (0–1).",
  { alias: z.string().describe("The color alias to look up") },
  async (params) => {
    try { return ok(await sendCommandToFigma("resolve_color", params)); }
    catch (e) { return err("resolve_color", e); }
  }
);

server.tool(
  "list_colors",
  "List all color aliases registered in this document's palette.",
  {},
  async () => {
    try { return ok(await sendCommandToFigma("list_colors", {})); }
    catch (e) { return err("list_colors", e); }
  }
);

server.tool(
  "screenshot_current_page",
  "Export the current Figma page as a base64-encoded PNG. Useful for visual verification of the canvas state.",
  {
    scale: z.number().positive().optional().default(1).describe("Pixel scale (1 = 1×, 2 = 2×)"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("screenshot_current_page", params)); }
    catch (e) { return err("screenshot_current_page", e); }
  }
);

server.tool(
  "get_library_components",
  "List components available for use. Returns local document components. Filter by name with optional query.",
  {
    query: z.string().optional().describe("Filter by component name (case-insensitive contains)"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("get_library_components", params)); }
    catch (e) { return err("get_library_components", e); }
  }
);

server.tool(
  "create_mask",
  "Apply a clip mask — maskNode defines the shape, targetNode is clipped to it. Both nodes are grouped.",
  {
    maskNodeId: z.string().describe("ID of the node to use as the mask shape (bottom layer)"),
    targetNodeId: z.string().describe("ID of the node to be masked (top layer)"),
    name: z.string().optional().describe("Name for the resulting group"),
  },
  async (params) => {
    try { return ok(await sendCommandToFigma("create_mask", params)); }
    catch (e) { return err("create_mask", e); }
  }
);

// ─── Start ────────────────────────────────────────────────────────────────────

async function main() {
  connectToFigma();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log.info("Figma Vector MCP server running on stdio");
}

main().catch(e => {
  log.error(`Fatal: ${e}`);
  process.exit(1);
});
