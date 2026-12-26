import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../../src/markdown/render';

function render(source: string, resolveImage: (src: string) => string | null = (src) => `webview:${src}`) {
  return renderMarkdown(source, { resolveImage });
}

describe('renderMarkdown', () => {
  it('turns Mermaid fences into slots and keeps source out of the HTML', () => {
    const result = render('# Architecture\n\n```mermaid\ngraph TD\n  A[Start] --> B[Finish]\n```\n');

    expect(result.diagrams).toEqual([
      { id: 'd0', engine: 'mermaid', code: 'graph TD\n  A[Start] --> B[Finish]' },
    ]);
    expect(result.html).toContain('class="diagram-slot"');
    expect(result.html).toContain('data-diagram-id="d0"');
    expect(result.html).toContain('data-engine="mermaid"');
    expect(result.html).not.toContain('A[Start]');
    expect(result.outline).toEqual([{ id: 'architecture', text: 'Architecture', level: 1 }]);
    expect(result.title).toBe('Architecture');
  });

  it('supports PlantUML aliases and bare @startuml blocks', () => {
    const result = render(
      [
        '```plantuml',
        'Alice -> Bob: ping',
        '```',
        '',
        '```puml',
        '@startuml',
        'Bob -> Alice: pong',
        '@enduml',
        '```',
        '',
        '```',
        '@startuml',
        'C -> D: bare',
        '@enduml',
        '```',
        '',
        '```text',
        '@startuml',
        'not a diagram',
        '```',
      ].join('\n'),
    );

    expect(result.diagrams.map((diagram) => `${diagram.engine}:${diagram.code}`)).toEqual([
      'plantuml:Alice -> Bob: ping',
      'plantuml:@startuml\nBob -> Alice: pong\n@enduml',
      'plantuml:@startuml\nC -> D: bare\n@enduml',
    ]);
    expect(result.html).toContain('data-engine="plantuml"');
    expect(result.html).not.toContain('Alice -> Bob');
  });

  it('highlights ordinary code blocks and escapes unknown languages', () => {
    const js = render('```js\nconst answer = 42;\n```').html;
    expect(js).toContain('<pre class="code-block"><code class="hljs language-js">');
    expect(js).toContain('hljs-');

    const unknown = render('```unknown\n<script>alert("x")</script>\n```').html;
    expect(unknown).toContain('language-unknown');
    expect(unknown).not.toContain('<script>');
    expect(unknown).toContain('&lt;script&gt;');
  });

  it('does not render raw HTML', () => {
    const result = render('<script>alert(1)</script>\n\n<div onclick="x()">hello</div>\n\ninline <b>tag</b>');
    expect(result.html).not.toContain('<script');
    expect(result.html).not.toContain('<div onclick');
    expect(result.html).not.toContain('<b>');
    expect(result.html).toContain('&lt;script&gt;');
  });

  it('creates GitHub-compatible unique heading ids and plain-text outline', () => {
    const result = render(
      [
        '# Заголовок',
        '',
        '## Привет, мир!',
        '',
        '## Setup',
        '',
        '## Setup',
        '',
        '## **Bold** and `code`',
      ].join('\n'),
    );

    expect(result.outline).toEqual([
      { id: 'заголовок', text: 'Заголовок', level: 1 },
      { id: 'привет-мир', text: 'Привет, мир!', level: 2 },
      { id: 'setup', text: 'Setup', level: 2 },
      { id: 'setup-1', text: 'Setup', level: 2 },
      { id: 'bold-and-code', text: 'Bold and code', level: 2 },
    ]);
    expect(result.html).toContain('id="setup-1"');
    expect(result.title).toBe('Заголовок');
  });

  it('strips YAML front matter and uses its title', () => {
    const result = render('---\ntitle: "My Guide"\ndescription: test\n---\n# Body Heading\n\nText');
    expect(result.title).toBe('My Guide');
    expect(result.html).not.toContain('description: test');
    expect(result.outline[0]).toEqual({ id: 'body-heading', text: 'Body Heading', level: 1 });
  });

  it('rewrites images and shows broken images as text', () => {
    const result = render(
      '![Logo](./img/logo.png "The logo")\n\n![Missing](./img/missing.png)\n\n![Remote](https://example.com/a.png)',
      (src) => (src.includes('missing') ? null : `webview:${src}`),
    );

    expect(result.html).toContain('<img src="webview:./img/logo.png" alt="Logo" title="The logo" loading="lazy">');
    expect(result.html).toContain('<span class="broken-image" role="img" aria-label="Изображение недоступно: Missing">Изображение недоступно: Missing</span>');
    expect(result.html).toContain('<img src="webview:https://example.com/a.png" alt="Remote" loading="lazy">');
  });

  it('renders GFM tables and task lists', () => {
    const result = render('| A | B |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n- [ ] todo\n');
    expect(result.html).toContain('<table>');
    expect(result.html).toContain('<th>A</th>');
    expect(result.html).toContain('task-list-item');
    expect(result.html).toContain('type="checkbox"');
  });

  it('leaves links for the navigation layer and keeps their href', () => {
    const result = render('[Guide](./guide.md#intro) and [Site](https://example.com)');
    expect(result.html).toContain('href="./guide.md#intro"');
    expect(result.html).toContain('href="https://example.com"');
  });
});
