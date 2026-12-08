# Application Design Specification

> **Document:** `app_design.md`  
> **Status:** Initial architecture and development specification  
> **Purpose:** Establish the technical foundation for a modular, extensible desktop application that can gradually evolve into an all-in-one creative and productivity environment.

---

# 1. Vision and Objectives

## 1.1 Vision

Build a modern, desktop-first, modular application that gradually becomes an all-in-one environment for creative work, productivity, development and project management.

The application should initially provide functionality comparable to Microsoft Paint 3D, but its ambitions extend considerably further.

Potential future functionality includes:

- 2D drawing and image editing.
- 3D modelling and scene editing.
- Video editing and compositing.
- Audio editing and processing.
- Document and Markdown editing.
- Note-taking and knowledge management.
- Development tools and project management.
- Asset management.
- Integrations with external applications and services.
- Extensibility through a plugin system.

The application should not attempt to replace every specialized application by immediately reimplementing its functionality. Instead, it should provide a shared environment in which different tools can coexist, interact and share resources.

For example, a graphics project should be able to reference notes, images, 3D models and video footage without requiring each subsystem to implement its own project management infrastructure.

## 1.2 Core Philosophy

The following principles should guide all architectural and implementation decisions.

### Modular by design

Functionality must be organized into independent modules with clearly defined responsibilities and interfaces.

Adding a video editor should not require modifying the internal implementation of the image editor.

### Extensible

The application should accommodate functionality that has not yet been conceived.

New modules, tools, integrations and import/export handlers should be addable without fundamental architectural changes.

### Integrated

Modules should share common application infrastructure, including:

- Projects and assets.
- Workspaces and layouts.
- Commands and keyboard shortcuts.
- Settings and preferences.
- Notifications.
- File management.
- Theming and UI components.

### Desktop-first

The application is primarily designed for desktop computers.

Prioritize:
- Mouse and keyboard interaction.
- Efficient keyboard shortcuts.
- Resizable and dockable panels.
- Multiple editor tabs.
- Multi-monitor support.
- Efficient resource management.
- Native operating-system integration.

Mobile and browser compatibility are not initial priorities.

### Performance-conscious

Graphics rendering, media processing and other computationally intensive operations must not unnecessarily block the interface.

Use appropriate GPU acceleration, asynchronous processing and background workers.

### User-controlled

The application should not introduce unnecessary telemetry, cloud dependencies or external service requirements.

Local functionality must remain available without an internet connection wherever technically feasible.

---

# 2. Technology Stack

Use the following technologies unless a concrete technical limitation justifies an alternative.

| Component | Technology | Responsibility |
|---|---|---|
| Desktop runtime | Tauri 2 | Native desktop integration |
| Backend | Rust | Native operations and application services |
| Frontend | Svelte 5 | Application interface |
| Application framework | SvelteKit | Routing and application organization |
| Frontend language | TypeScript | Application and module logic |
| Build tooling | Vite | Frontend development and bundling |
| Package manager | Bun | Dependency management and scripts |
| UI primitives | Bits UI | Accessible UI components |
| UI components | shadcn-svelte | Reusable interface components |
| Icons | Lucide | Consistent iconography |
| 2D rendering | PixiJS | 2D graphics rendering |
| 3D rendering | Three.js | 3D graphics rendering |
| Docking | Dockview or compatible alternative | Dockable panels and tab groups |
| Serialization | Serde | Rust serialization |
| Image processing | Rust `image` crate | Image decoding and processing |
| Parallel processing | Rayon | CPU-intensive parallel operations |
| Async operations | Tokio where appropriate | Background processing |
| Video processing | FFmpeg | Media decoding, encoding and filtering |
| GPU computing | WebGPU / wgpu | GPU-accelerated operations |
| 3D interchange | glTF / GLB | 3D model interchange |

## 2.1 Frontend Configuration

Use SvelteKit in a static, client-rendered configuration.

The application runs inside Tauri and does not require server-side rendering.

