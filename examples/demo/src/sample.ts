// Demo file for checking "#L1-L6" links from Markdown.
export interface DemoConfig {
  title: string;
  diagram: 'mermaid' | 'plantuml';
}

export const demo: DemoConfig = { title: 'Repo Viewer', diagram: 'mermaid' };
