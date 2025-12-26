# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

### Running the Server
- `npm start` - Run the MCP server
- `npm run dev` - Run server with Node.js debugger

### Testing
- `npm test` - Run basic Firefox functionality test
- `npm run install-firefox` - Install Firefox browser for Playwright

### Example Scripts
- `npm run example:basic` - Run basic demo script
- `npm run example:multiplayer` - Run multiplayer testing demo

## Active Implementation

The MCP server implementation is in `index.js`.

The server provides:
- **Class**: `FirefoxMCPServer` (version 1.0.0)
- **37 MCP tools** for browser automation, debugging, and performance analysis
- **Multi-session support** with complete isolation
- **Advanced debugging capabilities** (console logs, WebSocket monitoring, network activity, performance metrics)
- **Canvas 2D game performance tools** (FPS analysis, draw call tracking, memory estimation)

## Architecture Overview

### Core Components
1. **MCP Server**: Uses `@modelcontextprotocol/sdk` for stdio communication
2. **Browser Engine**: Playwright Firefox automation
3. **Session Management**: Map-based storage for browser contexts and pages
4. **Debug Buffers**: Per-tab in-memory storage for monitoring data

### Key Data Structures
- `this.browser` - Main Firefox browser instance
- `this.contexts` - Map of contextId → BrowserContext (for session isolation)
- `this.pages` - Map of tabId → Page (for tab management)
- `this.consoleLogs` - Map of tabId → array of console log events
- `this.jsErrors` - Map of tabId → array of JavaScript error events
- `this.networkActivity` - Map of tabId → array of network events
- `this.wsMessages` - Map of tabId → array of WebSocket messages
- `this.performanceMetrics` - Map of tabId → performance data
- `this.frameMetrics` - Map of tabId → frame timing data (FPS, jank)
- `this.canvasMetrics` - Map of tabId → canvas draw call data
- `this.longTasks` - Map of tabId → long task events
- `this.layoutShifts` - Map of tabId → CLS events
- `this.tracingState` - Map of tabId → tracing state
- `this.activeTabId` - Currently active tab identifier

### Session Isolation Architecture
Each session gets its own browser context with:
- Separate cookies and storage
- Independent session data
- Isolated network monitoring
- Individual debug buffers

## Tool Categories

### Browser Management (2 tools)
- `browser_launch` - Launch Firefox with multi-session support and debugging
- `browser_close` - Close browser and clean up all resources

### Session Management (4 tools)
- `session_create` - Create isolated browser session with separate cookies/storage
- `session_list` - List all active sessions with URLs and status
- `session_close` - Close specific session and free resources
- `session_set_active` - Set default session for subsequent operations

### Page Navigation (5 tools)
- `page_navigate` - Navigate to any URL
- `page_reload` - Refresh current page
- `history_back` - Navigate back in browser history
- `history_forward` - Navigate forward in browser history
- `url_get_current` - Get current page URL

### Element Interaction (5 tools)
- `element_click` - Click elements by selector or coordinates
- `element_drag` - Drag and drop with smooth animations
- `element_wait` - Wait for elements to appear or become visible
- `input_type` - Type text into input fields
- `keyboard_press` - Send keyboard events with modifier support

### Content Extraction (3 tools)
- `html_extract` - Extract HTML content from page or elements
- `text_extract` - Get visible text content
- `page_screenshot` - Capture screenshots

### JavaScript Execution (1 tool)
- `javascript_execute` - Run custom JavaScript in browser context

### Advanced Debugging (9 tools)
- `debug_console_logs` - Browser console output (log, error, warn, info, debug)
- `debug_javascript_errors` - JS errors with full stack traces
- `debug_network_activity` - HTTP request/response tracking
- `debug_websocket_messages` - WebSocket traffic (perfect for Phoenix LiveView)
- `debug_performance_metrics` - Timing, memory usage, paint events
- `debug_activity_all` - Combined feed of all debug events
- `debug_helpers_inject` - Inject custom debugging utilities
- `debug_monitoring_start` - Start/restart comprehensive monitoring
- `debug_buffers_clear` - Clear accumulated debug data

### Canvas Performance (8 tools)
- `perf_tracing` - Start/stop Playwright traces for timeline analysis
- `perf_resource_timing` - Asset loading times, cache hit rates, network breakdown
- `perf_frame_analysis` - FPS measurement, jank detection, frame time percentiles
- `perf_long_tasks` - Detect JS tasks >50ms blocking the main thread
- `perf_canvas_metrics` - Canvas 2D draw call counting and tracking
- `perf_layout_stability` - Cumulative Layout Shift (CLS) monitoring
- `perf_memory_estimation` - GC pause detection, object tracking (Firefox workaround)
- `perf_game_loop` - Game loop phase instrumentation (update/render timing)