Requirements:

- Use Svelte 5 runes for reactive state.
- Use TypeScript throughout the frontend.
- Use Vite for development and production builds.
- Configure SvelteKit with static output suitable for Tauri.
- Avoid introducing unnecessary server-side functionality.
- Keep application logic independent of Svelte components wherever practical.

## 2.2 Technology Selection Rules

Do not introduce additional dependencies without evaluating:

1. Whether the functionality is already provided by the existing stack.
2. Whether the dependency is actively maintained.
3. Whether it supports the required desktop environment.
4. Its performance and resource implications.
5. Its licensing.
6. Its impact on application size and complexity.

Prefer established libraries over custom implementations when they provide the required functionality.

However, do not introduce a large framework merely to solve a relatively small problem.

---

# 3. High-Level Architecture

The application should follow a modular architecture built around a central application core.

The core provides shared infrastructure, while individual modules implement specialized functionality.

Conceptually:

```text
Application
│
├── Application Core
│   ├── Lifecycle
│   ├── Configuration
│   ├── Command Registry
│   ├── Event System
│   ├── Notification System
│   ├── Keyboard Shortcuts
│   ├── Theme System
│   ├── Window Management
│   └── Service Registry
│
├── Workspace System
│   ├── Workspace Management
│   ├── Layout Management
│   ├── Docking
│   ├── Tabs
│   └── Panel Registry
│
├── Project System
│   ├── Project Management
│   ├── Asset Management
│   ├── Metadata
│   ├── Recent Projects
│   └── File Management
│
├── Module System
│   ├── Graphics
│   │   ├── 2D Editor
│   │   └── 3D Editor
│   ├── Video Editor
│   ├── Audio Editor
│   ├── Notes
│   ├── Documents
│   ├── Development Tools
│   └── Future Modules
│
├── Integration System
│   ├── Obsidian
│   ├── GitHub
│   ├── Cloud Storage
│   └── Future Integrations
│
└── Plugin System
    ├── Plugin Discovery
    ├── Plugin Lifecycle
    ├── Permissions
    └── Extension API
```

This diagram represents logical responsibilities, not necessarily separate processes or packages.

Initially, implement a modular monolith.

Do not introduce microservices, multiple backend processes or unnecessary architectural complexity.

---

# 4. Application Core

The Application Core is responsible for functionality shared by the entire application.

It should not contain specialized graphics, video or productivity functionality.

## 4.1 Command Registry

Implement a centralized command registry.

Commands represent application actions that can be invoked from different interfaces.

Examples:

- Create project.
- Open project.
- Save project.
- Switch workspace.
- Toggle panel.
- Open command palette.
- Import asset.
- Export document.
- Change application theme.

Each command should have:

- Unique identifier.
- Display name.
- Optional description.
- Optional category.
- Optional keyboard shortcut.
- Execution handler.
- Optional availability or enablement conditions.

Commands should be invokable from:

- Menus.
- Keyboard shortcuts.
- Command palette.
- Context menus.
- Toolbar buttons.
- Other modules.

Modules must be able to register their own commands without modifying the core registry implementation.

## 4.2 Event System

Implement a lightweight application-wide event system.

Examples:

- `project:opened`
- `project:closed`
- `workspace:changed`
- `document:opened`
- `document:closed`
- `document:saved`
- `asset:imported`
- `theme:changed`

Events should have typed payloads where appropriate.

Avoid using the event system as a replacement for ordinary function calls or shared state management.

Use it primarily for communication between otherwise independent systems.

## 4.3 Settings

Provide centralized settings management.

Settings should support:

- Application-wide preferences.
- Workspace-specific preferences.
- Module-specific preferences.
- Integration-specific preferences.

Examples:

- Theme.
- Default workspace.
- Autosave interval.
- Keyboard shortcuts.
- Default export directory.
- Graphics rendering preferences.

Persist settings locally.

Provide typed settings interfaces and sensible defaults.

