import { createServiceId } from '#lib/core/services/service-registry.ts';
import type { CommandRegistry } from '#lib/core/commands/command-registry.ts';
import type { ContextKeyService } from '#lib/core/context/context-key-service.ts';
import type { DialogService } from '#lib/core/dialogs/dialog-service.ts';
import type { EventBus } from '#lib/core/events/event-bus.ts';
import type { KeybindingService } from '#lib/core/keybindings/keybinding-service.ts';
import type { LogService } from '#lib/core/logging/log-service.ts';
import type { MenuRegistry } from '#lib/core/menus/menu-registry.ts';
import type { NotificationService } from '#lib/core/notifications/notification-service.ts';
import type { QuickInputService } from '#lib/core/quickinput/quick-input-service.ts';
import type { SettingsService } from '#lib/core/settings/settings-service.ts';
import type { CustomizationService } from '#lib/core/customization/customization-service.ts';
import type { ToolbarRegistry } from '#lib/core/toolbar/toolbar-registry.ts';
import type { StatusBarRegistry } from '#lib/core/statusbar/status-bar-registry.ts';
import type { ThemeService } from '#lib/core/theme/theme-service.ts';
import type { DocumentService } from '#lib/workspace/documents/document-service.svelte.ts';
import type { EditorAreaService } from '#lib/workspace/editor-area.svelte.ts';
import type { EditorRegistry } from '#lib/workspace/registry/editor-registry.ts';
import type { PanelRegistry } from '#lib/workspace/registry/panel-registry.ts';
import type { WorkspaceRegistry } from '#lib/workspace/registry/workspace-registry.ts';
import type { WorkbenchService } from '#lib/workspace/workbench.svelte.ts';

/**
 * Identifiers of the shared services in the ServiceRegistry. Internal code
 * usually uses the typed properties on Application; service ids exist so that
 * modules can also publish their own services (`registerFactory`) and so that
 * a future plugin facade can expose a vetted subset by id.
 */
export const Services = {
	events: createServiceId<EventBus>('core.events'),
	context: createServiceId<ContextKeyService>('core.context'),
	log: createServiceId<LogService>('core.log'),
	commands: createServiceId<CommandRegistry>('core.commands'),
	keybindings: createServiceId<KeybindingService>('core.keybindings'),
	settings: createServiceId<SettingsService>('core.settings'),
	notifications: createServiceId<NotificationService>('core.notifications'),
	dialogs: createServiceId<DialogService>('core.dialogs'),
	quickInput: createServiceId<QuickInputService>('core.quickInput'),
	theme: createServiceId<ThemeService>('core.theme'),
	menus: createServiceId<MenuRegistry>('core.menus'),
	statusBar: createServiceId<StatusBarRegistry>('core.statusBar'),
	toolbar: createServiceId<ToolbarRegistry>('core.toolbar'),
	customization: createServiceId<CustomizationService>('core.customization'),
	panels: createServiceId<PanelRegistry>('workspace.panels'),
	editors: createServiceId<EditorRegistry>('workspace.editors'),
	workspaces: createServiceId<WorkspaceRegistry>('workspace.workspaces'),
	documents: createServiceId<DocumentService>('workspace.documents'),
	editorArea: createServiceId<EditorAreaService>('workspace.editorArea'),
	workbench: createServiceId<WorkbenchService>('workspace.workbench')
} as const;