## Usage Patterns

### Multi-Session Setup for Multiplayer Testing
```javascript
// Launch and create isolated sessions
browser_launch({headless: false})
session_create({sessionId: "player1", url: "http://localhost:4000/game"})
session_create({sessionId: "player2", url: "http://localhost:4000/game"})

// Interact with specific sessions
element_click({sessionId: "player1", selector: "button.create-game"})
element_click({sessionId: "player2", selector: "button.join-game"})
```

### Phoenix LiveView Debugging
```javascript
// Monitor WebSocket traffic for LiveView
debug_websocket_messages({sessionId: "player1", limit: 10})

// Get console logs with error filtering
debug_console_logs({sessionId: "player1", types: ["error", "warn"]})

// Combined debug feed
debug_activity_all({sessionId: "player1", limit: 50})
```

### Enhanced Interactions
```javascript
// Keyboard events for sliders/controls
keyboard_press({
  selector: ".slider-forward",
  key: "ArrowLeft",
  repeat: 5
})

// Drag operations for UI elements
element_drag({
  selector: ".draggable-item",
  offsetX: -100,
  duration: 500,
  steps: 10
})
```

### Canvas Game Performance Monitoring
```javascript
// Start comprehensive performance monitoring
perf_frame_analysis({action: "start", duration: 10000})
perf_canvas_metrics({action: "start", canvasSelector: "canvas#game"})
perf_long_tasks({action: "start"})
perf_memory_estimation({action: "start"})

// ... let the game run ...

// Get performance results
perf_frame_analysis({action: "get"})
// Returns: FPS avg/min/max, frame times p50/p95/p99, jank count

perf_canvas_metrics({action: "get"})
// Returns: draw calls per method (fillRect, drawImage, etc.), calls per frame

perf_long_tasks({action: "get"})
// Returns: tasks >50ms that blocked the main thread

perf_memory_estimation({action: "get"})
// Returns: detected GC pauses, frame time spikes

// For detailed timeline analysis
perf_tracing({action: "start"})
// ... gameplay ...
perf_tracing({action: "stop", path: "game-trace.zip"})
// Open trace.zip in Chrome DevTools or Playwright Trace Viewer
```

## Development Notes

### File Structure
- Main implementation: `index.js`
- Documentation: `README.md`, `docs/README-multi.md`, `docs/ENHANCEMENT_USAGE.md`
- Examples: `examples/demo-tibia.js`, `examples/demo-tibia-simple.js`, `examples/demo-multiplayer.js`
- Tests: `tests/test.js`

### Dependencies
- `@modelcontextprotocol/sdk@^0.5.0` - MCP protocol implementation
- `playwright@^1.40.0` - Browser automation

### Configuration
Uses stdio transport for MCP communication. Typical MCP client configuration:
```json
{
  "mcpServers": {
    "firefox-control": {
      "command": "node",
      "args": ["index.js"],
      "cwd": "/path/to/firefox-mcp-server"
    }
  }
}
```

## Best Practices

### When Testing Multiplayer Applications
1. Always use descriptive sessionId names ("host", "player1", "admin")
2. Specify sessionId explicitly in tool calls for clarity
3. Use `session_list` to verify active sessions
4. Take screenshots of each session for visual verification
5. Monitor debug feeds for real-time application behavior

### When Debugging Phoenix LiveView
1. Use `debug_websocket_messages` to track LiveView state updates
2. Monitor console logs for LiveView errors and warnings
3. Use `debug_network_activity` to track HTTP requests
4. Clear debug buffers periodically to manage memory

### When Optimizing Game Performance
1. Start with `perf_frame_analysis` to measure baseline FPS and identify jank
2. Use `perf_canvas_metrics` to find expensive rendering operations
3. Check `perf_long_tasks` for JavaScript blocking the main thread
4. Monitor `perf_memory_estimation` for GC pauses causing stutters
5. Use `perf_tracing` for detailed timeline analysis when investigating specific issues
6. Note: Firefox lacks `performance.memory` API - use GC pause detection as a proxy

### Error Handling
- Always check if browser is launched before creating sessions
- Verify elements exist before interaction
- Use appropriate timeouts for `element_wait`
- Handle session closure gracefully in error scenarios