## 4.4 Notifications

Implement a shared notification system supporting:

- Informational notifications.
- Success notifications.
- Warnings.
- Errors.
- Progress notifications.

Long-running operations should be able to report progress and cancellation where supported.

## 4.5 Theme System

Implement a centralized theme system.

Requirements:

- Light theme.
- Dark theme.
- System theme preference.
- Consistent design tokens.
- Shared colors, typography, spacing and borders.
- Support for future custom themes.

Avoid hardcoding colors throughout individual components.

Use CSS variables or another centralized token mechanism.

---

# 5. Workspace System

The Workspace System is one of the most important parts of the application.

It should provide an IDE-like working environment.

A workspace describes how the application is arranged for a particular type of work.

Examples:

- General.
- Graphics.
- 3D Modelling.
- Video Editing.
- Productivity.
- Development.

## 5.1 Dockable Panels

Panels should support:

- Docking.
- Undocking.
- Horizontal splitting.
- Vertical splitting.
- Resizing.
- Moving between panel groups.
- Closing and reopening.
- Saving and restoring layouts.

Panels should be independently registered by modules.

For example, the Graphics module might register:

- Layers.
- Properties.
- Color Picker.
- Brushes.
- Assets.
- Scene Hierarchy.

The Video module might register:

- Timeline.
- Media Browser.
- Effects.
- Properties.
- Audio Mixer.

The core should not need specialized knowledge of these panels.

## 5.2 Tabs

Implement an editor tab system.

Tabs should support:

- Multiple open documents.
- Unsaved change indicators.
- Active document selection.
- Closing documents.
- Reordering tabs.
- Context menus.
- Duplicate views where supported.
- Split editor groups.

Tabs should represent open editor instances, not necessarily entire projects.

A single project may have multiple documents open simultaneously.

## 5.3 Workspace Persistence

Persist workspace layouts independently of project data.

Users should be able to:

- Restore the previous workspace.
- Switch between workspace presets.
- Customize layouts.
- Save custom workspace presets.
- Reset layouts.

Workspace state should be versioned to accommodate future changes.

## 5.4 Docking Library Evaluation

Evaluate Dockview and its framework-independent core for compatibility with Svelte.

Do not assume that React-specific integrations work directly with Svelte.

If Dockview is unsuitable, select an actively maintained alternative that supports the required docking functionality.

Do not implement a complete docking framework from scratch unless necessary.

---

# 6. Project System

Projects represent collections of related documents, assets and resources.

The Project System should be independent of individual editor implementations.

## 6.1 Project Management

Support:

- Creating projects.
- Opening existing projects.
- Saving projects.
- Closing projects.
- Recent projects.
- Project metadata.
- Project thumbnails.
- Project templates in the future.

A project may contain multiple document types.

For example:

```text
MyProject/
├── project.json
├── assets/
│   ├── images/
│   ├── models/
│   ├── textures/
│   ├── audio/
│   └── video/
├── documents/
│   ├── graphics/
│   ├── scenes/
│   ├── video/
│   └── notes/
└── previews/
```

This is an illustrative directory structure.

Do not force every project to use this exact structure.

## 6.2 Project Format

Use a documented, versioned project format.

A custom archive format may eventually be appropriate for portable projects.

However, do not immediately require every project to be stored inside a ZIP archive.

Consider two approaches:

1. Directory-based projects for easy filesystem access.
2. Archive-based projects for portability and sharing.

Keep project serialization separate from editor document serialization.

## 6.3 Asset Management

Implement a shared asset management system.

Assets may include:

- Images.
- Textures.
- 3D models.
- Audio.
- Video.
- Fonts.
- Documents.
- Other files.

The system should support:

- Asset metadata.
- Asset references.
- Importing and exporting.
- Preview generation.
- Asset organization.
- Relative project references.

Avoid unnecessarily duplicating large files.

Asset references should be managed centrally so that different modules can use the same resource.

---

# 7. Module Architecture

