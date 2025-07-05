# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

### Running the Server
- `npm start` - Run basic single-tab server (index.js - commented out)
- `npm run start:multi` - Run multi-tab server (index-multi.js - commented out)  
- `npm run start:enhanced` - Run enhanced multi-tab server (index-multi-enhanced.js - commented out)
- `npm run dev` - Run basic server with Node.js debugger
- `npm run dev:multi` - Run multi-tab server with debugger
- `npm run dev:enhanced` - Run enhanced server with debugger

### Testing
- `node test.js` - Basic Firefox functionality test (launches Firefox, navigates to example.com, takes screenshot)
- `npx playwright install firefox` - Install Firefox browser for Playwright

### Demo Scripts
- `node demo-tibia.js` - Demo script for browser automation
- `node demo-tibia-simple.js` - Simplified demo script
- `node demo-multiplayer.js` - Multiplayer testing demo

## Active Implementation

**IMPORTANT**: Only `index-multi-debug.js` contains the actual working MCP server implementation. All other index*.js files are completely commented out.

The active server (`index-multi-debug.js`) provides:
- **Class**: `DebugEnhancedFirefoxMCPServer` (version 3.0.0)
- **26 MCP tools** for browser automation and debugging
- **Multi-tab support** with session isolation
- **Advanced debugging capabilities** (console logs, WebSocket monitoring, network activity, performance metrics)

## Architecture Overview

### Core Components
1. **MCP Server**: Uses `@modelcontextprotocol/sdk` for stdio communication
2. **Browser Engine**: Playwright Firefox automation
3. **Session Management**: Map-based storage for browser contexts and pages
4. **Debug Buffers**: In-memory storage for monitoring data

### Key Data Structures
- `this.browser` - Main Firefox browser instance
- `this.contexts` - Map of contextId → BrowserContext (for session isolation)
- `this.pages` - Map of tabId → Page (for tab management)
- `this.debugBuffers` - Map of tabId → debug data (console logs, errors, network, WebSocket)
- `this.activeTabId` - Currently active tab identifier

### Session Isolation Architecture
Each tab gets its own browser context with:
- Separate cookies and storage
- Independent session data
- Isolated network monitoring
- Individual debug buffers

## Tool Categories

### Browser Management (5 tools)
- `launch_firefox_multi` - Launch browser with debugging
- `create_tab` - Create isolated tab sessions
- `list_tabs`, `close_tab`, `set_active_tab` - Tab management
- `close_browser` - Cleanup

### Page Interaction (8 tools)
- `navigate` - URL navigation
- `click` - Element clicking (selector or coordinates)
- `type_text` - Text input
- `send_key` - Keyboard events with modifiers and repeat
- `drag` - Drag operations for sliders/drag-and-drop
- `wait_for_element` - Element waiting
- `execute_script` - JavaScript execution
- `back`, `forward`, `reload` - Navigation controls

### Content Extraction (4 tools)
- `get_page_content` - HTML content
- `get_page_text` - Visible text
- `get_current_url` - Current URL
- `screenshot` - Image capture

### Advanced Debugging (9 tools)
- `get_console_logs` - Browser console output
- `get_javascript_errors` - JS error monitoring
- `get_network_activity` - HTTP request/response tracking
- `get_websocket_messages` - WebSocket traffic (perfect for Phoenix LiveView)
- `get_performance_metrics` - Performance monitoring
- `get_all_debug_activity` - Combined debug feed
- `inject_debugging_helpers` - Debug utility injection
- `start_monitoring` - Start/restart monitoring
- `clear_debug_buffers` - Buffer cleanup

## Usage Patterns

### Multi-tab Setup for Multiplayer Testing
```javascript
// Launch and create isolated sessions
mcp__firefox-control__launch_firefox_multi({headless: false})
mcp__firefox-control__create_tab({tabId: "player1", url: "http://localhost:4000/game"})
mcp__firefox-control__create_tab({tabId: "player2", url: "http://localhost:4000/game"})

// Interact with specific tabs
mcp__firefox-control__click({tabId: "player1", selector: "button.create-game"})
mcp__firefox-control__click({tabId: "player2", selector: "button.join-game"})
```

### Phoenix LiveView Debugging
```javascript
// Monitor WebSocket traffic for LiveView
mcp__firefox-control__get_websocket_messages({tabId: "player1", limit: 10})

// Get console logs with error filtering
mcp__firefox-control__get_console_logs({tabId: "player1", types: ["error", "warn"]})

// Combined debug feed
mcp__firefox-control__get_all_debug_activity({tabId: "player1", limit: 50})
```

### Enhanced Interactions
```javascript
// Keyboard events for sliders/controls
mcp__firefox-control__send_key({
  selector: ".slider-forward", 
  key: "ArrowLeft", 
  repeat: 5
})

// Drag operations for UI elements
mcp__firefox-control__drag({
  selector: ".draggable-item",
  offsetX: -100,
  duration: 500,
  steps: 10
})
```

## Development Notes

### File Structure
- Main implementation: `index-multi-debug.js`
- Commented legacy code: `index.js`, `index-multi.js`, `index-multi-enhanced.js`
- Documentation: `README.md`, `README-multi.md`, `ENHANCEMENT_USAGE.md`
- Testing: `test.js`, `demo-*.js`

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
      "args": ["index-multi-debug.js"],
      "cwd": "/path/to/firefox-mcp-server"
    }
  }
}
```

## Best Practices

### When Testing Multiplayer Applications
1. Always use descriptive tabId names ("host", "player1", "admin")
2. Specify tabId explicitly in tool calls for clarity
3. Use `list_tabs` to verify active sessions
4. Take screenshots of each tab for visual verification
5. Monitor debug feeds for real-time application behavior

### When Debugging Phoenix LiveView
1. Use `get_websocket_messages` to track LiveView state updates
2. Monitor console logs for LiveView errors and warnings
3. Use `get_network_activity` to track HTTP requests
4. Clear debug buffers periodically to manage memory

### Error Handling
- Always check if browser is launched before creating tabs
- Verify elements exist before interaction
- Use appropriate timeouts for `wait_for_element`
- Handle tab closure gracefully in error scenarios