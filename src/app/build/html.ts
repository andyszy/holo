import { type Block, type Inline, parseMarkdown, plainText } from "../ui/drawer/markdown";

function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function inline(nodes: Inline[], inLink = false): string {
  return nodes.map((node) => {
    switch (node.t) {
      case "text":
        // The lines a person can paste keep their addresses in plain text.
        return inLink ? escape(node.v) : escape(node.v).replace(/https?:\/\/[\w./:-]*[\w/-]/g, '<a href="$&">$&</a>');
      case "code": {
        const code = `<code>${escape(node.v)}</code>`;
        return !inLink && /^https?:\/\/[^\s<>]+$/.test(node.v) ? `<a href="${escape(node.v)}">${code}</a>` : code;
      }
      case "strong":
      case "em":
        return `<${node.t}>${inline(node.c, inLink)}</${node.t}>`;
      case "link": {
        const label = inline(node.c, true);
        return node.href && !inLink ? `<a href="${escape(node.href)}">${label}</a>` : label;
      }
    }
  }).join("");
}

function blocks(tree: Block[]): string {
  return tree.map((block) => {
    switch (block.t) {
      case "heading":
        return `<h${block.level}>${inline(block.c)}</h${block.level}>`;
      case "paragraph":
        return `<p>${inline(block.c)}</p>`;
      case "code":
        return `<pre><code>${escape(block.v)}</code></pre>`;
      case "list": {
        const tag = block.ordered ? "ol" : "ul";
        const start = block.start === 1 ? "" : ` start="${block.start}"`;
        const items = block.items.map((item) => `<li>${blocks(item)}</li>`).join("");
        return `<${tag}${start}>${items}</${tag}>`;
      }
    }
  }).join("\n");
}

export function markdownToHtml(markdown: string): string {
  const tree = parseMarkdown(markdown);
  const first = tree[0];
  const title = first?.t === "heading" ? plainText(first.c) : "Build in Holo";
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
body { max-width: 68ch; margin: auto; padding: 2rem 1.25rem 4rem; font: 1.0625rem/1.6 'Hanken Grotesk', system-ui, sans-serif; color: #141a24; background: #fbfaf7; overflow-wrap: anywhere }
h1, h2, h3 { line-height: 1.2; text-wrap: balance }
h2 { margin-top: 1.75em }
a { color: #0b4f8a; text-underline-offset: .15em }
ol, ul { padding-left: 1.5em }
li p { margin: .5em 0 }
code { font-size: .88em; background: #e6e3da; padding: .1em .2em }
pre { padding: 1em; background: #e6e3da; overflow-x: auto }
pre code { padding: 0 }
</style>
</head><body><main>${blocks(tree)}</main></body></html>`;
}