Modules implement specialized application functionality.

Each module should have a defined lifecycle and interface.

A module should be able to contribute:

- Editor types.
- Panels.
- Commands.
- Menus.
- Toolbar actions.
- Settings.
- Import handlers.
- Export handlers.
- Document types.
- Integrations.

## 7.1 Module Lifecycle

Conceptually, modules should support:

```text
Registration
    ↓
Initialization
    ↓
Activation
    ↓
Operation
    ↓
Deactivation
    ↓
Disposal
```

Modules should not be initialized unnecessarily.

For example, opening the application should not initialize a video-processing subsystem when the user only wants to edit an image.

## 7.2 Module Isolation

Modules should:

- Own their specialized business logic.
- Own their document models.
- Own their specialized UI components.
- Register functionality through core interfaces.
- Avoid direct dependencies on unrelated modules.

Shared functionality should be provided through core services.

## 7.3 Initial Modules

The first implementation should focus on establishing the architecture rather than implementing every planned module.

Initially, create:

1. Core module.
2. Workspace module.
3. Project module.
4. Graphics module placeholder.

The Graphics module will eventually contain the 2D and 3D editors.

Other modules should be introduced when their implementation is actually needed.

---

# 8. Graphics Architecture

Graphics functionality is the initial primary use case.

Keep 2D and 3D rendering independent.

## 8.1 2D Editor

Use PixiJS for rendering.

Potential functionality:

- Canvas management.
- Drawing tools.
- Brushes.
- Eraser.
- Shapes.
- Text.
- Image placement.
- Layers.
- Selection.
- Transformations.
- Zooming and panning.
- Image import/export.

PixiJS is responsible for rendering, not the complete editor document model.

The editor must maintain its own representation of documents and editing operations.

## 8.2 3D Editor

Use Three.js for rendering.

Potential functionality:

- Scene management.
- Primitive creation.
- Object selection.
- Object transformations.
- Camera controls.
- Materials.
- Lighting.
- Textures.
- Model importing.
- Model exporting.
- Scene hierarchy.

Support glTF and GLB as primary interchange formats.

## 8.3 Shared Document Model

Keep the application-level document representation independent of PixiJS and Three.js.

The renderers should translate application documents into their respective rendering structures.

This separation allows future renderer changes without requiring the entire document architecture to be rewritten.

## 8.4 Undo and Redo

Design an extensible operation/history system.

Editing operations should be represented in a way that supports:

- Undo.
- Redo.
- Operation grouping.
- History navigation.
- Potential non-destructive editing.

Avoid implementing history as arbitrary snapshots of the entire document after every interaction.

For large documents, use appropriate commands, patches or operation-based approaches.

---

# 9. Future Video and Audio Architecture

Video and audio editing are future modules, not initial implementation requirements.

Nevertheless, the architecture should not prevent their integration.

## 9.1 Video

Potential technologies:

- FFmpeg for media processing.
- WebCodecs for supported browser-side media operations.
- WebGPU for custom GPU effects.
- Rust for media orchestration and background processing.

The video module should own:

- Timeline representation.
- Tracks.
- Clips.
- Effects.
- Transitions.
- Playback state.
- Rendering pipeline.

Do not attempt to implement a video editor using Three.js or PixiJS alone.

## 9.2 Audio

Audio functionality should be implemented as a separate module.

Potential technologies should be evaluated when development begins.

Consider:

- Audio decoding and encoding.
- Waveform visualization.
- Timeline editing.
- Mixing.
- Effects.
- Recording.
- Audio playback.

## 9.3 Background Processing

Long-running media operations must not block the main application interface.

Use asynchronous jobs with:

- Progress reporting.
- Cancellation where possible.
- Error handling.
- Resource management.

---

# 10. Integrations

Integrations allow the application to interact with external applications and services.

They should be optional and independent of core functionality.

## 10.1 Obsidian Integration

Obsidian is an important potential integration.

