#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { chromium, firefox } from 'playwright';

class FirefoxMCPServer {
  constructor() {
    this.server = new Server(
      {
        name: 'firefox-mcp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.browser = null;
    this.contexts = new Map(); // Map of contextId -> BrowserContext
    this.pages = new Map(); // Map of tabId -> Page
    this.activeTabId = null;
    
    // Debug event buffers - per tab
    this.consoleLogs = new Map(); // tabId -> array of log events
    this.jsErrors = new Map(); // tabId -> array of error events
    this.networkActivity = new Map(); // tabId -> array of network events
    this.wsMessages = new Map(); // tabId -> array of WebSocket messages
    this.performanceMetrics = new Map(); // tabId -> performance data

    // Canvas performance buffers - per tab
    this.frameMetrics = new Map(); // tabId -> frame timing data
    this.canvasMetrics = new Map(); // tabId -> canvas draw call data
    this.longTasks = new Map(); // tabId -> long task events
    this.layoutShifts = new Map(); // tabId -> CLS events
    this.tracingState = new Map(); // tabId -> { active, startTime }

    this.setupToolHandlers();
  }

  setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          // Original tools (abbreviated for space)
          {
            name: 'browser_launch',
            description: 'Launch Firefox browser with multi-session support and comprehensive debugging capabilities. Perfect for testing web applications, multiplayer games, and Phoenix LiveView apps.',
            category: 'browser-management',
            inputSchema: {
              type: 'object',
              properties: {
                headless: { type: 'boolean', default: false },
                enableDebugLogging: { type: 'boolean', default: true }
              }
            }
          },
          {
            name: 'session_create',
            description: 'Create a new browser session (tab) with complete isolation - separate cookies, storage, and debugging. Essential for multi-user testing scenarios.',
            category: 'session-management',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                url: { type: 'string', default: 'about:blank' },
                contextId: { type: 'string' },
                enableMonitoring: { type: 'boolean', default: true }
              },
              required: ['tabId']
            }
          },
          {
            name: 'session_list',
            description: 'List all active browser sessions with their URLs and status. Useful for managing multiple test scenarios.',
            category: 'session-management',
            inputSchema: { type: 'object', properties: {} }
          },
          {
            name: 'session_close',
            description: 'Close a specific browser session and clean up its resources.',
            category: 'session-management',
            inputSchema: {
              type: 'object',
              properties: { tabId: { type: 'string' } },
              required: ['tabId']
            }
          },
          {
            name: 'page_navigate',
            description: 'Navigate to a specific URL in the browser. Works with any web page or web application.',
            category: 'navigation',
            inputSchema: {
              type: 'object',
              properties: {
                url: { type: 'string' },
                tabId: { type: 'string' }
              },
              required: ['url']
            }
          },
          {
            name: 'element_click',
            description: 'Click on any element using CSS selector or exact coordinates. Essential for interacting with buttons, links, and UI elements.',
            category: 'interaction',
            inputSchema: {
              type: 'object',
              properties: {
                selector: { type: 'string' },
                coordinates: {
                  type: 'object',
                  properties: { x: { type: 'number' }, y: { type: 'number' } }
                },
                tabId: { type: 'string' }
              }
            }
          },
          {
            name: 'input_type',
            description: 'Type text into input fields, text areas, or any editable element. Perfect for form filling and text input.',
            category: 'interaction',
            inputSchema: {
              type: 'object',
              properties: {
                selector: { type: 'string' },
                text: { type: 'string' },
                tabId: { type: 'string' }
              },
              required: ['selector', 'text']
            }
          },
          {
            name: 'keyboard_press',
            description: 'Send keyboard events with support for modifier keys and repetition. Ideal for arrow keys, shortcuts, and special key combinations.',
            category: 'interaction',
            inputSchema: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                selector: { type: 'string' },
                modifiers: { type: 'array', items: { type: 'string' } },
                repeat: { type: 'number', default: 1 },
                tabId: { type: 'string' }
              },
              required: ['key']
            }
          },
          {
            name: 'element_drag',
            description: 'Perform drag and drop operations or move sliders/draggable elements with smooth animations and precise control.',
            category: 'interaction',
            inputSchema: {
              type: 'object',
              properties: {
                selector: { type: 'string' },
                fromCoordinates: {
                  type: 'object',
                  properties: { x: { type: 'number' }, y: { type: 'number' } }
                },
                toCoordinates: {
                  type: 'object',
                  properties: { x: { type: 'number' }, y: { type: 'number' } }
                },
                offsetX: { type: 'number' },
                offsetY: { type: 'number' },
                duration: { type: 'number', default: 0 },
                steps: { type: 'number', default: 1 },
                tabId: { type: 'string' }
              }
            }
          },
          {
            name: 'javascript_execute',
            description: 'Execute custom JavaScript code in the browser context. Powerful for advanced DOM manipulation, data extraction, and custom interactions.',
            category: 'advanced',
            inputSchema: {
              type: 'object',
              properties: {
                script: { type: 'string' },
                tabId: { type: 'string' }
              },
              required: ['script']
            }
          },
          {
            name: 'page_screenshot',
            description: 'Capture screenshot of the current page or specific elements. Essential for visual verification and documentation.',
            category: 'content',
            inputSchema: {
              type: 'object',
              properties: {
                path: { type: 'string', default: 'screenshot.png' },
                fullPage: { type: 'boolean', default: false },
                tabId: { type: 'string' }
              }
            }
          },
          {
            name: 'html_extract',
            description: 'Extract HTML content from the page or specific elements. Perfect for content analysis and data scraping.',
            category: 'content',
            inputSchema: {
              type: 'object',
              properties: {
                selector: { type: 'string' },
                tabId: { type: 'string' }
              }
            }
          },
          {
            name: 'text_extract',
            description: 'Extract visible text content from the page or specific elements. Ideal for reading displayed information and verification.',
            category: 'content',
            inputSchema: {
              type: 'object',
              properties: {
                selector: { type: 'string' },
                tabId: { type: 'string' }
              }
            }
          },
          {
            name: 'element_wait',
            description: 'Wait for specific elements to appear or become visible. Essential for handling dynamic content and loading states.',
            category: 'utility',
            inputSchema: {
              type: 'object',
              properties: {
                selector: { type: 'string' },
                timeout: { type: 'number', default: 30000 },
                tabId: { type: 'string' }
              },
              required: ['selector']
            }
          },
          {
            name: 'browser_close',
            description: 'Close the entire browser instance and clean up all sessions and resources.',
            category: 'browser-management',
            inputSchema: { type: 'object', properties: {} }
          },
          {
            name: 'url_get_current',
            description: 'Get the current URL of the active page or specified session.',
            category: 'navigation',
            inputSchema: {
              type: 'object',
              properties: { tabId: { type: 'string' } }
            }
          },
          {
            name: 'history_back',
            description: 'Navigate back in browser history, like clicking the back button.',
            category: 'navigation',
            inputSchema: {
              type: 'object',
              properties: { tabId: { type: 'string' } }
            }
          },
          {
            name: 'history_forward',
            description: 'Navigate forward in browser history, like clicking the forward button.',
            category: 'navigation',
            inputSchema: {
              type: 'object',
              properties: { tabId: { type: 'string' } }
            }
          },
          {
            name: 'page_reload',
            description: 'Reload the current page, refreshing all content and JavaScript state.',
            category: 'navigation',
            inputSchema: {
              type: 'object',
              properties: { tabId: { type: 'string' } }
            }
          },
          {
            name: 'session_set_active',
            description: 'Set which browser session should be the default target for subsequent operations.',
            category: 'session-management',
            inputSchema: {
              type: 'object',
              properties: { tabId: { type: 'string' } },
              required: ['tabId']
            }
          },

          // NEW DEBUG TOOLS
          {
            name: 'debug_console_logs',
            description: 'Retrieve captured browser console messages (log, error, warn, info, debug). Essential for debugging JavaScript applications and monitoring real-time activity.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                since: { type: 'number', description: 'Timestamp to filter logs since' },
                types: {
                  type: 'array',
                  items: { type: 'string', enum: ['log', 'error', 'warn', 'info', 'debug'] },
                  description: 'Filter by log types'
                },
                limit: { type: 'number', default: 50, description: 'Max number of logs to return' }
              }
            }
          },
          {
            name: 'debug_javascript_errors',
            description: 'Get JavaScript errors and exceptions with full stack traces. Critical for identifying and debugging client-side issues.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                since: { type: 'number' },
                limit: { type: 'number', default: 20 }
              }
            }
          },
          {
            name: 'debug_network_activity',
            description: 'Monitor HTTP requests, responses, and network timing. Perfect for API debugging and performance analysis.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                since: { type: 'number' },
                filter: { type: 'string', enum: ['all', 'xhr', 'websocket', 'fetch'], default: 'all' },
                limit: { type: 'number', default: 30 }
              }
            }
          },
          {
            name: 'debug_websocket_messages',
            description: 'Capture WebSocket traffic including Phoenix LiveView messages. Ideal for real-time application debugging and multiplayer game development.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                since: { type: 'number' },
                limit: { type: 'number', default: 50 }
              }
            }
          },
          {
            name: 'debug_performance_metrics',
            description: 'Get detailed performance metrics including timing, memory usage, and paint events. Essential for performance optimization.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' }
              }
            }
          },
          {
            name: 'debug_monitoring_start',
            description: 'Start or restart comprehensive monitoring for console logs, errors, network activity, and WebSocket messages.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                types: {
                  type: 'array',
                  items: { type: 'string', enum: ['console', 'errors', 'network', 'websocket', 'performance'] },
                  default: ['console', 'errors', 'network', 'websocket']
                }
              }
            }
          },
          {
            name: 'debug_buffers_clear',
            description: 'Clear accumulated debug data buffers to free memory and start fresh monitoring.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                types: {
                  type: 'array',
                  items: { type: 'string', enum: ['console', 'errors', 'network', 'websocket'] }
                }
              }
            }
          },
          {
            name: 'debug_activity_all',
            description: 'Get a comprehensive feed combining console logs, errors, network activity, and WebSocket messages. Perfect for holistic debugging.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                since: { type: 'number' },
                limit: { type: 'number', default: 100 }
              }
            }
          },
          {
            name: 'debug_helpers_inject',
            description: 'Inject custom debugging utilities and helper functions into the page context for enhanced debugging capabilities.',
            category: 'debugging',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                includeWebSocketMonitoring: { type: 'boolean', default: true }
              }
            }
          },

          // CANVAS PERFORMANCE TOOLS
          {
            name: 'perf_tracing',
            description: 'Control Playwright tracing for comprehensive timeline capture. Generates trace files for detailed performance analysis of game rendering and interactions.',
            category: 'canvas-performance',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                action: { type: 'string', enum: ['start', 'stop', 'status'], description: 'Tracing action to perform' },
                path: { type: 'string', default: 'trace.zip', description: 'Output path for trace file (stop action)' },
                screenshots: { type: 'boolean', default: true, description: 'Include screenshots in trace' },
                snapshots: { type: 'boolean', default: true, description: 'Include DOM snapshots in trace' }
              },
              required: ['action']
            }
          },
          {
            name: 'perf_resource_timing',
            description: 'Analyze resource loading performance: asset load times, cache hit rates, and network timing breakdown. Uses Resource Timing API.',
            category: 'canvas-performance',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                filter: { type: 'string', enum: ['all', 'script', 'img', 'css', 'fetch', 'xmlhttprequest'], default: 'all' },
                limit: { type: 'number', default: 50 },
                includeTimingBreakdown: { type: 'boolean', default: true, description: 'Include DNS, TCP, SSL, TTFB breakdown' }
              }
            }
          },
          {
            name: 'perf_frame_analysis',
            description: 'Analyze frame rate and timing using requestAnimationFrame. Measures FPS, detects jank (frames >16.67ms), and identifies frame time distribution. Essential for Canvas 2D game performance.',
            category: 'canvas-performance',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                action: { type: 'string', enum: ['start', 'stop', 'get', 'clear'], default: 'get' },
                duration: { type: 'number', default: 5000, description: 'Duration in ms to sample (for start action)' },
                jankThreshold: { type: 'number', default: 16.67, description: 'Frame time threshold for jank detection (ms)' }
              }
            }
          },
          {
            name: 'perf_long_tasks',
            description: 'Detect long JavaScript tasks (>50ms) blocking the main thread. Uses PerformanceObserver for longtask detection. Critical for identifying game loop bottlenecks.',
            category: 'canvas-performance',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                action: { type: 'string', enum: ['start', 'stop', 'get', 'clear'], default: 'get' },
                threshold: { type: 'number', default: 50, description: 'Minimum task duration to capture (ms)' },
                limit: { type: 'number', default: 100 }
              }
            }
          },
          {
            name: 'perf_canvas_metrics',
            description: 'Monitor Canvas 2D performance: draw call counts, canvas dimensions, and render timing. Hooks into CanvasRenderingContext2D methods to track fillRect, drawImage, stroke, etc.',
            category: 'canvas-performance',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                action: { type: 'string', enum: ['start', 'stop', 'get', 'snapshot'], default: 'get' },
                canvasSelector: { type: 'string', default: 'canvas', description: 'CSS selector for target canvas' },
                trackMethods: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Canvas methods to track (default: fillRect, strokeRect, drawImage, fillText, fill, stroke, clearRect, arc)'
                }
              }
            }
          },
          {
            name: 'perf_layout_stability',
            description: 'Monitor Cumulative Layout Shift (CLS) for elements around the game canvas. Detects unexpected layout shifts that could affect gameplay or user experience.',
            category: 'canvas-performance',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                action: { type: 'string', enum: ['start', 'stop', 'get', 'clear'], default: 'get' }
              }
            }
          },
          {
            name: 'perf_memory_estimation',
            description: 'Estimate memory usage and detect GC pauses in Firefox. Uses frame time spike analysis since Firefox lacks performance.memory API. Can track object lifecycles via FinalizationRegistry.',
            category: 'canvas-performance',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                action: { type: 'string', enum: ['start', 'stop', 'get', 'track_objects'], default: 'get' },
                gcPauseThreshold: { type: 'number', default: 50, description: 'Frame time spike threshold to detect GC (ms)' },
                objectTypes: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Object constructor names to track (for track_objects action)'
                }
              }
            }
          },
          {
            name: 'perf_game_loop',
            description: 'Instrument game loop to measure phase timing (update/tick, render/draw, idle). Can auto-detect via RAF hook or use manual marking with window.markGameLoopPhase().',
            category: 'canvas-performance',
            inputSchema: {
              type: 'object',
              properties: {
                tabId: { type: 'string' },
                action: { type: 'string', enum: ['start', 'stop', 'get', 'mark_phase'], default: 'get' },
                phase: { type: 'string', enum: ['update', 'render', 'idle', 'start_frame', 'end_frame'], description: 'Phase to mark (for mark_phase action)' },
                autoDetect: { type: 'boolean', default: true, description: 'Auto-detect phases by hooking RAF' }
              }
            }
          }
        ],
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          // Original tools
          case 'browser_launch':
            return await this.launchFirefoxMulti(args);
          case 'session_create':
            return await this.createTab(args);
          case 'session_list':
            return await this.listTabs();
          case 'session_close':
            return await this.closeTab(args);
          case 'session_set_active':
            return await this.setActiveTab(args);
          case 'page_navigate':
            return await this.navigate(args);
          case 'element_click':
            return await this.click(args);
          case 'input_type':
            return await this.typeText(args);
          case 'keyboard_press':
            return await this.sendKey(args);
          case 'element_drag':
            return await this.drag(args);
          case 'html_extract':
            return await this.getPageContent(args);
          case 'text_extract':
            return await this.getPageText(args);
          case 'page_screenshot':
            return await this.screenshot(args);
          case 'element_wait':
            return await this.waitForElement(args);
          case 'javascript_execute':
            return await this.executeScript(args);
          case 'browser_close':
            return await this.closeBrowser();
          case 'url_get_current':
            return await this.getCurrentUrl(args);
          case 'history_back':
            return await this.back(args);
          case 'history_forward':
            return await this.forward(args);
          case 'page_reload':
            return await this.reload(args);

          // NEW DEBUG TOOLS
          case 'debug_console_logs':
            return await this.getConsoleLogs(args);
          case 'debug_javascript_errors':
            return await this.getJavaScriptErrors(args);
          case 'debug_network_activity':
            return await this.getNetworkActivity(args);
          case 'debug_websocket_messages':
            return await this.getWebSocketMessages(args);
          case 'debug_performance_metrics':
            return await this.getPerformanceMetrics(args);
          case 'debug_monitoring_start':
            return await this.startMonitoring(args);
          case 'debug_buffers_clear':
            return await this.clearDebugBuffers(args);
          case 'debug_activity_all':
            return await this.getAllDebugActivity(args);
          case 'debug_helpers_inject':
            return await this.injectDebuggingHelpers(args);

          // CANVAS PERFORMANCE TOOLS
          case 'perf_tracing':
            return await this.controlTracing(args);
          case 'perf_resource_timing':
            return await this.getResourceTiming(args);
          case 'perf_frame_analysis':
            return await this.analyzeFrameRate(args);
          case 'perf_long_tasks':
            return await this.detectLongTasks(args);
          case 'perf_canvas_metrics':
            return await this.getCanvasMetrics(args);
          case 'perf_layout_stability':
            return await this.monitorLayoutStability(args);
          case 'perf_memory_estimation':
            return await this.estimateMemory(args);
          case 'perf_game_loop':
            return await this.instrumentGameLoop(args);

          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
        }
      } catch (error) {
        throw new McpError(ErrorCode.InternalError, `Error executing ${name}: ${error.message}`);
      }
    });
  }

  // Initialize debug buffers for a tab
  initDebugBuffers(tabId) {
    this.consoleLogs.set(tabId, []);
    this.jsErrors.set(tabId, []);
    this.networkActivity.set(tabId, []);
    this.wsMessages.set(tabId, []);
    this.performanceMetrics.set(tabId, { startTime: Date.now(), metrics: [] });
  }

  // Clear debug buffers for a tab
  clearTabDebugBuffers(tabId) {
    this.consoleLogs.delete(tabId);
    this.jsErrors.delete(tabId);
    this.networkActivity.delete(tabId);
    this.wsMessages.delete(tabId);
    this.performanceMetrics.delete(tabId);
  }

  // Setup monitoring listeners for a page
  async setupPageMonitoring(page, tabId) {
    console.error(`Setting up monitoring for tab: ${tabId}`);

    // Console monitoring
    page.on('console', (msg) => {
      const logs = this.consoleLogs.get(tabId) || [];
      logs.push({
        type: msg.type(),
        text: msg.text(),
        location: msg.location(),
        timestamp: Date.now()
      });
      this.consoleLogs.set(tabId, logs);
    });

    // JavaScript error monitoring
    page.on('pageerror', (error) => {
      const errors = this.jsErrors.get(tabId) || [];
      errors.push({
        message: error.message,
        stack: error.stack,
        timestamp: Date.now()
      });
      this.jsErrors.set(tabId, errors);
    });

    // Network monitoring
    page.on('request', (request) => {
      const activity = this.networkActivity.get(tabId) || [];
      activity.push({
        type: 'request',
        url: request.url(),
        method: request.method(),
        headers: request.headers(),
        resourceType: request.resourceType(),
        timestamp: Date.now()
      });
      this.networkActivity.set(tabId, activity);
    });

    page.on('response', (response) => {
      const activity = this.networkActivity.get(tabId) || [];
      activity.push({
        type: 'response',
        url: response.url(),
        status: response.status(),
        headers: response.headers(),
        timestamp: Date.now()
      });
      this.networkActivity.set(tabId, activity);
    });

    // Inject WebSocket monitoring
    await this.injectWebSocketMonitoring(page, tabId);
  }

  // Inject WebSocket monitoring code
  async injectWebSocketMonitoring(page, tabId) {
    await page.addInitScript(() => {
      // Store original WebSocket
      const OriginalWebSocket = window.WebSocket;
      
      // Array to store WebSocket messages
      window._wsMessages = window._wsMessages || [];
      
      // Override WebSocket constructor
      window.WebSocket = function(...args) {
        const ws = new OriginalWebSocket(...args);
        
        // Monitor incoming messages
        ws.addEventListener('message', (event) => {
          window._wsMessages.push({
            type: 'received',
            data: event.data,
            timestamp: Date.now(),
            url: ws.url
          });
        });
        
        // Monitor outgoing messages
        const originalSend = ws.send;
        ws.send = function(data) {
          window._wsMessages.push({
            type: 'sent',
            data: data,
            timestamp: Date.now(),
            url: ws.url
          });
          return originalSend.call(this, data);
        };
        
        return ws;
      };
      
      // Copy static properties
      Object.setPrototypeOf(window.WebSocket, OriginalWebSocket);
      Object.defineProperty(window.WebSocket, 'prototype', {
        value: OriginalWebSocket.prototype,
        writable: false
      });
    });
  }

  async launchFirefoxMulti(args = {}) {
    const { headless = false, enableDebugLogging = true } = args;
    
    try {
      this.browser = await firefox.launch({
        headless,
        firefoxUserPrefs: {
          'dom.webnotifications.enabled': false,
          'media.navigator.permission.disabled': true
        }
      });
      
      return {
        content: [{
          type: 'text',
          text: `Firefox launched successfully with debugging capabilities. Debug logging: ${enableDebugLogging ? 'enabled' : 'disabled'}`
        }]
      };
    } catch (error) {
      throw new Error(`Failed to launch Firefox: ${error.message}`);
    }
  }

  async createTab(args) {
    this.ensureBrowserRunning();
    const { tabId, url = 'about:blank', contextId, enableMonitoring = true } = args;
    
    if (this.pages.has(tabId)) {
      throw new Error(`Tab with ID '${tabId}' already exists`);
    }

    // Create or reuse context
    const effectiveContextId = contextId || `context-${tabId}`;
    let context;
    
    if (this.contexts.has(effectiveContextId)) {
      context = this.contexts.get(effectiveContextId);
    } else {
      context = await this.browser.newContext({
        storageState: undefined // Start with clean state
      });
      this.contexts.set(effectiveContextId, context);
    }

    // Create new page in the context
    const page = await context.newPage();
    
    // Initialize debug buffers
    this.initDebugBuffers(tabId);
    
    // Setup monitoring if enabled
    if (enableMonitoring) {
      await this.setupPageMonitoring(page, tabId);
    }
    
    await page.goto(url);
    this.pages.set(tabId, page);
    
    // Set as active tab if no active tab exists
    if (!this.activeTabId) {
      this.activeTabId = tabId;
    }

    return {
      content: [{
        type: 'text',
        text: `Tab '${tabId}' created with debugging ${enableMonitoring ? 'enabled' : 'disabled'}. URL: ${url}. Context: ${effectiveContextId}`
      }]
    };
  }

  // DEBUG TOOL IMPLEMENTATIONS

  async getConsoleLogs(args = {}) {
    const { tabId, since, types, limit = 50 } = args;
    const effectiveTabId = tabId || this.activeTabId;
    
    if (!effectiveTabId || !this.consoleLogs.has(effectiveTabId)) {
      return { content: [{ type: 'text', text: 'No console logs available for this tab' }] };
    }

    let logs = this.consoleLogs.get(effectiveTabId);
    
    // Filter by timestamp
    if (since) {
      logs = logs.filter(log => log.timestamp >= since);
    }
    
    // Filter by types
    if (types && types.length > 0) {
      logs = logs.filter(log => types.includes(log.type));
    }
    
    // Limit results
    logs = logs.slice(-limit);

    return {
      content: [{
        type: 'text',
        text: `Console Logs (${logs.length}):\n` + JSON.stringify(logs, null, 2)
      }]
    };
  }

  async getJavaScriptErrors(args = {}) {
    const { tabId, since, limit = 20 } = args;
    const effectiveTabId = tabId || this.activeTabId;
    
    if (!effectiveTabId || !this.jsErrors.has(effectiveTabId)) {
      return { content: [{ type: 'text', text: 'No JavaScript errors captured for this tab' }] };
    }

    let errors = this.jsErrors.get(effectiveTabId);
    
    if (since) {
      errors = errors.filter(error => error.timestamp >= since);
    }
    
    errors = errors.slice(-limit);

    return {
      content: [{
        type: 'text',
        text: `JavaScript Errors (${errors.length}):\n` + JSON.stringify(errors, null, 2)
      }]
    };
  }

  async getNetworkActivity(args = {}) {
    const { tabId, since, filter = 'all', limit = 30 } = args;
    const effectiveTabId = tabId || this.activeTabId;
    
    if (!effectiveTabId || !this.networkActivity.has(effectiveTabId)) {
      return { content: [{ type: 'text', text: 'No network activity captured for this tab' }] };
    }

    let activity = this.networkActivity.get(effectiveTabId);
    
    if (since) {
      activity = activity.filter(item => item.timestamp >= since);
    }
    
    if (filter !== 'all') {
      switch (filter) {
        case 'xhr':
          activity = activity.filter(item => item.resourceType === 'xhr');
          break;
        case 'websocket':
          activity = activity.filter(item => item.resourceType === 'websocket');
          break;
        case 'fetch':
          activity = activity.filter(item => item.resourceType === 'fetch');
          break;
      }
    }
    
    activity = activity.slice(-limit);

    return {
      content: [{
        type: 'text',
        text: `Network Activity (${activity.length}):\n` + JSON.stringify(activity, null, 2)
      }]
    };
  }

  async getWebSocketMessages(args = {}) {
    const { tabId, since, limit = 50 } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);
    
    // Get WebSocket messages from injected monitoring
    const wsMessages = await page.evaluate(() => {
      return window._wsMessages || [];
    });
    
    let filteredMessages = wsMessages;
    
    if (since) {
      filteredMessages = filteredMessages.filter(msg => msg.timestamp >= since);
    }
    
    filteredMessages = filteredMessages.slice(-limit);

    return {
      content: [{
        type: 'text',
        text: `WebSocket Messages (${filteredMessages.length}):\n` + JSON.stringify(filteredMessages, null, 2)
      }]
    };
  }

  async getPerformanceMetrics(args = {}) {
    const { tabId } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);
    
    // Get performance metrics from browser
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const paint = performance.getEntriesByType('paint');
      
      return {
        navigation: nav ? {
          domContentLoaded: nav.domContentLoadedEventEnd - nav.domContentLoadedEventStart,
          loadComplete: nav.loadEventEnd - nav.loadEventStart,
          totalTime: nav.loadEventEnd - nav.fetchStart
        } : null,
        paint: paint.map(p => ({ name: p.name, startTime: p.startTime })),
        memory: performance.memory ? {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit
        } : null,
        timestamp: Date.now()
      };
    });

    return {
      content: [{
        type: 'text',
        text: `Performance Metrics:\n` + JSON.stringify(metrics, null, 2)
      }]
    };
  }

  async getAllDebugActivity(args = {}) {
    const { tabId, since, limit = 100 } = args;
    const effectiveTabId = tabId || this.activeTabId;
    
    // Combine all debug events with timestamps
    const allEvents = [];
    
    // Console logs
    const logs = this.consoleLogs.get(effectiveTabId) || [];
    logs.forEach(log => allEvents.push({ ...log, source: 'console' }));
    
    // JavaScript errors
    const errors = this.jsErrors.get(effectiveTabId) || [];
    errors.forEach(error => allEvents.push({ ...error, source: 'error' }));
    
    // Network activity
    const network = this.networkActivity.get(effectiveTabId) || [];
    network.forEach(activity => allEvents.push({ ...activity, source: 'network' }));
    
    // WebSocket messages (get from page)
    if (this.pages.has(effectiveTabId)) {
      const page = this.pages.get(effectiveTabId);
      const wsMessages = await page.evaluate(() => window._wsMessages || []);
      wsMessages.forEach(msg => allEvents.push({ ...msg, source: 'websocket' }));
    }
    
    // Sort by timestamp
    allEvents.sort((a, b) => a.timestamp - b.timestamp);
    
    // Filter by since
    let filtered = since ? allEvents.filter(event => event.timestamp >= since) : allEvents;
    
    // Limit results
    filtered = filtered.slice(-limit);

    return {
      content: [{
        type: 'text',
        text: `All Debug Activity (${filtered.length} events):\n` + JSON.stringify(filtered, null, 2)
      }]
    };
  }

  async clearDebugBuffers(args = {}) {
    const { tabId, types } = args;
    const effectiveTabId = tabId || this.activeTabId;
    
    if (!types || types.length === 0) {
      // Clear all buffers
      this.consoleLogs.set(effectiveTabId, []);
      this.jsErrors.set(effectiveTabId, []);
      this.networkActivity.set(effectiveTabId, []);
      
      // Clear WebSocket messages
      if (this.pages.has(effectiveTabId)) {
        const page = this.pages.get(effectiveTabId);
        await page.evaluate(() => { window._wsMessages = []; });
      }
    } else {
      // Clear specific buffers
      if (types.includes('console')) this.consoleLogs.set(effectiveTabId, []);
      if (types.includes('errors')) this.jsErrors.set(effectiveTabId, []);
      if (types.includes('network')) this.networkActivity.set(effectiveTabId, []);
      if (types.includes('websocket') && this.pages.has(effectiveTabId)) {
        const page = this.pages.get(effectiveTabId);
        await page.evaluate(() => { window._wsMessages = []; });
      }
    }

    return {
      content: [{
        type: 'text',
        text: `Debug buffers cleared for tab '${effectiveTabId}': ${types ? types.join(', ') : 'all'}`
      }]
    };
  }

  async injectDebuggingHelpers(args = {}) {
    const { tabId, includeWebSocketMonitoring = true } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);
    
    // Inject comprehensive debugging helpers
    await page.evaluate(() => {
      // Enhanced console capture
      window._debugLogs = window._debugLogs || [];
      
      if (!window._originalConsole) {
        window._originalConsole = {
          log: console.log,
          error: console.error,
          warn: console.warn,
          info: console.info,
          debug: console.debug
        };
        
        ['log', 'error', 'warn', 'info', 'debug'].forEach(method => {
          console[method] = function(...args) {
            window._debugLogs.push({
              type: method,
              args: args,
              timestamp: Date.now(),
              stack: new Error().stack
            });
            window._originalConsole[method].apply(console, args);
          };
        });
      }
      
      // Helper functions
      window.getDebugLogs = () => JSON.stringify(window._debugLogs, null, 2);
      window.clearDebugLogs = () => window._debugLogs = [];
      window.getWSMessages = () => JSON.stringify(window._wsMessages || [], null, 2);
      window.clearWSMessages = () => window._wsMessages = [];
      
      // Global error handler
      if (!window._errorHandlerInstalled) {
        window.addEventListener('error', (event) => {
          window._debugLogs.push({
            type: 'uncaught-error',
            message: event.message,
            filename: event.filename,
            lineno: event.lineno,
            colno: event.colno,
            error: event.error ? event.error.toString() : null,
            timestamp: Date.now()
          });
        });
        
        window.addEventListener('unhandledrejection', (event) => {
          window._debugLogs.push({
            type: 'unhandled-promise-rejection',
            reason: event.reason ? event.reason.toString() : 'Unknown',
            timestamp: Date.now()
          });
        });
        
        window._errorHandlerInstalled = true;
      }
    });
    
    return {
      content: [{
        type: 'text',
        text: `Debugging helpers injected into tab '${effectiveTabId}'. Use window.getDebugLogs(), window.getWSMessages(), etc.`
      }]
    };
  }

  // ========================================
  // CANVAS PERFORMANCE TOOL IMPLEMENTATIONS
  // ========================================

  // Helper method for consistent response formatting
  formatPerfResponse(title, data) {
    return {
      content: [{
        type: 'text',
        text: `${title}:\n${JSON.stringify(data, null, 2)}`
      }]
    };
  }

  // Tool 1: perf_tracing - Playwright tracing control
  async controlTracing(args) {
    const { tabId, action, path = 'trace.zip', screenshots = true, snapshots = true } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);
    const context = page.context();

    switch (action) {
      case 'start':
        await context.tracing.start({
          screenshots,
          snapshots,
          sources: true
        });
        this.tracingState.set(effectiveTabId, { active: true, startTime: Date.now() });
        return this.formatPerfResponse('Tracing', { status: 'started', tabId: effectiveTabId });

      case 'stop':
        const state = this.tracingState.get(effectiveTabId);
        const tracePath = path.includes(effectiveTabId) ? path : path.replace('.zip', `_${effectiveTabId}.zip`);
        await context.tracing.stop({ path: tracePath });
        this.tracingState.set(effectiveTabId, { active: false });
        return this.formatPerfResponse('Tracing', {
          status: 'stopped',
          path: tracePath,
          duration: state ? Date.now() - state.startTime : 'unknown'
        });

      case 'status':
        const currentState = this.tracingState.get(effectiveTabId);
        return this.formatPerfResponse('Tracing Status', currentState || { active: false });

      default:
        throw new Error(`Unknown tracing action: ${action}`);
    }
  }

  // Tool 2: perf_resource_timing - Resource loading performance
  async getResourceTiming(args = {}) {
    const { tabId, filter = 'all', limit = 50, includeTimingBreakdown = true } = args;
    const page = this.getPage(tabId || this.activeTabId);

    const resources = await page.evaluate((config) => {
      const entries = performance.getEntriesByType('resource');

      let filtered = entries;
      if (config.filter !== 'all') {
        filtered = entries.filter(e => e.initiatorType === config.filter);
      }

      const processed = filtered.slice(-config.limit).map(entry => {
        const result = {
          name: entry.name.split('/').pop() || entry.name,
          fullUrl: entry.name,
          type: entry.initiatorType,
          duration: Math.round(entry.duration * 100) / 100,
          transferSize: entry.transferSize,
          encodedBodySize: entry.encodedBodySize,
          decodedBodySize: entry.decodedBodySize,
          cached: entry.transferSize === 0 && entry.decodedBodySize > 0
        };

        if (config.includeTimingBreakdown) {
          result.timing = {
            dns: Math.round((entry.domainLookupEnd - entry.domainLookupStart) * 100) / 100,
            tcp: Math.round((entry.connectEnd - entry.connectStart) * 100) / 100,
            ssl: entry.secureConnectionStart > 0 ? Math.round((entry.connectEnd - entry.secureConnectionStart) * 100) / 100 : 0,
            ttfb: Math.round((entry.responseStart - entry.requestStart) * 100) / 100,
            download: Math.round((entry.responseEnd - entry.responseStart) * 100) / 100
          };
        }
        return result;
      });

      const cacheHits = processed.filter(r => r.cached).length;

      return {
        resources: processed,
        summary: {
          total: processed.length,
          cacheHits: cacheHits,
          cacheHitRate: processed.length > 0 ? ((cacheHits / processed.length) * 100).toFixed(2) + '%' : '0%',
          totalTransferSize: processed.reduce((a, r) => a + (r.transferSize || 0), 0),
          avgDuration: processed.length > 0 ? Math.round(processed.reduce((a, r) => a + r.duration, 0) / processed.length * 100) / 100 : 0
        }
      };
    }, { filter, limit, includeTimingBreakdown });

    return this.formatPerfResponse('Resource Timing', resources);
  }

  // Tool 3: perf_frame_analysis - FPS and jank detection
  async analyzeFrameRate(args = {}) {
    const { tabId, action = 'get', duration = 5000, jankThreshold = 16.67 } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);

    switch (action) {
      case 'start':
        await page.evaluate((config) => {
          window._frameMetrics = {
            samples: [],
            startTime: performance.now(),
            lastFrameTime: performance.now(),
            analyzing: true,
            jankThreshold: config.jankThreshold,
            duration: config.duration
          };

          function sample() {
            if (!window._frameMetrics || !window._frameMetrics.analyzing) return;

            const now = performance.now();
            const delta = now - window._frameMetrics.lastFrameTime;

            window._frameMetrics.samples.push({
              timestamp: now - window._frameMetrics.startTime,
              delta: delta,
              isJank: delta > window._frameMetrics.jankThreshold
            });

            window._frameMetrics.lastFrameTime = now;

            // Auto-stop after duration
            if (now - window._frameMetrics.startTime < window._frameMetrics.duration) {
              requestAnimationFrame(sample);
            } else {
              window._frameMetrics.analyzing = false;
            }
          }
          requestAnimationFrame(sample);
        }, { jankThreshold, duration });

        this.frameMetrics.set(effectiveTabId, { analyzing: true, startTime: Date.now() });
        return this.formatPerfResponse('Frame Analysis', { status: 'started', duration, jankThreshold });

      case 'stop':
        await page.evaluate(() => {
          if (window._frameMetrics) window._frameMetrics.analyzing = false;
        });
        return this.formatPerfResponse('Frame Analysis', { status: 'stopped' });

      case 'get':
        const metrics = await page.evaluate(() => {
          if (!window._frameMetrics) return { error: 'No frame analysis running. Use action: "start" first.' };
          const samples = window._frameMetrics.samples;
          if (samples.length < 2) return { error: 'Insufficient samples', sampleCount: samples.length };

          const deltas = samples.map(s => s.delta).filter(d => d > 0 && d < 1000); // Filter outliers
          const jankFrames = samples.filter(s => s.isJank);

          const sorted = [...deltas].sort((a, b) => a - b);

          return {
            sampleCount: samples.length,
            analyzing: window._frameMetrics.analyzing,
            duration: samples.length > 0 ? samples[samples.length - 1].timestamp : 0,
            fps: {
              average: Math.round(1000 / (deltas.reduce((a, b) => a + b, 0) / deltas.length) * 10) / 10,
              min: Math.round(1000 / Math.max(...deltas) * 10) / 10,
              max: Math.round(1000 / Math.min(...deltas) * 10) / 10
            },
            frameTimes: {
              average: Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length * 100) / 100,
              min: Math.round(Math.min(...deltas) * 100) / 100,
              max: Math.round(Math.max(...deltas) * 100) / 100,
              p50: Math.round(sorted[Math.floor(sorted.length * 0.5)] * 100) / 100,
              p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 100) / 100,
              p99: Math.round(sorted[Math.floor(sorted.length * 0.99)] * 100) / 100
            },
            jank: {
              count: jankFrames.length,
              percentage: (jankFrames.length / samples.length * 100).toFixed(2) + '%',
              threshold: window._frameMetrics.jankThreshold
            }
          };
        });
        return this.formatPerfResponse('Frame Analysis', metrics);

      case 'clear':
        await page.evaluate(() => { window._frameMetrics = null; });
        this.frameMetrics.delete(effectiveTabId);
        return this.formatPerfResponse('Frame Analysis', { status: 'cleared' });

      default:
        throw new Error(`Unknown frame analysis action: ${action}`);
    }
  }

  // Tool 4: perf_long_tasks - Long task detection
  async detectLongTasks(args = {}) {
    const { tabId, action = 'get', threshold = 50, limit = 100 } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);

    switch (action) {
      case 'start':
        await page.evaluate((config) => {
          window._longTasks = [];
          window._longTaskThreshold = config.threshold;

          if (window._longTaskObserver) {
            window._longTaskObserver.disconnect();
          }

          try {
            window._longTaskObserver = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                if (entry.duration >= window._longTaskThreshold) {
                  window._longTasks.push({
                    name: entry.name,
                    duration: Math.round(entry.duration * 100) / 100,
                    startTime: Math.round(entry.startTime * 100) / 100,
                    timestamp: Date.now(),
                    attribution: entry.attribution ? entry.attribution.map(a => ({
                      containerType: a.containerType,
                      containerSrc: a.containerSrc,
                      containerId: a.containerId
                    })) : []
                  });
                }
              }
            });

            window._longTaskObserver.observe({ type: 'longtask', buffered: true });
            window._longTasksActive = true;
          } catch (e) {
            window._longTasksError = e.message;
            window._longTasksActive = false;
          }
        }, { threshold });

        this.longTasks.set(effectiveTabId, []);
        return this.formatPerfResponse('Long Tasks', { status: 'started', threshold });

      case 'stop':
        await page.evaluate(() => {
          if (window._longTaskObserver) {
            window._longTaskObserver.disconnect();
            window._longTaskObserver = null;
          }
          window._longTasksActive = false;
        });
        return this.formatPerfResponse('Long Tasks', { status: 'stopped' });

      case 'get':
        const tasks = await page.evaluate((config) => {
          if (window._longTasksError) {
            return { error: window._longTasksError, supported: false };
          }

          const allTasks = window._longTasks || [];
          const recent = allTasks.slice(-config.limit);

          return {
            active: window._longTasksActive || false,
            tasks: recent,
            summary: {
              count: allTasks.length,
              totalBlockingTime: Math.round(allTasks.reduce((a, t) => a + Math.max(0, t.duration - 50), 0) * 100) / 100,
              avgDuration: allTasks.length > 0 ? Math.round(allTasks.reduce((a, t) => a + t.duration, 0) / allTasks.length * 100) / 100 : 0,
              maxDuration: allTasks.length > 0 ? Math.max(...allTasks.map(t => t.duration)) : 0
            }
          };
        }, { limit });

        return this.formatPerfResponse('Long Tasks', tasks);

      case 'clear':
        await page.evaluate(() => { window._longTasks = []; });
        return this.formatPerfResponse('Long Tasks', { status: 'cleared' });

      default:
        throw new Error(`Unknown long tasks action: ${action}`);
    }
  }

  // Tool 5: perf_canvas_metrics - Canvas draw call tracking
  async getCanvasMetrics(args = {}) {
    const { tabId, action = 'get', canvasSelector = 'canvas', trackMethods } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);

    const defaultMethods = ['fillRect', 'strokeRect', 'drawImage', 'fillText', 'strokeText', 'fill', 'stroke', 'clearRect', 'arc', 'putImageData'];
    const methods = trackMethods || defaultMethods;

    switch (action) {
      case 'start':
        const startResult = await page.evaluate((config) => {
          const canvas = document.querySelector(config.selector);
          if (!canvas) return { error: `Canvas not found: ${config.selector}` };

          const ctx = canvas.getContext('2d');
          if (!ctx) return { error: 'Could not get 2D context from canvas' };

          window._canvasMetrics = {
            calls: {},
            frameDrawCalls: [],
            currentFrameCalls: 0,
            startTime: performance.now(),
            tracking: true,
            canvasInfo: {
              width: canvas.width,
              height: canvas.height,
              cssWidth: canvas.clientWidth,
              cssHeight: canvas.clientHeight,
              pixelRatio: window.devicePixelRatio || 1
            }
          };

          // Initialize call counters
          config.methods.forEach(method => {
            window._canvasMetrics.calls[method] = 0;
          });

          // Store original methods and hook them
          window._canvasOriginalMethods = window._canvasOriginalMethods || {};
          config.methods.forEach(method => {
            if (ctx[method] && !window._canvasOriginalMethods[method]) {
              window._canvasOriginalMethods[method] = ctx[method].bind(ctx);
              ctx[method] = function(...args) {
                if (window._canvasMetrics && window._canvasMetrics.tracking) {
                  window._canvasMetrics.calls[method]++;
                  window._canvasMetrics.currentFrameCalls++;
                }
                return window._canvasOriginalMethods[method](...args);
              };
            }
          });

          // Track per-frame draw calls
          function trackFrame() {
            if (!window._canvasMetrics || !window._canvasMetrics.tracking) return;

            window._canvasMetrics.frameDrawCalls.push({
              timestamp: performance.now() - window._canvasMetrics.startTime,
              calls: window._canvasMetrics.currentFrameCalls
            });
            window._canvasMetrics.currentFrameCalls = 0;

            requestAnimationFrame(trackFrame);
          }
          requestAnimationFrame(trackFrame);

          return { success: true, canvasInfo: window._canvasMetrics.canvasInfo };
        }, { selector: canvasSelector, methods });

        if (startResult.error) {
          return this.formatPerfResponse('Canvas Metrics', startResult);
        }

        this.canvasMetrics.set(effectiveTabId, { tracking: true });
        return this.formatPerfResponse('Canvas Metrics', { status: 'started', ...startResult });

      case 'stop':
        await page.evaluate(() => {
          if (window._canvasMetrics) window._canvasMetrics.tracking = false;
        });
        return this.formatPerfResponse('Canvas Metrics', { status: 'stopped' });

      case 'get':
      case 'snapshot':
        const metrics = await page.evaluate(() => {
          if (!window._canvasMetrics) return { error: 'No canvas metrics. Use action: "start" first.' };

          const frameData = window._canvasMetrics.frameDrawCalls;
          const callsPerFrame = frameData.map(f => f.calls);

          return {
            canvasInfo: window._canvasMetrics.canvasInfo,
            tracking: window._canvasMetrics.tracking,
            totalCalls: window._canvasMetrics.calls,
            grandTotal: Object.values(window._canvasMetrics.calls).reduce((a, b) => a + b, 0),
            perFrame: callsPerFrame.length > 0 ? {
              average: Math.round(callsPerFrame.reduce((a, b) => a + b, 0) / callsPerFrame.length * 10) / 10,
              max: Math.max(...callsPerFrame),
              min: Math.min(...callsPerFrame)
            } : null,
            duration: Math.round((performance.now() - window._canvasMetrics.startTime) * 100) / 100,
            frameCount: frameData.length
          };
        });
        return this.formatPerfResponse('Canvas Metrics', metrics);

      default:
        throw new Error(`Unknown canvas metrics action: ${action}`);
    }
  }

  // Tool 6: perf_layout_stability - CLS monitoring
  async monitorLayoutStability(args = {}) {
    const { tabId, action = 'get' } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);

    switch (action) {
      case 'start':
        await page.evaluate(() => {
          window._layoutShifts = [];
          window._clsScore = 0;

          if (window._layoutShiftObserver) {
            window._layoutShiftObserver.disconnect();
          }

          try {
            window._layoutShiftObserver = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                if (!entry.hadRecentInput) {
                  window._clsScore += entry.value;
                  window._layoutShifts.push({
                    value: Math.round(entry.value * 10000) / 10000,
                    startTime: Math.round(entry.startTime * 100) / 100,
                    timestamp: Date.now(),
                    sources: entry.sources ? entry.sources.slice(0, 3).map(s => ({
                      node: s.node ? s.node.tagName : 'unknown',
                      currentRect: s.currentRect ? {
                        x: Math.round(s.currentRect.x),
                        y: Math.round(s.currentRect.y),
                        width: Math.round(s.currentRect.width),
                        height: Math.round(s.currentRect.height)
                      } : null
                    })) : []
                  });
                }
              }
            });

            window._layoutShiftObserver.observe({ type: 'layout-shift', buffered: true });
            window._clsActive = true;
          } catch (e) {
            window._clsError = e.message;
            window._clsActive = false;
          }
        });

        this.layoutShifts.set(effectiveTabId, []);
        return this.formatPerfResponse('Layout Stability', { status: 'started' });

      case 'stop':
        await page.evaluate(() => {
          if (window._layoutShiftObserver) {
            window._layoutShiftObserver.disconnect();
            window._layoutShiftObserver = null;
          }
          window._clsActive = false;
        });
        return this.formatPerfResponse('Layout Stability', { status: 'stopped' });

      case 'get':
        const clsData = await page.evaluate(() => {
          if (window._clsError) {
            return { error: window._clsError, supported: false };
          }

          const score = window._clsScore || 0;
          return {
            active: window._clsActive || false,
            cumulativeScore: Math.round(score * 10000) / 10000,
            rating: score < 0.1 ? 'good' : score < 0.25 ? 'needs-improvement' : 'poor',
            shiftCount: (window._layoutShifts || []).length,
            recentShifts: (window._layoutShifts || []).slice(-10)
          };
        });

        return this.formatPerfResponse('Layout Stability (CLS)', clsData);

      case 'clear':
        await page.evaluate(() => {
          window._layoutShifts = [];
          window._clsScore = 0;
        });
        return this.formatPerfResponse('Layout Stability', { status: 'cleared' });

      default:
        throw new Error(`Unknown layout stability action: ${action}`);
    }
  }

  // Tool 7: perf_memory_estimation - GC detection and memory tracking
  async estimateMemory(args = {}) {
    const { tabId, action = 'get', gcPauseThreshold = 50, objectTypes } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);

    switch (action) {
      case 'start':
        await page.evaluate((config) => {
          window._memoryMetrics = {
            gcPauses: [],
            frameTimes: [],
            lastFrameTime: performance.now(),
            startTime: performance.now(),
            tracking: true,
            gcPauseThreshold: config.gcPauseThreshold
          };

          function detectGC() {
            if (!window._memoryMetrics || !window._memoryMetrics.tracking) return;

            const now = performance.now();
            const delta = now - window._memoryMetrics.lastFrameTime;

            // Only track reasonable frame times (filter out tab switches etc)
            if (delta < 1000) {
              window._memoryMetrics.frameTimes.push(delta);

              // Frame time spike likely indicates GC
              if (delta > window._memoryMetrics.gcPauseThreshold) {
                window._memoryMetrics.gcPauses.push({
                  timestamp: now - window._memoryMetrics.startTime,
                  duration: Math.round(delta * 100) / 100,
                  suspected: 'gc-pause'
                });
              }
            }

            window._memoryMetrics.lastFrameTime = now;
            requestAnimationFrame(detectGC);
          }
          requestAnimationFrame(detectGC);

          // Check if measureUserAgentSpecificMemory is available
          window._memoryMetrics.browserMemorySupported = typeof performance.measureUserAgentSpecificMemory === 'function';

        }, { gcPauseThreshold });

        return this.formatPerfResponse('Memory Estimation', { status: 'started', gcPauseThreshold });

      case 'track_objects':
        await page.evaluate(() => {
          window._objectTracking = {
            created: {},
            collected: {},
            registry: null
          };

          if (typeof FinalizationRegistry !== 'undefined') {
            window._objectTracking.registry = new FinalizationRegistry((type) => {
              window._objectTracking.collected[type] = (window._objectTracking.collected[type] || 0) + 1;
            });

            window.trackObject = (obj, type) => {
              type = type || obj.constructor.name;
              window._objectTracking.created[type] = (window._objectTracking.created[type] || 0) + 1;
              window._objectTracking.registry.register(obj, type);
            };

            window._objectTracking.available = true;
          } else {
            window._objectTracking.available = false;
          }
        });

        return this.formatPerfResponse('Object Tracking', {
          status: 'initialized',
          usage: 'Call window.trackObject(obj, "TypeName") to track objects'
        });

      case 'stop':
        await page.evaluate(() => {
          if (window._memoryMetrics) window._memoryMetrics.tracking = false;
        });
        return this.formatPerfResponse('Memory Estimation', { status: 'stopped' });

      case 'get':
        const memoryData = await page.evaluate(async () => {
          const metrics = window._memoryMetrics || {};
          const tracking = window._objectTracking || {};

          let browserMemory = null;
          if (typeof performance.measureUserAgentSpecificMemory === 'function') {
            try {
              browserMemory = await performance.measureUserAgentSpecificMemory();
            } catch (e) {
              browserMemory = { error: 'Requires cross-origin isolation' };
            }
          }

          const frameTimes = metrics.frameTimes || [];
          const gcPauses = metrics.gcPauses || [];

          return {
            tracking: metrics.tracking || false,
            duration: metrics.startTime ? Math.round(performance.now() - metrics.startTime) : 0,
            gcPauses: {
              detected: gcPauses.length,
              recent: gcPauses.slice(-10),
              totalPauseTime: Math.round(gcPauses.reduce((a, p) => a + p.duration, 0) * 100) / 100
            },
            frameTimeAnalysis: {
              sampleCount: frameTimes.length,
              avgFrameTime: frameTimes.length > 0 ? Math.round(frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length * 100) / 100 : 0,
              spikes: frameTimes.filter(t => t > 50).length
            },
            objectTracking: tracking.available !== undefined ? {
              available: tracking.available,
              created: tracking.created || {},
              collected: tracking.collected || {},
              retained: tracking.created ? Object.keys(tracking.created).reduce((acc, type) => {
                acc[type] = (tracking.created[type] || 0) - (tracking.collected[type] || 0);
                return acc;
              }, {}) : {}
            } : null,
            browserMemory: browserMemory
          };
        });

        return this.formatPerfResponse('Memory Estimation', memoryData);

      default:
        throw new Error(`Unknown memory estimation action: ${action}`);
    }
  }

  // Tool 8: perf_game_loop - Game loop instrumentation
  async instrumentGameLoop(args = {}) {
    const { tabId, action = 'get', phase, autoDetect = true } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);

    switch (action) {
      case 'start':
        await page.evaluate((config) => {
          window._gameLoopMetrics = {
            frames: [],
            currentFrame: null,
            startTime: performance.now(),
            autoDetect: config.autoDetect
          };

          // Manual marking API
          window.markGameLoopPhase = (phase) => {
            const now = performance.now();
            const metrics = window._gameLoopMetrics;
            if (!metrics) return;

            if (phase === 'start_frame' || !metrics.currentFrame) {
              metrics.currentFrame = {
                startTime: now - metrics.startTime,
                phases: {}
              };
            }

            if (phase === 'end_frame') {
              metrics.currentFrame.endTime = now - metrics.startTime;
              metrics.currentFrame.totalTime = metrics.currentFrame.endTime - metrics.currentFrame.startTime;
              metrics.frames.push(metrics.currentFrame);
              // Keep only last 1000 frames
              if (metrics.frames.length > 1000) metrics.frames.shift();
              metrics.currentFrame = null;
            } else if (phase !== 'start_frame') {
              const prevPhase = Object.keys(metrics.currentFrame.phases).pop();
              if (prevPhase && !metrics.currentFrame.phases[prevPhase].duration) {
                metrics.currentFrame.phases[prevPhase].duration =
                  (now - metrics.startTime) - metrics.currentFrame.phases[prevPhase].startTime;
              }
              metrics.currentFrame.phases[phase] = {
                startTime: now - metrics.startTime
              };
            }
          };

          // Auto-detection via RAF hook
          if (config.autoDetect && !window._originalRAF) {
            window._originalRAF = window.requestAnimationFrame;
            window.requestAnimationFrame = function(callback) {
              return window._originalRAF.call(window, (timestamp) => {
                window.markGameLoopPhase('start_frame');
                const result = callback(timestamp);
                window.markGameLoopPhase('end_frame');
                return result;
              });
            };
          }
        }, { autoDetect });

        return this.formatPerfResponse('Game Loop', {
          status: 'started',
          autoDetect,
          usage: autoDetect ? 'Auto-detecting via RAF' : 'Use window.markGameLoopPhase("update"|"render"|"start_frame"|"end_frame")'
        });

      case 'mark_phase':
        if (phase) {
          await page.evaluate((p) => {
            if (window.markGameLoopPhase) window.markGameLoopPhase(p);
          }, phase);
        }
        return this.formatPerfResponse('Game Loop', { phase: phase || 'none', marked: true });

      case 'stop':
        await page.evaluate(() => {
          if (window._originalRAF) {
            window.requestAnimationFrame = window._originalRAF;
            window._originalRAF = null;
          }
          if (window._gameLoopMetrics) {
            window._gameLoopMetrics = null;
          }
        });
        return this.formatPerfResponse('Game Loop', { status: 'stopped' });

      case 'get':
        const loopData = await page.evaluate(() => {
          if (!window._gameLoopMetrics) return { error: 'No game loop instrumentation. Use action: "start" first.' };

          const frames = window._gameLoopMetrics.frames;
          const frameTimes = frames.map(f => f.totalTime || 0).filter(t => t > 0 && t < 1000);

          // Aggregate phase timings
          const phaseStats = {};
          frames.forEach(frame => {
            Object.entries(frame.phases || {}).forEach(([phase, data]) => {
              if (!phaseStats[phase]) phaseStats[phase] = [];
              if (data.duration) phaseStats[phase].push(data.duration);
            });
          });

          const phaseSummary = {};
          Object.entries(phaseStats).forEach(([phase, times]) => {
            if (times.length > 0) {
              phaseSummary[phase] = {
                avgTime: Math.round(times.reduce((a, b) => a + b, 0) / times.length * 100) / 100,
                maxTime: Math.round(Math.max(...times) * 100) / 100,
                samples: times.length
              };
            }
          });

          return {
            frameCount: frames.length,
            autoDetect: window._gameLoopMetrics.autoDetect,
            duration: Math.round(performance.now() - window._gameLoopMetrics.startTime),
            timing: frameTimes.length > 0 ? {
              avgFrameTime: Math.round(frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length * 100) / 100,
              minFrameTime: Math.round(Math.min(...frameTimes) * 100) / 100,
              maxFrameTime: Math.round(Math.max(...frameTimes) * 100) / 100,
              fps: Math.round(1000 / (frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length) * 10) / 10
            } : null,
            phases: phaseSummary,
            recentFrames: frames.slice(-5).map(f => ({
              totalTime: f.totalTime ? Math.round(f.totalTime * 100) / 100 : null,
              phases: Object.entries(f.phases || {}).reduce((acc, [k, v]) => {
                acc[k] = v.duration ? Math.round(v.duration * 100) / 100 : null;
                return acc;
              }, {})
            }))
          };
        });

        return this.formatPerfResponse('Game Loop', loopData);

      default:
        throw new Error(`Unknown game loop action: ${action}`);
    }
  }

  // Copy all the original methods from the base class (abbreviated for space)
  async listTabs() {
    const tabs = [];
    for (const [tabId, page] of this.pages) {
      const url = page.url();
      const isActive = tabId === this.activeTabId;
      tabs.push({ tabId, url, active: isActive });
    }
    return {
      content: [{
        type: 'text',
        text: `Active tabs (${tabs.length}):\n` + 
              tabs.map(tab => `- ${tab.tabId}: ${tab.url}${tab.active ? ' (active)' : ''}`).join('\n')
      }]
    };
  }

  async closeTab(args) {
    const { tabId } = args;
    
    if (!this.pages.has(tabId)) {
      throw new Error(`Tab '${tabId}' not found`);
    }

    const page = this.pages.get(tabId);
    await page.close();
    this.pages.delete(tabId);
    
    // Clear debug buffers
    this.clearTabDebugBuffers(tabId);

    // If this was the active tab, clear active tab
    if (this.activeTabId === tabId) {
      this.activeTabId = this.pages.size > 0 ? Array.from(this.pages.keys())[0] : null;
    }

    return {
      content: [{
        type: 'text',
        text: `Tab '${tabId}' closed and debug buffers cleared.${this.activeTabId ? ` Active tab is now '${this.activeTabId}'` : ''}`
      }]
    };
  }

  async setActiveTab(args) {
    const { tabId } = args;
    
    if (!this.pages.has(tabId)) {
      throw new Error(`Tab '${tabId}' not found`);
    }

    this.activeTabId = tabId;
    return {
      content: [{ type: 'text', text: `Active tab set to '${tabId}'` }]
    };
  }

  getPage(tabId) {
    if (tabId) {
      if (!this.pages.has(tabId)) {
        throw new Error(`Tab '${tabId}' not found`);
      }
      return this.pages.get(tabId);
    } else {
      if (!this.activeTabId || !this.pages.has(this.activeTabId)) {
        throw new Error('No active tab. Use create_tab or set_active_tab first.');
      }
      return this.pages.get(this.activeTabId);
    }
  }

  // Implement all remaining methods from original (navigate, click, etc.)
  // For brevity, I'll include a few key ones:

  async navigate(args) {
    this.ensureBrowserRunning();
    const { url, tabId } = args;
    const page = this.getPage(tabId);
    
    await page.goto(url);
    
    return {
      content: [{ type: 'text', text: `Tab '${tabId || this.activeTabId}' navigated to: ${url}` }]
    };
  }

  async click(args) {
    this.ensureBrowserRunning();
    const { selector, coordinates, tabId } = args;
    const page = this.getPage(tabId);
    
    if (coordinates) {
      await page.click(`body`, { position: coordinates });
      return {
        content: [{ type: 'text', text: `Clicked at coordinates (${coordinates.x}, ${coordinates.y}) in tab '${tabId || this.activeTabId}'` }]
      };
    } else if (selector) {
      await page.click(selector);
      return {
        content: [{ type: 'text', text: `Clicked element '${selector}' in tab '${tabId || this.activeTabId}'` }]
      };
    } else {
      throw new Error('Either selector or coordinates must be provided');
    }
  }

  async executeScript(args) {
    this.ensureBrowserRunning();
    const { script, tabId } = args;
    const page = this.getPage(tabId);
    
    const result = await page.evaluate(script);
    
    return {
      content: [{
        type: 'text',
        text: `Script executed in tab '${tabId || this.activeTabId}'. Result: ${JSON.stringify(result)}`
      }]
    };
  }

  // Complete remaining method implementations
  async typeText(args) {
    this.ensureBrowserRunning();
    const { selector, text, tabId } = args;
    const page = this.getPage(tabId);
    
    await page.fill(selector, text);
    
    return {
      content: [{
        type: 'text',
        text: `Typed "${text}" into '${selector}' in tab '${tabId || this.activeTabId}'`
      }]
    };
  }

  async sendKey(args) {
    this.ensureBrowserRunning();
    const { key, selector, modifiers = [], repeat = 1, tabId } = args;
    const page = this.getPage(tabId);
    
    // If selector is provided, focus the element first
    if (selector) {
      await page.focus(selector);
    }
    
    // Build modifier string for Playwright
    const modifierString = modifiers.length > 0 ? modifiers.join('+') + '+' : '';
    const fullKey = modifierString + key;
    
    // Press the key the specified number of times
    for (let i = 0; i < repeat; i++) {
      await page.keyboard.press(fullKey);
      
      // Small delay between repeated presses to ensure they register
      if (repeat > 1 && i < repeat - 1) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    
    return {
      content: [{
        type: 'text',
        text: `Sent key '${fullKey}'${repeat > 1 ? ` ${repeat} times` : ''}${selector ? ` to element '${selector}'` : ''} in tab '${tabId || this.activeTabId}'`
      }]
    };
  }

  async drag(args) {
    this.ensureBrowserRunning();
    const { 
      selector, 
      fromCoordinates, 
      toSelector, 
      toCoordinates, 
      offsetX, 
      offsetY, 
      duration = 0, 
      steps = 1, 
      tabId 
    } = args;
    const page = this.getPage(tabId);
    
    // Validate inputs
    if (!selector && !fromCoordinates) {
      throw new Error('Either selector or fromCoordinates must be provided');
    }
    
    if (!toSelector && !toCoordinates && offsetX === undefined && offsetY === undefined) {
      throw new Error('Either toSelector, toCoordinates, or offset values must be provided');
    }
    
    // Get starting position
    let startX, startY;
    if (selector) {
      const element = await page.$(selector);
      if (!element) {
        throw new Error(`Element not found: ${selector}`);
      }
      const box = await element.boundingBox();
      if (!box) {
        throw new Error(`Cannot get bounding box for element: ${selector}`);
      }
      startX = box.x + box.width / 2;
      startY = box.y + box.height / 2;
    } else {
      startX = fromCoordinates.x;
      startY = fromCoordinates.y;
    }
    
    // Get ending position
    let endX, endY;
    if (toSelector) {
      const element = await page.$(toSelector);
      if (!element) {
        throw new Error(`Target element not found: ${toSelector}`);
      }
      const box = await element.boundingBox();
      if (!box) {
        throw new Error(`Cannot get bounding box for target element: ${toSelector}`);
      }
      endX = box.x + box.width / 2;
      endY = box.y + box.height / 2;
    } else if (toCoordinates) {
      endX = toCoordinates.x;
      endY = toCoordinates.y;
    } else {
      // Use offset from start position
      endX = startX + (offsetX || 0);
      endY = startY + (offsetY || 0);
    }
    
    // Perform the drag
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    
    if (duration > 0 && steps > 1) {
      // Smooth drag with intermediate steps
      const stepDelay = duration / steps;
      for (let i = 1; i <= steps; i++) {
        const progress = i / steps;
        const currentX = startX + (endX - startX) * progress;
        const currentY = startY + (endY - startY) * progress;
        await page.mouse.move(currentX, currentY);
        if (i < steps) {
          await new Promise(resolve => setTimeout(resolve, stepDelay));
        }
      }
    } else {
      // Direct drag
      await page.mouse.move(endX, endY);
    }
    
    await page.mouse.up();
    
    return {
      content: [{
        type: 'text',
        text: `Dragged from (${Math.round(startX)}, ${Math.round(startY)}) to (${Math.round(endX)}, ${Math.round(endY)}) in tab '${tabId || this.activeTabId}'${duration > 0 ? ` over ${duration}ms` : ''}`
      }]
    };
  }

  async getPageContent(args = {}) {
    this.ensureBrowserRunning();
    const { selector, tabId } = args;
    const page = this.getPage(tabId);
    
    let content;
    if (selector) {
      content = await page.innerHTML(selector);
    } else {
      content = await page.content();
    }
    
    return {
      content: [{
        type: 'text',
        text: content
      }]
    };
  }

  async getPageText(args = {}) {
    this.ensureBrowserRunning();
    const { selector, tabId } = args;
    const page = this.getPage(tabId);
    
    let text;
    if (selector) {
      text = await page.textContent(selector);
    } else {
      text = await page.textContent('body');
    }
    
    return {
      content: [{
        type: 'text',
        text: text || ''
      }]
    };
  }

  async screenshot(args = {}) {
    this.ensureBrowserRunning();
    const { path = 'screenshot.png', fullPage = false, tabId } = args;
    const page = this.getPage(tabId);
    
    // Add tab ID to path if not specified
    const effectiveTabId = tabId || this.activeTabId;
    const effectivePath = path.includes(effectiveTabId) ? path : 
                         path.replace(/\.([^.]+)$/, `_${effectiveTabId}.$1`);
    
    await page.screenshot({
      path: effectivePath,
      fullPage
    });
    
    return {
      content: [{
        type: 'text',
        text: `Screenshot of tab '${effectiveTabId}' saved to: ${effectivePath}`
      }]
    };
  }

  async waitForElement(args) {
    this.ensureBrowserRunning();
    const { selector, timeout = 30000, tabId } = args;
    const page = this.getPage(tabId);
    
    await page.waitForSelector(selector, { timeout });
    
    return {
      content: [{
        type: 'text',
        text: `Element '${selector}' found in tab '${tabId || this.activeTabId}'`
      }]
    };
  }

  async closeBrowser() { 
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.contexts.clear();
      this.pages.clear();
      this.activeTabId = null;
      
      // Clear all debug buffers
      this.consoleLogs.clear();
      this.jsErrors.clear();
      this.networkActivity.clear();
      this.wsMessages.clear();
      this.performanceMetrics.clear();
    }
    
    return {
      content: [{ type: 'text', text: 'Firefox browser closed, all tabs and debug buffers cleared' }]
    };
  }

  async getCurrentUrl(args = {}) {
    this.ensureBrowserRunning();
    const { tabId } = args;
    const page = this.getPage(tabId);
    const url = page.url();
    
    return {
      content: [{
        type: 'text',
        text: `Current URL in tab '${tabId || this.activeTabId}': ${url}`
      }]
    };
  }

  async back(args = {}) {
    this.ensureBrowserRunning();
    const { tabId } = args;
    const page = this.getPage(tabId);
    await page.goBack();
    
    return {
      content: [{
        type: 'text',
        text: `Navigated back in tab '${tabId || this.activeTabId}'`
      }]
    };
  }

  async forward(args = {}) {
    this.ensureBrowserRunning();
    const { tabId } = args;
    const page = this.getPage(tabId);
    await page.goForward();
    
    return {
      content: [{
        type: 'text',
        text: `Navigated forward in tab '${tabId || this.activeTabId}'`
      }]
    };
  }

  async reload(args = {}) {
    this.ensureBrowserRunning();
    const { tabId } = args;
    const page = this.getPage(tabId);
    await page.reload();
    
    return {
      content: [{
        type: 'text',
        text: `Page reloaded in tab '${tabId || this.activeTabId}'`
      }]
    };
  }
  async startMonitoring(args) { 
    const { tabId, types = ['console', 'errors', 'network', 'websocket'] } = args;
    const effectiveTabId = tabId || this.activeTabId;
    const page = this.getPage(effectiveTabId);
    
    if (types.includes('console') || types.includes('errors') || types.includes('network')) {
      await this.setupPageMonitoring(page, effectiveTabId);
    }
    
    if (types.includes('websocket')) {
      await this.injectWebSocketMonitoring(page, effectiveTabId);
    }
    
    return {
      content: [{ type: 'text', text: `Monitoring started for tab '${effectiveTabId}': ${types.join(', ')}` }]
    };
  }

  ensureBrowserRunning() {
    if (!this.browser) {
      throw new Error('Firefox browser is not running. Please launch it first using the launch_firefox_multi tool.');
    }
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('Debug-Enhanced Firefox MCP server running on stdio');
  }
}

const server = new FirefoxMCPServer();
server.run().catch(console.error);