import * as vscode from 'vscode';
import { RepoViewerPanel, VIEW_TYPE } from './viewer/panel';

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('mdexplorer.openViewer', (uri?: unknown) => {
      const preferredUri = uri instanceof vscode.Uri ? uri : undefined;
      RepoViewerPanel.createOrShow(context, context.extensionUri, preferredUri);
    }),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
        RepoViewerPanel.revive(context, context.extensionUri, panel, state);
      },
    }),
  );
}

export function deactivate(): void {
  // Disposables are owned by the extension context and each viewer panel.
}