The initial approach should favor interoperability with ordinary Markdown files and existing Obsidian vaults.

Potential functionality:

- Register existing vaults.
- Browse vault directories.
- Read Markdown files.
- Create Markdown notes.
- Edit notes.
- Preview Markdown.
- Resolve relative links.
- Display linked assets.
- Associate notes with projects.
- Open notes in Obsidian.

Do not require Obsidian to be installed for basic Markdown functionality.

Avoid modifying Obsidian-specific metadata unnecessarily.

## 10.2 Future Integrations

Potential integrations include:

- GitHub.
- GitLab.
- Blender.
- Figma.
- Notion.
- OneDrive.
- Google Drive.
- Discord.

Implement integrations only when required.

Avoid coupling the application core to a particular external service.

## 10.3 Integration Architecture

Integrations should use clearly defined interfaces.

Where possible, use:

- Native filesystem access.
- Official APIs.
- Documented protocols.
- Standard file formats.

Credentials and tokens must be stored securely using appropriate operating-system facilities.

---

# 11. Plugin System

A public plugin ecosystem is a long-term objective.

Do not implement a complete plugin marketplace or third-party extension framework during initial development.

However, internal architecture should make future extensibility possible.

## 11.1 Potential Plugin Capabilities

Plugins may eventually contribute:

- Commands.
- Panels.
- Editors.
- Tools.
- Import/export handlers.
- Integrations.
- Themes.
- Document extensions.

## 11.2 Security

Third-party plugins must not automatically receive unrestricted filesystem, network or process access.

Evaluate WebAssembly/WASI or another sandboxed execution environment.

Use explicit capability permissions.

Internal modules and third-party plugins should be treated as different trust levels.

---

# 12. Application Interface

The interface should feel like a modern professional desktop application.

Use established IDE and creative-software interaction patterns.

Avoid designing it as a traditional Paint window.

## 12.1 Main Layout

The initial interface should include:

```text
┌──────────────────────────────────────────────────────────────┐
│ Application Menu / Global Toolbar                            │
├──────────────────────────────────────────────────────────────┤
│ Workspace Selector        Document Tabs       Global Actions│
├──────────────┬───────────────────────────────┬───────────────┤
│              │                               │               │
│  LEFT PANEL  │                               │ RIGHT PANEL   │
│              │                               │               │
│  Explorer    │                               │ Properties    │
│  Assets      │          EDITOR AREA          │ Inspector     │
│  Projects    │                               │ Tools         │
│              │                               │               │
├──────────────┴───────────────────────────────┴───────────────┤
│ Optional Bottom Panel / Timeline / Console                   │
├──────────────────────────────────────────────────────────────┤
│ Status Bar                                                    │
└──────────────────────────────────────────────────────────────┘
```

This is a conceptual layout.

The actual layout should be customizable through the Workspace System.

## 12.2 Visual Design

Design principles:

- Clean and professional.
- Modern but not excessively decorative.
- Consistent spacing and typography.
- Clear visual hierarchy.
- Subtle borders and separators.
- Restrained use of accent colors.
- Excellent dark and light themes.
- Readable labels and controls.
- Consistent interaction patterns.

Avoid:

- Excessive gradients.
- Unnecessary blur effects.
- Excessive rounded containers.
- Oversized decorative elements.
- Excessive animations.
- Inconsistent component styling.

Prioritize usability and information density over visual decoration.

## 12.3 Command Palette

Implement a global command palette.

It should support:

- Searching commands.
- Opening documents.
- Switching workspaces.
- Executing application actions.
- Searching settings.
- Discovering registered module functionality.

It should automatically discover commands registered by modules.

## 12.4 Keyboard Shortcuts

Implement centralized keyboard shortcut management.

Shortcuts should be:

- Configurable.
- Context-aware.
- Documented.
- Registered by commands or modules.

Avoid hardcoding shortcuts throughout individual components.

---

# 13. Persistence and Reliability

Persistence must be considered from the beginning.

The application should recover gracefully from unexpected shutdowns.

Requirements:

- Persistent settings.
- Recent projects.
- Workspace layouts.
- Document state.
- Autosave infrastructure.
- Recovery mechanisms.
- Project versioning.
- Error reporting.

Do not assume that the application will always close cleanly.

Avoid losing unsaved work when a document is closed or the application crashes.

Implement atomic file writes where appropriate.

---

# 14. Performance and Resource Management

The application may eventually handle large images, complex 3D scenes and substantial video files.

Performance must therefore be considered at the architectural level.

Requirements:

- Avoid unnecessary reactive updates.
- Keep rendering operations independent of unrelated UI state.
- Use background processing for expensive operations.
- Avoid copying large media files unnecessarily.
- Manage GPU resources and textures carefully.
- Dispose of unused rendering resources.
- Virtualize large asset and document lists.
- Avoid unnecessary communication between Rust and the frontend.
- Use efficient serialization and document updates.

Do not prematurely optimize every component.

Profile actual bottlenecks before introducing complexity.

---

# 15. Proposed Project Structure

Use a structure that separates the application shell, modules, shared infrastructure and native backend.

An initial proposal:

```text
application/
│
├── src-tauri/
│   └── src/
│       ├── commands/
│       ├── core/
│       ├── projects/
│       ├── assets/
│       ├── storage/
│       ├── imaging/
│       ├── services/
│       └── lib.rs
│
├── src/
│   ├── routes/
│   │
│   ├── lib/
│   │   ├── core/
│   │   │   ├── commands/
│   │   │   ├── events/
│   │   │   ├── settings/
│   │   │   ├── services/
│   │   │   └── notifications/
│   │   │
│   │   ├── workspace/
│   │   │   ├── components/
│   │   │   ├── layouts/
│   │   │   └── registry/
│   │   │
│   │   ├── projects/
│   │   │   ├── models/
│   │   │   ├── services/
│   │   │   └── components/
│   │   │
│   │   ├── modules/
│   │   │   └── graphics/
│   │   │       ├── 2d/
│   │   │       ├── 3d/
│   │   │       ├── document/
│   │   │       └── components/
│   │   │
│   │   ├── integrations/
│   │   ├── plugins/
│   │   ├── rendering/
│   │   │   ├── pixi/
│   │   │   └── three/
│   │   │
│   │   ├── components/
│   │   │   ├── ui/
│   │   │   ├── panels/
│   │   │   ├── dialogs/
│   │   │   └── common/
│   │   │
│   │   └── styles/
│   │
│   └── app.html
│
├── static/
│
├── docs/
│   ├── architecture.md
│   ├── modules.md
│   └── decisions/
│
├── package.json
└── README.md
```

This structure is a starting point, not a requirement to create every directory immediately.

Keep related functionality together and avoid creating empty abstractions without a concrete use case.

---

# 16. Initial Development Scope

The initial development objective is to establish a functioning desktop application foundation.

Do not attempt to implement the entire vision immediately.

## Phase 1: Foundation

Implement:

- Tauri 2 integration.
- SvelteKit and Svelte 5.
- TypeScript.
- Rust backend.
- Development and production build configuration.
- Application startup.
- Native window configuration.
- Basic error handling.

The application must be runnable as a desktop application.

## Phase 2: Application Shell

Implement:

- Main application layout.
- Menu bar.
- Global toolbar.
- Workspace selector.
- Document tab system.
- Status bar.
- Light and dark themes.
- Centralized design tokens.

The interface should already resemble a professional desktop editor.

## Phase 3: Workspace Infrastructure

Implement:

- Dockable panels.
- Resizable panel groups.
- Panel registration.
- Workspace registration.
- Workspace persistence.
- Workspace switching.
- Default workspace layout.

Verify that panels can be contributed by independent modules.

## Phase 4: Core Infrastructure

Implement:

- Command registry.
- Keyboard shortcut registry.
- Command palette.
- Event system.
- Settings management.
- Notifications.
- Service registration.

These systems should be functional, not merely placeholder interfaces.

## Phase 5: Project Infrastructure

Implement:

- Project creation.
- Project opening.
- Project closing.
- Project metadata.
- Recent projects.
- Basic asset management.
- Project persistence.

Use a simple, versioned directory-based project format initially.

## Phase 6: Graphics Module Foundation

Implement:

- Graphics module registration.
- 2D editor entry point.
- 3D editor entry point.
- PixiJS integration.
- Three.js integration.
- Basic rendering surfaces.
- Editor tab integration.

Initially, simple test scenes and canvases are sufficient.

The objective is to prove that the graphics systems can coexist within the application architecture.

---

# 17. Development Guidelines for the Coding Agent

The following instructions are mandatory.

## 17.1 Architecture

- Follow the architecture described in this document.
- Prefer modularity over tightly coupled implementations.
- Keep core functionality independent of specialized modules.
- Avoid unnecessary abstractions.
- Avoid premature implementation of future functionality.
- Do not introduce microservices.
- Do not introduce dependencies without justification.

## 17.2 Code Quality

- Use TypeScript for frontend code.
- Use Rust conventions for backend code.
- Prefer strongly typed interfaces.
- Avoid unnecessary `any` types.
- Handle errors explicitly.
- Keep functions and components reasonably focused.
- Document non-obvious behavior.
- Add tests for important business logic.

## 17.3 Svelte

- Use Svelte 5 syntax and runes.
- Avoid unnecessary global state.
- Separate UI components from application services.
- Keep reusable components generic.
- Do not put complex business logic directly inside large Svelte components.

## 17.4 Rust

- Use Rust for native operations and appropriate background processing.
- Avoid making unnecessary IPC calls.
- Keep Tauri commands relatively thin.
- Separate domain logic from command handlers.
- Use asynchronous execution where appropriate.
- Avoid blocking the main application thread.

## 17.5 Dependencies

Before adding a dependency:

1. Verify that it exists.
2. Verify its current API and compatibility.
3. Check whether it supports the selected framework.
4. Evaluate whether it introduces unnecessary complexity.
5. Prefer official documentation.

Never invent library APIs.

## 17.6 Implementation Discipline

- Implement functionality incrementally.
- Keep the application runnable after each development phase.
- Do not silently remove existing functionality.
- Do not create large placeholder implementations pretending to be functional.
- Do not implement future modules prematurely.
- Keep documentation updated when architecture changes.

When encountering an architectural decision that significantly deviates from this specification, document the reason.

---

# 18. Definition of Success

The initial implementation is successful when:

1. The application starts as a desktop application through Tauri.
2. The interface uses Svelte 5 and TypeScript.
3. The application has a consistent light and dark theme.
4. Multiple editor tabs can be opened.
5. Panels can be docked, moved and resized.
6. Workspace layouts can be saved and restored.
7. Modules can register their own panels and commands.
8. The command palette can discover and execute registered commands.
9. Projects can be created, opened and closed.
10. Project metadata and basic assets persist correctly.
11. A basic PixiJS canvas can be displayed.
12. A basic Three.js scene can be displayed.
13. The application remains responsive during background operations.
14. The architecture allows additional modules without fundamental restructuring.

---

# 19. Final Architectural Direction

The application should evolve organically.

Its initial purpose is to replace Paint 3D, but its architecture must not be restricted to graphics editing.

The long-term objective is a unified desktop environment in which creative tools, productivity features, development tools and external integrations work together.

The most important architectural boundaries are:

- Application Core versus specialized modules.
- Workspace state versus project state.
- Document models versus rendering implementations.
- Shared infrastructure versus module-specific functionality.
- Internal modules versus third-party plugins.

**Build the foundation correctly, but do not build the entire future in advance.**

Every new feature should justify its own complexity while reusing the infrastructure that already exists.

The application should become more capable over time without becoming increasingly difficult to maintain.